import { load } from "cheerio";
import { navigateWithRetry } from "./browser.js";
import { getForumIndex } from "./forum-index.js";
import { parseThreadList, type ThreadListEntry } from "./parsers/thread-list.js";
import { normalizeName } from "./offset-discovery.js";

const SEARCH_URL = "https://www.unknowncheats.me/forum/search.php";
const FORM_MARKER = "data-mcp-advanced-search";

// search.php has two navbar quick-search forms before #searchform. They also post to
// search.php, but they send quicksearch=1 and ignore titleonly, sortby, and searchuser.
// Each selector is tried in order with querySelector, so a quick-search form never wins.
export const ADVANCED_SEARCH_FORM_SELECTORS = [
  "form#searchform",
  'form[action*="search.php"]:has(input[name="query"]):not(:has(input[name="quicksearch"]))',
];

// The tool keeps the "relevancy" name; the forum's sortby option for it is "rank".
const FORUM_SORT_VALUES: Record<string, string> = { relevancy: "rank" };

// Leading + or -, quotes, wildcards, and upper-case boolean words are forum search operators.
const SEARCH_OPERATORS = /(?:^|\s)[-+]|["*]|\b(?:AND|OR|NOT)\b/;

// With sortby=rank the forum matches any word ("a b" becomes "a OR b"), so the first
// page of a title-only search is often titles that share one common word, and the
// all-words title filter leaves nothing. Every other sort order matches all words and
// drops stopwords itself. Marking words as required with "+" does not help: a required
// stopword is never indexed, so "+how +to +get +deadlock +offsets" has no matches.
// Title-only relevancy searches therefore use all-words matching, newest first.
export function effectiveSort(sortBy: string, titleOnly: boolean): string {
  return titleOnly && sortBy === "relevancy" ? "lastpost" : sortBy;
}

export function forumSortValue(sortBy: string): string {
  return FORUM_SORT_VALUES[sortBy] ?? sortBy;
}

export function usesSearchOperators(query: string): boolean {
  return SEARCH_OPERATORS.test(query);
}

// Titles must contain every query word the forum searched for. Words the forum reports
// as too common or too short are not required, and operator queries are left to the forum.
export function filterTitleMatches(threads: ThreadListEntry[], query: string, ignoredWords: string[] = []): ThreadListEntry[] {
  if (usesSearchOperators(query)) return threads;
  const ignored = new Set(ignoredWords.flatMap((word) => normalizeName(word).split(" ")));
  const terms = normalizeName(query).split(" ").filter((term) => term && !ignored.has(term));
  return threads.filter((thread) => {
    const titleWords = normalizeName(thread.title).split(" ");
    return terms.every((term) => titleWords.includes(term));
  });
}

export interface SearchResultsPage {
  results: ThreadListEntry[];
  pageTitle: string;
  pagination?: { currentPage: number; totalPages: number };
  ignoredWords: string[];
}

export function parseSearchResultsPage(html: string, query: string, titleOnly: boolean): SearchResultsPage {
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
  const pageMatch = pageNav.match(/Page (\d+) of (\d+)/);
  const pagination = pageMatch ? { currentPage: Number(pageMatch[1]), totalPages: Number(pageMatch[2]) } : undefined;
  return { results, pageTitle, pagination, ignoredWords };
}

export async function searchNativeThreads(query: string, titleOnly = true, sortBy = "relevancy", searchUser = "", deadlineAt?: number) {
  const sortedBy = effectiveSort(sortBy, titleOnly);
  const { page } = await navigateWithRetry(SEARCH_URL, deadlineAt);
  const submitted = await page.evaluate((opts) => {
    const form = opts.selectors
      .map((selector) => document.querySelector(selector))
      .find((candidate): candidate is HTMLFormElement =>
        candidate instanceof HTMLFormElement && !!candidate.querySelector('input[name="query"]'));
    if (!form) return { ok: false, loginRequired: !!document.querySelector('input[name="securitytoken"][value="guest"]') };
    const input = form.querySelector('input[name="query"]') as HTMLInputElement;
    input.value = opts.query;
    const titleSelect = form.querySelector('select[name="titleonly"]') as HTMLSelectElement | null;
    if (titleSelect?.querySelector(`option[value="${opts.titleOnly ? "1" : "0"}"]`)) titleSelect.value = opts.titleOnly ? "1" : "0";
    const showThreads = form.querySelector('input[name="showposts"][value="0"]') as HTMLInputElement | null;
    if (showThreads) showThreads.checked = true;
    const sortSelect = form.querySelector('select[name="sortby"]') as HTMLSelectElement | null;
    if (sortSelect?.querySelector(`option[value="${opts.sortBy}"]`)) sortSelect.value = opts.sortBy;
    if (opts.searchUser) {
      const userInput = form.querySelector('input[name="searchuser"]') as HTMLInputElement | null;
      if (userInput) userInput.value = opts.searchUser;
    }
    form.setAttribute(opts.marker, "1");
    return { ok: true, loginRequired: false };
  }, {
    query,
    titleOnly,
    sortBy: forumSortValue(sortedBy),
    searchUser,
    selectors: ADVANCED_SEARCH_FORM_SELECTORS,
    marker: FORM_MARKER,
  });
  if (!submitted.ok) throw new Error(submitted.loginRequired
    ? "Forum advanced search requires a logged-in session"
    : `Forum search form is unavailable (page: ${await page.title()})`);

  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: Math.max(1, Math.min(30_000, (deadlineAt ?? Infinity) - Date.now())) }),
    page.evaluate((marker) => {
      const form = document.querySelector(`form[${marker}]`) as HTMLFormElement | null;
      if (!form) throw new Error("Forum search form disappeared before submission");
      const button = form.querySelector('input[type="submit"], button[type="submit"]') as HTMLElement | null;
      if (button) button.click();
      else form.requestSubmit();
    }, FORM_MARKER),
  ]);

  const { results, pageTitle, pagination, ignoredWords } = parseSearchResultsPage(await page.content(), query, titleOnly);
  if (results.length > 0) getForumIndex().recordSearchResults(results);
  return { results, pageTitle, pagination, ignoredWords, sortedBy, resultsUrl: page.url() };
}
