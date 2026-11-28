import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import {
  advancedSearchFormIndex,
  effectiveSort,
  filterTitleMatches,
  forumSortValue,
  parseSearchResultsPage,
  searchFormValues,
  usesSearchOperators,
} from "../src/forum-search.ts";
import { SEARCH_SORT_OPTIONS } from "../src/tools/search-forum.ts";

// Reduced from a logged-in search.php: two navbar quick-search forms come before #searchform.
const SEARCH_PAGE = `
<html><head><title>UnKnoWnCheaTs - Multiplayer Game Hacking and Cheats</title></head><body>
<form action="https://www.unknowncheats.me/forum/search.php?do=process" method="post">
  <input type="hidden" name="do" value="process"><input type="hidden" name="quicksearch" value="1">
  <input type="hidden" name="securitytoken" value="1-abc">
  <input type="text" class="bginput" name="query" size="25"><input type="submit" class="button" value="Go">
  <input type="radio" name="showposts" value="0" checked><input type="radio" name="showposts" value="1">
</form>
<form action="https://www.unknowncheats.me/forum/search.php?do=process" method="post">
  <input type="hidden" name="do" value="process"><input type="hidden" name="quicksearch" value="1">
  <input type="text" class="bginput" name="query" size="20"><input type="submit" class="button" value="Go">
</form>
<form action="https://www.unknowncheats.me/forum/search.php?do=process" onsubmit="return validate_search();" method="post" name="vbform" id="searchform">
  <input type="hidden" name="securitytoken" value="1-abc"><input type="hidden" name="do" value="process">
  <input type="text" class="bginput" name="query" size="35" value="">
  <select name="titleonly"><option value="0">Search Entire Posts</option><option value="1">Search Titles Only</option></select>
  <input type="text" class="bginput" name="searchuser" value="">
  <select name="starteronly"><option value="0">Find Posts by User</option><option value="1">Find Threads Started by User</option></select>
  <select name="sortby">
    <option value="rank">Relevancy</option><option value="title">Title</option><option value="replycount">Number of Replies</option>
    <option value="views">Number of Views</option><option value="threadstart">Thread Start Date</option>
    <option value="lastpost" selected>Last Posting Date</option><option value="postusername">User Name</option><option value="forum">Forum</option>
  </select>
  <input type="radio" name="showposts" value="0"><input type="radio" name="showposts" value="1">
  <input type="submit" class="button" name="dosearch" value="Search Now">
  <input type="submit" class="button" name="doprefs" value="Go">
</form>
</body></html>`;

// Guest search.php has a login form and no advanced search form.
const GUEST_SEARCH_PAGE = `
<form action="https://www.unknowncheats.me/forum/login.php?do=login" method="post">
  <input type="hidden" name="securitytoken" value="guest">
  <input type="text" name="vb_login_username"><input type="password" name="vb_login_password">
  <input type="submit" class="button" value="Log in">
</form>
<form action="https://www.unknowncheats.me/forum/search.php?do=process" method="post">
  <input type="hidden" name="quicksearch" value="1"><input type="text" name="query" size="25">
</form>`;

function resultRow(id: number, title: string): string {
  return `<tr><td class="alt1" id="td_threadtitle_${id}"><div><a href="/forum/example/${id}-thread.html" id="thread_title_${id}">${title}</a></div>
    <div class="smallfont"><span>starter${id}</span></div></td><td class="alt2">10</td><td class="alt1">1,234</td></tr>`;
}

function resultsPage(rows: string, notice = ""): string {
  return `<html><head><title>UnKnoWnCheaTs - Multiplayer Game Hacking and Cheats - Search Results</title></head><body>
    <div class="pagenav"><table><tr><td class="vbmenu_control">Page 1 of 25</td></tr></table></div>
    <table id="threadslist">${notice}${rows}</table></body></html>`;
}

const IGNORED_NOTICE = `<tr><td class="thead" colspan="7">The following words are either very common, too long, or too short and were not included in your search: <b><u>to</u></b>, <b><u>get</u></b>, <b><u>how</u></b></td></tr>`;

describe("native forum search", () => {
  // The browser fills document.forms[advancedSearchFormIndex(html)].
  function formAt(html: string, index: number) {
    const $ = load(html);
    return $($("form").get(index));
  }

  test("submits the advanced search form, not the navbar quick search", () => {
    const index = advancedSearchFormIndex(SEARCH_PAGE);
    expect(index).toBe(2);
    const form = formAt(SEARCH_PAGE, index);
    expect(form.attr("id")).toBe("searchform");
    expect(form.find('input[name="quicksearch"]').length).toBe(0);
    expect(form.find('input[type="submit"]').first().attr("name")).toBe("dosearch");
  });

  test("the old first-matching-form rule picked a quick-search form", () => {
    const $ = load(SEARCH_PAGE);
    const oldPick = $("form").filter((_, el) => $(el).find('input[name="query"]').length > 0 &&
      ($(el).attr("id") === "searchform" || ($(el).attr("action") ?? "").includes("search.php"))).first();
    expect(oldPick.find('input[name="quicksearch"]').length).toBe(1);
  });

  test("finds an advanced form without the id, counts earlier forms, and never falls back to quick search", () => {
    const withoutId = SEARCH_PAGE.replace(' name="vbform" id="searchform"', "");
    expect(formAt(withoutId, advancedSearchFormIndex(withoutId)).find('select[name="titleonly"]').length).toBe(1);
    const withJumpForm = SEARCH_PAGE.replace("<body>", '<body><form action="index.php" id="pagenav_form"><input type="button" value="Go"></form>');
    expect(advancedSearchFormIndex(withJumpForm)).toBe(3);
    expect(advancedSearchFormIndex(GUEST_SEARCH_PAGE)).toBe(-1);
  });

  test("form values use options the forum form offers", () => {
    const $ = load(SEARCH_PAGE);
    const form = $($("form").get(advancedSearchFormIndex(SEARCH_PAGE)));
    for (const option of SEARCH_SORT_OPTIONS) {
      for (const titleOnly of [true, false]) {
        const values = searchFormValues("apex esp", titleOnly, option, "tester");
        for (const [name, value] of Object.entries(values)) {
          const fields = form.find(`[name="${name}"]`);
          expect(fields.length).toBeGreaterThan(0);
          if (fields.is("select")) expect(fields.find("option").map((_, el) => el.attribs.value).get()).toContain(value);
          if (fields.is('input[type="radio"]')) expect(fields.map((_, el) => el.attribs.value).get()).toContain(value);
        }
      }
    }
  });

  test("search values: title-only flag, threads, mapped sort, and thread-starter filter", () => {
    expect(searchFormValues("pubg dumper", true, "relevancy")).toEqual({ query: "pubg dumper", titleonly: "1", showposts: "0", sortby: "lastpost" });
    expect(searchFormValues("pubg dumper", false, "relevancy")).toEqual({ query: "pubg dumper", titleonly: "0", showposts: "0", sortby: "rank" });
    expect(searchFormValues("offsets", true, "views", "tester")).toEqual({
      query: "offsets", titleonly: "1", showposts: "0", sortby: "views", searchuser: "tester", starteronly: "1",
    });
  });

  test("every sort option maps to a value the forum form offers", () => {
    const offered = load(SEARCH_PAGE)('select[name="sortby"] option').map((_, el) => el.attribs.value).get();
    for (const option of SEARCH_SORT_OPTIONS) {
      for (const titleOnly of [true, false]) expect(offered).toContain(forumSortValue(effectiveSort(option, titleOnly)));
    }
    expect(forumSortValue("relevancy")).toBe("rank");
  });

  test("title-only relevancy uses all-words matching instead of the any-word rank mode", () => {
    expect(effectiveSort("relevancy", true)).toBe("lastpost");
    expect(effectiveSort("relevancy", false)).toBe("relevancy");
    for (const option of ["lastpost", "replycount", "views", "threadstart"]) {
      expect(effectiveSort(option, true)).toBe(option);
      expect(effectiveSort(option, false)).toBe(option);
    }
  });

  test("keeps title matches when the forum ignored common query words", () => {
    const html = resultsPage([
      resultRow(1, "Deadlock Reversal, Structs and Offsets"),
      resultRow(2, "How to Get DeadLock Offsets"),
      resultRow(3, "Ready or Not Offsets"),
    ].join(""), IGNORED_NOTICE);
    const page = parseSearchResultsPage(html, "how to get deadlock offsets", true);
    expect(page.ignoredWords).toEqual(["to", "get", "how"]);
    expect(page.results.map((row) => row.threadId)).toEqual(["1", "2"]);
    expect(page.pagination).toEqual({ currentPage: 1, totalPages: 25 });
  });

  test("title filter still requires every searched word", () => {
    const html = resultsPage([resultRow(1, "PUBG Offset dumper"), resultRow(2, "PUBG ESP"), resultRow(3, "Dumper PUBG")].join(""));
    expect(parseSearchResultsPage(html, "pubg dumper", true).results.map((row) => row.threadId)).toEqual(["1", "3"]);
    expect(parseSearchResultsPage(html, "pubg dumper", false).results).toHaveLength(3);
  });

  test("recognizes forum operators in any case without catching ordinary words", () => {
    for (const query of ["esp or aimbot", "esp Or aimbot", "apex not legends", "apex -legends", "+apex", '"apex legends"', "offset*", "apex OR fortnite"]) {
      expect(usesSearchOperators(query)).toBe(true);
    }
    for (const query of ["anti-cheat bypass", "C++ esp", "x-ray", "orange notepad", "Call of Duty: Black Ops", "structs and offsets", "PlayerUnknown's"]) {
      expect(usesSearchOperators(query)).toBe(false);
    }
  });

  test("the word and is never required in a title", () => {
    const html = resultsPage([resultRow(1, "Deadlock Reversal, Structs & Offsets"), resultRow(2, "Deadlock ESP")].join(""));
    expect(parseSearchResultsPage(html, "deadlock structs and offsets", true).results.map((row) => row.threadId)).toEqual(["1"]);
  });

  test("operator queries are left to the forum", () => {
    const rows = load(resultsPage(resultRow(1, "Apex ESP"))).html();
    const threads = parseSearchResultsPage(rows, "apex -legends", false).results;
    expect(filterTitleMatches(threads, "apex -legends")).toHaveLength(1);
    expect(filterTitleMatches(threads, "apex legends")).toHaveLength(0);
    expect(filterTitleMatches(threads, "esp or aimbot")).toHaveLength(1);
  });

  test("a page that is not a results page is an error", () => {
    expect(() => parseSearchResultsPage("<title>UnKnoWnCheaTs - Multiplayer Game Hacking and Cheats</title>", "x", true))
      .toThrow("Forum did not return search results");
  });
});
