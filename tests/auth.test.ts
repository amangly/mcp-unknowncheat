import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import { confirmLogin, isLoggedIn, loggedInUsername, loginErrorMessage } from "../src/auth.ts";
import { LOGIN_FORM } from "../src/tools/login.ts";

const MEMBER_TOKEN = "1795843376-11c553ba78962a2662dcdd5a3785e50332c65b59";

// Forum index for a member: the logout link is only in this page's footer.
const MEMBER_INDEX = `<html><head><script>var SECURITYTOKEN = "${MEMBER_TOKEN}";</script></head><body>
  <form action="search.php?do=process" method="post"><input type="hidden" name="securitytoken" value="${MEMBER_TOKEN}"></form>
  <!-- member logout --><td><a rel="nofollow" href="https://www.unknowncheats.me/forum/login.php?do=logout&amp;logouthash=x">Log Out tester</a></td>
</body></html>`;

// Any other member page, such as search results: no logout link, member token only.
const MEMBER_SEARCH_PAGE = `<html><head><script>var SECURITYTOKEN = "${MEMBER_TOKEN}";</script></head><body>
  <form action="search.php?do=process" method="post"><input type="hidden" name="securitytoken" value="${MEMBER_TOKEN}"><input name="query"></form>
  <a rel="nofollow" href="//www.unknowncheats.me/forum/usercp.php">User Control Panel</a>
</body></html>`;

// Guest forum index (login.php redirects guests here).
const GUEST_INDEX = `<html><head><script>var SECURITYTOKEN = "guest";</script></head><body>
  <form action="index.php" method="get" id="pagenav_form"><input type="text" id="pagenav_itxt"><input type="button" value="Go"></form>
  <form action="https://www.unknowncheats.me/forum/login.php" method="post" onsubmit="md5hash(vb_login_password, vb_login_md5password, vb_login_md5password_utf, 1)">
    <input type="text" name="vb_login_username"><input type="password" name="vb_login_password">
    <input type="checkbox" name="cookieuser" value="1"><input type="submit" class="button" value="Log in">
    <input type="hidden" name="securitytoken" value="guest"><input type="hidden" name="do" value="login">
  </form>
  <!-- guest welcome message -->UnknownCheats is a non-profit website<!-- / guest welcome message -->
</body></html>`;

// Guest search.php: a search form with its own submit button comes before the login form.
const GUEST_SEARCH_PAGE = `<html><body>
  <form action="search.php?do=process" method="post"><input type="hidden" name="quicksearch" value="1"><input name="query"><input type="submit" value="Go"></form>
  <form action="https://www.unknowncheats.me/forum/login.php?do=login" method="post">
    <input type="hidden" name="securitytoken" value="guest">
    <input type="text" name="vb_login_username"><input type="password" name="vb_login_password">
    <input type="submit" class="button" value="Log in">
  </form>
</body></html>`;

// vBulletin's "Thank you for logging in" page after a successful POST: no navbar,
// no logout link, and a meta refresh to the forum index.
const LOGIN_REDIRECT = `<html><head><meta http-equiv="Refresh" content="2; URL=https://www.unknowncheats.me/forum/index.php"><title>UnKnoWnCheaTs</title></head>
<body><div class="panel"><blockquote><p><strong>Thank you for logging in, tester.</strong></p>
<div class="smallfont"><a href="https://www.unknowncheats.me/forum/index.php">Click here if your browser does not automatically redirect you.</a></div></blockquote></div></body></html>`;

// vBulletin standard error page for a rejected password.
const BAD_LOGIN = `<html><head><script>var SECURITYTOKEN = "guest";</script></head><body>
<table class="tborder"><tr><td class="tcat">UnKnoWnCheaTs Message</td></tr><tr><td class="panelsurround"><div class="panel"><div align="left">
<!-- main error message -->
<div style="margin: 10px">You have entered an invalid username or password.
  You have used 1 out of 5 login attempts.</div>
<!-- / main error message -->
</div></div></td></tr></table>
<form action="login.php?do=login" method="post"><input type="hidden" name="securitytoken" value="guest"></form></body></html>`;

const CLOUDFLARE = `<html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>`;

describe("login state detection", () => {
  test("recognizes a member on pages without the logout link", () => {
    expect(isLoggedIn(MEMBER_INDEX)).toBe(true);
    expect(isLoggedIn(MEMBER_SEARCH_PAGE)).toBe(true);
    expect(isLoggedIn(`<script>var SECURITYTOKEN = "${MEMBER_TOKEN}";</script>`)).toBe(true);
  });

  test("the token decides over a logout link inside a guest page's post", () => {
    const guestThread = GUEST_INDEX.replace("UnknownCheats is a non-profit website",
      `<div id="post_message_1"><a href="https://www.unknowncheats.me/forum/login.php?do=logout&amp;logouthash=abc">link</a></div>`);
    expect(isLoggedIn(guestThread)).toBe(false);
    expect(isLoggedIn(`<a href="https://www.unknowncheats.me/forum/login.php?do=logout&amp;logouthash=x">Log Out tester</a>`)).toBe(true);
  });

  test("reads the member name from the welcome block or the index logout link", () => {
    expect(loggedInUsername(MEMBER_INDEX)).toBe("tester");
    expect(loggedInUsername(`<div id="welcomelink">Welcome, tester2.</div>`)).toBe("tester2");
    expect(loggedInUsername(MEMBER_SEARCH_PAGE)).toBeUndefined();
    expect(loggedInUsername(GUEST_INDEX)).toBeUndefined();
  });

  test("guest, empty-token, challenge, and redirect pages are not logged in", () => {
    expect(isLoggedIn(GUEST_INDEX)).toBe(false);
    expect(isLoggedIn(BAD_LOGIN)).toBe(false);
    expect(isLoggedIn(`<input type="hidden" name="securitytoken" value="">`)).toBe(false);
    expect(isLoggedIn(CLOUDFLARE)).toBe(false);
    expect(isLoggedIn(LOGIN_REDIRECT)).toBe(false);
  });

  test("a successful login that lands on the redirect page is confirmed on the forum index", async () => {
    const homes: string[] = [];
    const check = await confirmLogin(LOGIN_REDIRECT, async () => { homes.push("home"); return MEMBER_INDEX; });
    expect(check).toEqual({ loggedIn: true, html: MEMBER_INDEX });
    expect(homes).toEqual(["home"]);
  });

  test("a landing page that already shows the member skips the extra request", async () => {
    const check = await confirmLogin(MEMBER_SEARCH_PAGE, async () => { throw new Error("should not load the index"); });
    expect(check.loggedIn).toBe(true);
  });

  test("an interrupted landing page still resolves from the forum index", async () => {
    expect((await confirmLogin("", async () => MEMBER_INDEX)).loggedIn).toBe(true);
  });

  test("a rejected login reports the forum's message without another request", async () => {
    expect(await confirmLogin(BAD_LOGIN, async () => { throw new Error("should not load the index"); })).toEqual({
      loggedIn: false,
      error: "You have entered an invalid username or password. You have used 1 out of 5 login attempts.",
    });
    expect(await confirmLogin(LOGIN_REDIRECT, async () => GUEST_INDEX)).toEqual({
      loggedIn: false,
      error: "Login failed — check credentials",
    });
    expect(loginErrorMessage(`<div id="navbar_notice"> Account is banned </div>`)).toBe("Account is banned");
    expect(loginErrorMessage(GUEST_INDEX)).toBeUndefined();
  });

  test("the login form selector keeps typing and submitting in one form", () => {
    for (const html of [GUEST_INDEX, GUEST_SEARCH_PAGE]) {
      const form = load(html)(LOGIN_FORM).first();
      expect(form.find('input[name="vb_login_username"]').length).toBe(1);
      expect(form.find('input[name="vb_login_password"]').length).toBe(1);
      expect(form.find('input[type="submit"]').first().attr("value")).toBe("Log in");
    }
    expect(load(GUEST_SEARCH_PAGE)('input[type="submit"]').first().attr("value")).toBe("Go");
  });
});
