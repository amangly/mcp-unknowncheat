const FORUM_BASE = "https://www.unknowncheats.me/forum/";

export function normalizeThreadUrl(input: string): string {
  const url = new URL(input, FORUM_BASE);
  if ((url.hostname === "www.unknowncheats.me" || url.hostname === "unknowncheats.me") &&
      (/^\/[a-z0-9-]+\/\d+-[^/]+\.html$/i.test(url.pathname) || url.pathname === "/showthread.php")) {
    url.pathname = `/forum${url.pathname}`;
  }
  return url.toString();
}

/**
 * Builds a filesystem-safe base name for a thread URL, e.g. `716406-apex-offsets-page-1027`.
 * Query strings and characters that are illegal in Windows file names never reach the result.
 */
export function threadExportSlug(input: string): string {
  let raw = "";
  try {
    const url = new URL(input, FORUM_BASE);
    const last = url.pathname.split("/").filter(Boolean).pop() ?? "";
    const threadId = url.searchParams.get("t");
    raw = last === "showthread.php" && threadId ? `thread-${threadId}` : last.replace(/\.html?$/i, "");
    const page = url.searchParams.get("page");
    if (page) raw += `-page-${page}`;
  } catch {
    raw = "";
  }
  const safe = raw
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-")
    .replace(/[. ]+$/, "")
    .slice(0, 120);
  return safe || "thread";
}

export function isApacheNotFoundPage(html: string): boolean {
  return /<title>\s*404 Not Found\s*<\/title>/i.test(html) &&
    /Apache Server at (?:www\.)?unknowncheats\.me/i.test(html);
}
