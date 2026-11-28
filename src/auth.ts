import { load, type CheerioAPI } from "cheerio";

const LOGIN_FAILED = "Login failed — check credentials";

function securityToken($: CheerioAPI, html: string): string | undefined {
  return $('input[name="securitytoken"]').first().attr("value") ?? html.match(/\bSECURITYTOKEN\s*=\s*"([^"]*)"/)?.[1];
}

// vBulletin prints a security token on every page: guests get the literal "guest",
// members get a per-user token. The token decides when present. The forum shows the
// logout link only in the forum index footer, and a post can also contain such a link,
// so the link is only a fallback for pages without a token.
export function isLoggedIn(html: string): boolean {
  const $ = load(html);
  const token = securityToken($, html);
  if (token !== undefined) return token !== "" && token !== "guest";
  return $('a[href*="login.php?do=logout"]').length > 0;
}

// The member name from a "Welcome, name" block, or from the forum index's "Log Out name" link.
export function loggedInUsername(html: string): string | undefined {
  const $ = load(html);
  const welcome = $("#welcomelink, .welcomelink").first().text().trim().match(/Welcome,?\s+(.+)/i)?.[1];
  const logout = $('a[href*="login.php?do=logout"]').first().text().trim().match(/^Log\s*Out\s+(.+)$/i)?.[1];
  const name = (welcome ?? logout)?.replace(/[!.]+$/, "").trim();
  return name || undefined;
}

// vBulletin error pages wrap the message in "main error message" comments. The block is
// rendered when login.php rejects the POST (bad password, strike limit).
function mainErrorMessage(html: string): string | undefined {
  const block = html.match(/<!--\s*main error message\s*-->([\s\S]*?)<!--\s*\/\s*main error message\s*-->/i)?.[1];
  const message = block === undefined ? "" : load(block).text().replace(/\s+/g, " ").trim();
  return message ? message.slice(0, 300) : undefined;
}

export function loginErrorMessage(html: string): string | undefined {
  const fallback = load(html)(".standard_error, .errorwrap, .error, #navbar_notice").first().text().replace(/\s+/g, " ").trim();
  return mainErrorMessage(html) ?? (fallback ? fallback.slice(0, 300) : undefined);
}

export type LoginCheck = { loggedIn: true; html: string } | { loggedIn: false; error: string };

// After a successful login the forum answers with a short "Thank you for logging in"
// redirect page that has neither the logout link nor, in some templates, a token. A
// rejected login shows the forum's error message. Only when the landing page shows
// neither a member session nor an error does the forum index decide; loading it replaces
// the redirect page's own refresh to the same URL.
export async function confirmLogin(landingHtml: string, loadHome: () => Promise<string>): Promise<LoginCheck> {
  if (isLoggedIn(landingHtml)) return { loggedIn: true, html: landingHtml };
  const rejected = mainErrorMessage(landingHtml);
  if (rejected) return { loggedIn: false, error: rejected };
  const homeHtml = await loadHome();
  if (isLoggedIn(homeHtml)) return { loggedIn: true, html: homeHtml };
  return { loggedIn: false, error: loginErrorMessage(landingHtml) ?? LOGIN_FAILED };
}
