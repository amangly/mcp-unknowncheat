import { load } from "cheerio";
import { isForumPostForm, navigateWithRetry } from "./browser.js";
import { getForumIndex } from "./forum-index.js";
import { parseThreadList, type ThreadListEntry } from "./parsers/thread-list.js";
import { normalizeName } from "./offset-discovery.js";

const SEARCH_URL = "https://www.unknowncheats.me/forum/search.php";

// Navbar forms also post to search.php, but ignore the advanced fields.
export const ADVANCED_SEARCH_FORM = 'form:is(#searchform, [name="searchform"], [action*="search.php"])' +
  ':has(input[name="query"]):has([name="titleonly"]):not(:has([name="quicksearch"]))';
export const SEARCH_SUBMIT = ':is(input[type="submit"], button)[name="dosearch"]:not([formaction], [formmethod])';

export const SEARCH_SORT_OPTIONS = ["relevancy", "lastpost", "replycount", "views", "threadstart"] as const;
type SearchSort = typeof SEARCH_SORT_OPTIONS[number];

// The forum's rank mode matches any word. For titles, request all words and order by last activity.
export function searchFormValues(query: string, titleOnly: boolean, sortBy: SearchSort, searchUser = "") {
  const sortedBy = titleOnly && sortBy === "relevancy" ? "lastpost" : sortBy;
  const fields: Record<string, string> = {
    query,
    titleonly: titleOnly ? "1" : "0",
    showposts: "0",
    sortby: sortedBy === "relevancy" ? "rank" : sortedBy,
    ...(searchUser && { searchuser: searchUser, starteronly: "1" }),
  };
  return { fields, sortedBy };
}

// Delegate operators to the forum. For plain queries, require each indexed word except "and".
const SEARCH_OPERATORS = /(?:^|\s)[-+]|["*]|(?:^|\s)(?:or|not)(?=\s|$)/i;

function filterTitleMatches(threads: ThreadListEntry[], query: string, ignoredWords: string[]): ThreadListEntry[] {
  if (SEARCH_OPERATORS.test(query)) return threads;
  const ignored = new Set(ignoredWords.flatMap((word) => normalizeName(word).split(" ")));
  const terms = normalizeName(query).split(" ").filter((term) => term && term !== "and" && !ignored.has(term));
  return threads.filter((thread) => {
    const titleWords = normalizeName(thread.title).split(" ");
    return terms.every((term) => titleWords.includes(term));
  });
}

export function parseSearchResultsPage(html: string, query: string, titleOnly: boolean) {
  const $ = load(html);
  const pageTitle = $("title").text().trim();
  const errorText = $(".standard_error, .errorwrap, .blockbody .error").first().text().trim();
  if (errorText) throw new Error(`Forum search failed: ${errorText}`);
  if (!/Search Results/i.test(pageTitle)) {
    throw new Error(`Forum did not return search results (page: ${pageTitle || "untitled"})`);
  }
  const ignoredNotice = $("td.thead").filter((_, el) => /not included in your search/i.test($(el).text())).first();
  const ignoredWords = ignoredNotice.find("u").map((_, el) => $(el).text().trim()).get().filter(Boolean);
  const parsed = parseThreadList(html);
  const results = titleOnly ? filterTitleMatches(parsed, query, ignoredWords) : parsed;
  const pageNav = $(".pagenav td.vbmenu_control").first().text().trim();
  const pageMatch = pageNav.match(/Page\s+(\d+)\s+of\s+(\d+)/i);
  const pagination = pageMatch ? { currentPage: Number(pageMatch[1]), totalPages: Number(pageMatch[2]) } : undefined;
  return { results, pageTitle, pagination, ignoredWords };
}

export async function searchNativeThreads(query: string, titleOnly = true, sortBy: SearchSort = "relevancy", searchUser = "", deadlineAt?: number) {
  const { page, html } = await navigateWithRetry(SEARCH_URL, deadlineAt);
  const form = await page.$(ADVANCED_SEARCH_FORM);
  if (!form) throw new Error(load(html)('input[name="securitytoken"][value="guest"]').length > 0
    ? "Forum advanced search requires a logged-in session"
    : `Forum search form is unavailable (page: ${await page.title()})`);
  if (!await form.evaluate(isForumPostForm, SEARCH_URL)) throw new Error("Unexpected forum search destination");

  const { fields, sortedBy } = searchFormValues(query, titleOnly, sortBy, searchUser);
  const unsupported = await form.evaluate((element, values) => {
    const form = element as HTMLFormElement;
    for (const [name, value] of Object.entries(values)) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement && (field.type === "checkbox" || field.type === "radio")) {
        field.checked = field.value === value;
        if (!field.checked && (field.type === "radio" || value !== "0")) return name;
      } else if (field instanceof HTMLSelectElement || field instanceof HTMLInputElement || field instanceof RadioNodeList) {
        field.value = value;
        if (field.value !== value) return name;
      } else {
        return name;
      }
    }
    return null;
  }, fields);
  if (unsupported) throw new Error(`Forum search form does not support the requested ${unsupported} option`);

  // The preferences button can appear before Search Now. Never submit it.
  const submit = await form.$(SEARCH_SUBMIT);
  const timeout = Math.min(30_000, (deadlineAt ?? Infinity) - Date.now());
  if (timeout <= 0) throw new Error("Forum search time budget exhausted before submission");
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout }),
    submit ? submit.click() : form.evaluate((element) => (element as HTMLFormElement).requestSubmit()),
  ]);

  const parsed = parseSearchResultsPage(await page.content(), query, titleOnly);
  if (parsed.results.length > 0) getForumIndex().recordSearchResults(parsed.results);
  return { ...parsed, sortedBy, resultsUrl: page.url() };
}
