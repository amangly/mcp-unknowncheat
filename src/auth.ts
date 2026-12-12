import { load } from "cheerio";

const LOGIN_FAILED = "Login failed — check credentials";

type Member = { loggedIn: true; username?: string };

// vBulletin marks guests explicitly. Only the forum index reliably has a logout link.
export function loginState(html: string): Member | { loggedIn: false } {
  const $ = load(html);
  $('[id^="post_message_"]').remove();
  const token = ($('input[name="securitytoken"]').first().attr("value")
    ?? $("script").text().match(/\bSECURITYTOKEN\s*=\s*["']([^"']*)["']/)?.[1])?.trim();
  const logout = $('a[href*="login.php?do=logout"]').first();
  const loggedIn = token === undefined ? logout.length > 0 : token !== "" && token !== "guest";
  if (!loggedIn) return { loggedIn: false };

  const welcome = $("#welcomelink, .welcomelink, #userlinks .bolds").first().text().trim().match(/Welcome,?\s+(.+)/i)?.[1];
  const logoutName = logout.text().trim().match(/^Log\s*Out\s+(.+)$/i)?.[1];
  const username = (welcome ?? logoutName)?.replace(/[!.]+$/, "").trim();
  return { loggedIn: true, username: username || undefined };
}

export function isLoggedIn(html: string): boolean {
  return loginState(html).loggedIn;
}

// vBulletin wraps the reason for a rejected form submission in HTML comments.
function loginErrorMessage(html: string): string | undefined {
  const block = html.match(/<!--\s*main error message\s*-->([\s\S]*?)<!--\s*\/\s*main error message\s*-->/i)?.[1];
  const message = block
    ? load(block).text()
    : load(html)(".standard_error, .errorwrap, .error, #navbar_notice").first().text();
  return message.replace(/\s+/g, " ").trim().slice(0, 300) || undefined;
}

// The temporary redirect page can lack session markers. Check the index once in that case.
export async function confirmLogin(landingHtml: string, loadHome: () => Promise<string>): Promise<Member | { loggedIn: false; error: string }> {
  const landing = loginState(landingHtml);
  if (landing.loggedIn) return landing;
  const error = loginErrorMessage(landingHtml);
  if (error) return { loggedIn: false, error };
  const home = loginState(await loadHome());
  return home.loggedIn ? home : { loggedIn: false, error: LOGIN_FAILED };
}
