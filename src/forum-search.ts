import { load } from "cheerio";
import { navigateWithRetry } from "./browser.js";
import { getForumIndex } from "./forum-index.js";
import { parseThreadList, type ThreadListEntry } from "./parsers/thread-list.js";
import { normalizeName } from "./offset-discovery.js";

const SEARCH_URL = "https://www.unknowncheats.me/forum/search.php";

// search.php has two navbar quick-search forms before #searchform. They also post to
// search.php, but they send quicksearch=1 and ignore titleonly, sortby, and searchuser.
export const ADVANCED_SEARCH_FORM_SELECTORS = [
  "form#searchform",
  'form[action*="search.php"]:has(input[name="query"]):not(:has(input[name="quicksearch"]))',
];

// Position of the advanced search form in document order, or -1. The form is chosen on
// the page HTML so the choice is testable; the browser then fills the form at that position.
export function advancedSearchFormIndex(html: string): number {
  const $ = load(html);
  const forms: unknown[] = $("form").toArray();
  for (const selector of ADVANCED_SEARCH_FORM_SELECTORS) {
    const form = $(selector).first();
    if (form.length && form.find('input[name="query"]').length) return forms.indexOf(form.get(0));
  }
  return -1;
}

// The tool keeps the "relevancy" name; the forum's sortby option for it is "rank".
const FORUM_SORT_VALUES: Record<string, string> = { relevancy: "rank" };

// Leading + or -, quotes, and wildcards are forum search operators, and so are the words
// "or" and "not" in any case: the forum upper-cases them before searching. "and" is the
// forum's default joining of words, so the title filter never requires it.
const SEARCH_OPERATORS = /(?:^|\s)[-+]|["*]|(?:^|\s)(?:or|not)(?=\s|$)/i;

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

// Field values for the advanced search form. search_user filters by thread starter,
// as the tool describes it, instead of the form's default "Find Posts by User".
export function searchFormValues(query: string, titleOnly: boolean, sortBy: string, searchUser = ""): Record<string, string> {
  return {
    query,
    titleonly: titleOnly ? "1" : "0",
    showposts: "0",
    sortby: forumSortValue(effectiveSort(sortBy, titleOnly)),
    ...(searchUser ? { searchuser: searchUser, starteronly: "1" } : {}),
  };
}

// Titles must contain every query word the forum searched for. Words the forum reports
// as too common or too short are not required, and operator queries are left to the forum.
export function filterTitleMatches(threads: ThreadListEntry[], query: string, ignoredWords: string[] = []): ThreadListEntry[] {
  if (usesSearchOperators(query)) return threads;
  const ignored = new Set(ignoredWords.flatMap((word) => normalizeName(word).split(" ")));
  const terms = normalizeName(query).split(" ").filter((term) => term && term !== "and" && !ignored.has(term));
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
  const html = await page.content();
  const formIndex = advancedSearchFormIndex(html);
  if (formIndex < 0) throw new Error(load(html)('input[name="securitytoken"][value="guest"]').length > 0
    ? "Forum advanced search requires a logged-in session"
    : `Forum search form is unavailable (page: ${await page.title()})`);

  const form = (await page.$$("form"))[formIndex];
  const filled = form && await form.evaluate((element, values) => {
    // Recheck in the page in case scripts changed the forms after the HTML was read.
    if (!element.querySelector('input[name="query"]') || element.querySelector('input[name="quicksearch"]')) return false;
    for (const [name, value] of Object.entries(values)) {
      element.querySelectorAll(`[name="${name}"]`).forEach((field) => {
        if (field instanceof HTMLSelectElement) {
          if ([...field.options].some((option) => option.value === value)) field.value = value;
        } else if (field instanceof HTMLInputElement && (field.type === "radio" || field.type === "checkbox")) {
          field.checked = field.value === value;
        } else if (field instanceof HTMLInputElement) {
          field.value = value;
        }
      });
    }
    return true;
  }, searchFormValues(query, titleOnly, sortBy, searchUser));
  if (!filled) throw new Error("Forum search form changed before it could be filled");

  const submitButton = await form.$('input[type="submit"], button[type="submit"]');
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: Math.max(1, Math.min(30_000, (deadlineAt ?? Infinity) - Date.now())) }),
    submitButton ? submitButton.click() : form.evaluate((element) => (element as HTMLFormElement).requestSubmit()),
  ]);

  const { results, pageTitle, pagination, ignoredWords } = parseSearchResultsPage(await page.content(), query, titleOnly);
  if (results.length > 0) getForumIndex().recordSearchResults(results);
  return { results, pageTitle, pagination, ignoredWords, sortedBy, resultsUrl: page.url() };
}
