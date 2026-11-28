import { load, type CheerioAPI } from "cheerio";

const LOGIN_FAILED = "Login failed — check credentials";

function securityToken($: CheerioAPI, html: string): string | undefined {
  return $('input[name="securitytoken"]').first().attr("value") ?? html.match(/\bSECURITYTOKEN\s*=\s*"([^"]*)"/)?.[1];
}

// The forum shows the logout link only in the forum index footer. vBulletin prints a
// security token on every page instead: guests get the literal "guest", members get a
// per-user token, so a non-guest token means the page was rendered for a logged-in user.
export function isLoggedIn(html: string): boolean {
  const $ = load(html);
  if ($('a[href*="login.php?do=logout"]').length > 0) return true;
  const token = securityToken($, html);
  return !!token && token !== "guest";
}

// vBulletin error pages wrap the message in "main error message" comments.
export function loginErrorMessage(html: string): string | undefined {
  const block = html.match(/<!--\s*main error message\s*-->([\s\S]*?)<!--\s*\/\s*main error message\s*-->/i)?.[1];
  const text = block !== undefined
    ? load(block).text()
    : load(html)(".standard_error, .errorwrap, .error, #navbar_notice").first().text();
  const message = text.replace(/\s+/g, " ").trim();
  return message ? message.slice(0, 300) : undefined;
}

export type LoginCheck = { loggedIn: true; html: string } | { loggedIn: false; error: string };

// After a successful login the forum answers with a short "Thank you for logging in"
// redirect page that has neither the logout link nor, in some templates, a token. When
// the landing page does not show a logged-in session, the forum index decides.
export async function confirmLogin(landingHtml: string, loadHome: () => Promise<string>): Promise<LoginCheck> {
  if (isLoggedIn(landingHtml)) return { loggedIn: true, html: landingHtml };
  const homeHtml = await loadHome();
  if (isLoggedIn(homeHtml)) return { loggedIn: true, html: homeHtml };
  return { loggedIn: false, error: loginErrorMessage(landingHtml) ?? LOGIN_FAILED };
}
