const FORUM_BASE = "https://www.unknowncheats.me/forum/";

export function normalizeThreadUrl(input: string): string {
  const url = new URL(input, FORUM_BASE);
  if ((url.hostname === "www.unknowncheats.me" || url.hostname === "unknowncheats.me") &&
      (/^\/[a-z0-9-]+\/\d+-[^/]+\.html$/i.test(url.pathname) || url.pathname === "/showthread.php")) {
    url.pathname = `/forum${url.pathname}`;
  }
  return url.toString();
}

// Leave room for the page number and the exporter's timestamp on long thread titles.
export function threadExportSlug(input: string): string {
  let url: URL;
  try {
    url = new URL(input, FORUM_BASE);
  } catch {
    return "thread";
  }
  const last = url.pathname.split("/").filter(Boolean).pop() ?? "";
  const id = url.searchParams.get("t") ?? "";
  const page = url.searchParams.get("page") ?? "";
  const suffix = /^\d{1,10}$/.test(page) ? `-page-${page}` : "";
  const title = /^showthread\.php$/i.test(last)
    ? (/^\d+$/.test(id) ? `thread-${id}` : "thread")
    : last.replace(/\.html?$/i, "");
  const slug = title.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 120 - suffix.length).replace(/^-+|-+$/g, "");
  return (slug || "thread") + suffix;
}

export function isApacheNotFoundPage(html: string): boolean {
  return /<title>\s*404 Not Found\s*<\/title>/i.test(html) &&
    /Apache Server at (?:www\.)?unknowncheats\.me/i.test(html);
}
