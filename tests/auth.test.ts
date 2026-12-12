import { describe, expect, test } from "bun:test";
import { load } from "cheerio";
import { confirmLogin, loginState } from "../src/auth.ts";
import { LOGIN_FORM } from "../src/tools/login.ts";

const MEMBER = '<script>var SECURITYTOKEN = "fixture-member";</script>';
const LOGOUT = '<a href="/forum/login.php?do=logout">Log Out tester</a>';
const GUEST = '<input type="hidden" name="securitytoken" value="guest">';
const REDIRECT = '<meta http-equiv="Refresh" content="2; URL=/forum/"><p>Thank you for logging in.</p>';

describe("login state detection", () => {
  test("recognizes members without a logout link or a visible username", () => {
    for (const html of [MEMBER, '<input name="securitytoken" value="fixture-member">']) {
      expect(loginState(html + '<a href="usercp.php">User Control Panel</a>'))
        .toEqual({ loggedIn: true, username: undefined });
    }
  });

  test("reads the member name from the welcome block or logout link", () => {
    expect(loginState(LOGOUT)).toEqual({ loggedIn: true, username: "tester" });
    for (const welcome of ['<div id="welcomelink">Welcome, tester2.</div>',
      '<div id="userlinks"><b class="bolds">Welcome, tester2!</b></div>']) {
      expect(loginState(MEMBER + welcome)).toEqual({ loggedIn: true, username: "tester2" });
    }
  });

  test("ignores posts and gives explicit guest markers priority over logout links", () => {
    for (const html of [
      GUEST + LOGOUT,
      '<script>var SECURITYTOKEN = \'guest\';</script>' + LOGOUT,
      '<input name="securitytoken" value="">' + LOGOUT,
      '<div id="post_message_1">' + LOGOUT + '</div>',
      '<pre>var SECURITYTOKEN = "example";</pre>',
      '<title>Just a moment...</title>',
      REDIRECT,
    ]) expect(loginState(html)).toEqual({ loggedIn: false });
  });

  test("checks the index once after a redirect or interrupted navigation", async () => {
    for (const html of [REDIRECT, ""]) {
      let visits = 0;
      const check = await confirmLogin(html, async () => { visits++; return MEMBER + LOGOUT; });
      expect(check).toEqual({ loggedIn: true, username: "tester" });
      expect(visits).toBe(1);
    }
    expect(await confirmLogin(REDIRECT, async () => GUEST)).toEqual({
      loggedIn: false, error: "Login failed — check credentials",
    });
  });

  test("accepts a member or reports a rejection without another page request", async () => {
    const unexpected = async () => { throw new Error("Unexpected index request"); };
    expect((await confirmLogin(MEMBER, unexpected)).loggedIn).toBe(true);
    for (const error of [
      '<!-- main error message --><div>Invalid <strong>password.</strong></div><!-- / main error message -->',
      '<div class="standard_error">Invalid password.</div>',
      '<div id="navbar_notice"> Invalid password. </div>',
    ]) {
      expect(await confirmLogin(GUEST + error, unexpected)).toEqual({ loggedIn: false, error: "Invalid password." });
    }
  });

  test("selects the login form when a search form comes first", () => {
    const $ = load(`
      <form action="search.php"><input name="query"><input type="submit" value="Go"></form>
      <form action="login.php?do=login" method="post">
        <input name="vb_login_username"><input type="password" name="vb_login_password">
        <input type="submit" value="Log in">
      </form>`);
    expect($(LOGIN_FORM).find('input[type="submit"]').attr("value")).toBe("Log in");
  });
});
