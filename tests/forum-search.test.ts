import { describe, expect, spyOn, test } from "bun:test";
import { load } from "cheerio";
import * as browser from "../src/browser.ts";
import {
  ADVANCED_SEARCH_FORM,
  SEARCH_SORT_OPTIONS,
  SEARCH_SUBMIT,
  parseSearchResultsPage,
  searchFormValues,
  searchNativeThreads,
} from "../src/forum-search.ts";

// Both navbar forms and the advanced form share a query field and an action.
const QUICK = `<form action="search.php?do=process" method="post">
  <input type="hidden" name="quicksearch" value="1"><input name="query"><input type="submit" value="Go">
</form>`;
const ADVANCED = `<form action="search.php?do=process" method="post" name="vbform" id="searchform">
  <input name="query">
  <select name="titleonly"><option value="0">Posts</option><option value="1">Titles</option></select>
  <input name="searchuser">
  <select name="starteronly"><option value="0">Posts by user</option><option value="1">Started by user</option></select>
  <select name="sortby">
    <option value="rank">Relevancy</option><option value="replycount">Replies</option>
    <option value="views">Views</option><option value="threadstart">Thread Start Date</option>
    <option value="lastpost" selected>Last Posting Date</option>
  </select>
  <input type="radio" name="showposts" value="0"><input type="radio" name="showposts" value="1">
  <input type="submit" name="doprefs" value="Go">
  <input type="submit" name="dosearch" value="Search Now">
</form>`;

function resultsPage(titles: string[], notice = ""): string {
  const rows = titles.map((title, i) =>
    `<tr><td><a href="/forum/example/${i + 1}-thread.html" id="thread_title_${i + 1}">${title}</a></td></tr>`);
  return `<title>Forum - Search Results</title>
    <div class="pagenav"><table><tr><td class="vbmenu_control">Page 1 of 25</td></tr></table></div>
    <table id="threadslist">${notice}${rows.join("")}</table>`;
}

describe("native forum search", () => {
  test("selects the advanced form and Search Now even when quick search and preferences come first", () => {
    for (const form of [ADVANCED, ADVANCED.replace(' id="searchform"', "")]) {
      const $ = load(QUICK + QUICK + form);
      const selected = $(ADVANCED_SEARCH_FORM);
      expect(selected).toHaveLength(1);
      expect(selected.find('input[name="quicksearch"]')).toHaveLength(0);
      expect(selected.find(SEARCH_SUBMIT).attr("value")).toBe("Search Now");
    }
    expect(load(QUICK + QUICK)(ADVANCED_SEARCH_FORM)).toHaveLength(0);
    const quickWithId = ADVANCED.replace('<input name="query">', '<input name="quicksearch"><input name="query">');
    expect(load(quickWithId)(ADVANCED_SEARCH_FORM)).toHaveLength(0);
  });

  test("maps every supported sort order and the thread starter filter to available controls", () => {
    const $ = load(ADVANCED);
    for (const option of SEARCH_SORT_OPTIONS) {
      for (const titleOnly of [true, false]) {
        const { fields, sortedBy } = searchFormValues("release notes", titleOnly, option, "tester");
        const expectedOrder = titleOnly && option === "relevancy" ? "lastpost" : option;
        expect(sortedBy).toBe(expectedOrder);
        expect(fields).toEqual({
          query: "release notes", titleonly: titleOnly ? "1" : "0", showposts: "0",
          sortby: expectedOrder === "relevancy" ? "rank" : expectedOrder, searchuser: "tester", starteronly: "1",
        });
        for (const [name, value] of Object.entries(fields)) {
          const controls = $(`[name="${name}"]`);
          expect(controls.length).toBeGreaterThan(0);
          if (controls.is("select")) expect(controls.find(`option[value="${value}"]`)).toHaveLength(1);
          if (controls.is('input[type="radio"]')) expect(controls.filter(`[value="${value}"]`)).toHaveLength(1);
        }
      }
    }
    expect(searchFormValues("example", true, "relevancy").fields).not.toHaveProperty("searchuser");
  });

  test("stops before submission if the form lacks an option or the deadline has passed", async () => {
    let unsupported: string | null = "sortby";
    const form = {
      evaluate: async (_: unknown, arg: unknown) => typeof arg === "string" ? true : unsupported,
      $: async () => null,
    };
    const page = { $: async () => form } as unknown as Awaited<ReturnType<typeof browser.navigateWithRetry>>["page"];
    using navigate = spyOn(browser, "navigateWithRetry").mockResolvedValue({ page, html: ADVANCED });
    await expect(searchNativeThreads("example")).rejects.toThrow("requested sortby option");
    unsupported = null;
    const deadline = Date.now() - 1;
    await expect(searchNativeThreads("example", true, "views", "", deadline)).rejects.toThrow("time budget exhausted");
    expect(navigate).toHaveBeenLastCalledWith("https://www.unknowncheats.me/forum/search.php", deadline);
  });

  test("keeps all required title words, skipping common words the forum ignored", () => {
    const notice = '<tr><td class="thead">Words not included in your search: <b><u>how</u></b>, <b><u>to</u></b></td></tr>';
    const html = resultsPage(["Release notes", "How to read notes", "Notes and release dates"], notice);
    const page = parseSearchResultsPage(html, "how to release notes", true);
    expect(page.ignoredWords).toEqual(["how", "to"]);
    expect(page.results.map((row) => row.threadId)).toEqual(["1", "3"]);
    expect(page.pagination).toEqual({ currentPage: 1, totalPages: 25 });
    expect(parseSearchResultsPage(html, "release notes", false).results).toHaveLength(3);
    expect(parseSearchResultsPage(html, "release and notes", true).results).toHaveLength(2);
  });

  test("leaves forum operators intact without treating hyphens and word prefixes as operators", () => {
    const html = resultsPage(["Release notes"]);
    for (const query of ["notes or news", "notes Or news", "notes NOT news", "notes -news", "+notes", '"release date"', "note*"]) {
      expect(parseSearchResultsPage(html, query, true).results).toHaveLength(1);
    }
    for (const query of ["notes news", "release-date", "orange notepad", "C++ notes"]) {
      expect(parseSearchResultsPage(html, query, true).results).toHaveLength(0);
    }
  });

  test("distinguishes empty results from errors and redirects", () => {
    expect(parseSearchResultsPage(resultsPage([]), "example", true).results).toHaveLength(0);
    expect(() => parseSearchResultsPage('<div class="standard_error">Try later</div>', "example", true))
      .toThrow("Forum search failed: Try later");
    expect(() => parseSearchResultsPage("<title>Forum</title>", "example", true))
      .toThrow("Forum did not return search results");
  });
});
