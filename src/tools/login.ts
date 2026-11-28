import { withBrowserSession } from "../browser.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { load } from "cheerio";
import { navigateWithRetry } from "../browser.js";
import { clearCache } from "../crawl.js";
import { confirmLogin, isLoggedIn } from "../auth.js";

const UC_LOGIN = "https://www.unknowncheats.me/forum/login.php";
const UC_HOME = "https://www.unknowncheats.me/forum/";
export const LOGIN_FORM = 'form:has(input[name="vb_login_username"]):has(input[name="vb_login_password"])';

export function registerLogin(server: McpServer): void {
  server.tool(
    "login",
    "Log into UnknownCheats with username and password",
    {
      username: z.string().describe("UnknownCheats username"),
      password: z.string().describe("UnknownCheats password"),
    },
    async ({ username, password }) => withBrowserSession(async () => {
      try {
        const { page } = await navigateWithRetry(UC_LOGIN);

        if (isLoggedIn(await page.content())) {
          return {
            content: [{ type: "text", text: JSON.stringify({ success: true, alreadyLoggedIn: true }) }],
          };
        }

        // Fill and submit one login form. Guests are redirected from login.php to the
        // forum index, where the first submit button is not always the login button.
        const form = await page.$(LOGIN_FORM);
        if (!form) throw new Error(`Login form not found (page: ${await page.title()})`);
        const usernameInput = await form.$('input[name="vb_login_username"]');
        const passwordInput = await form.$('input[name="vb_login_password"]');
        if (!usernameInput || !passwordInput) throw new Error("Login form is missing its username or password field");
        await usernameInput.type(username, { delay: 60 });
        await passwordInput.type(password, { delay: 60 });
        const submitButton = await form.$('input[type="submit"], button[type="submit"]');

        // The forum answers with a short redirect page; a slow or interrupted navigation
        // is not a failed login, so the session state decides.
        await Promise.all([
          page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined),
          submitButton ? submitButton.click() : form.evaluate((element) => (element as HTMLFormElement).requestSubmit()),
        ]);

        const landingHtml = await page.content().catch(() => "");
        const check = await confirmLogin(landingHtml, async () => (await navigateWithRetry(UC_HOME)).html);

        if (!check.loggedIn) {
          return {
            content: [{ type: "text", text: JSON.stringify({ success: false, error: check.error }) }],
            isError: true,
          };
        }

        clearCache();

        // Extract username from page to confirm
        const welcomeText = load(check.html)("#welcomelink, .welcomelink").first().text().trim();
        const match = welcomeText.match(/Welcome,?\s+(.+)/i);
        const confirmedUsername = match ? match[1].replace(/[!.]+$/, "").trim() : username;

        return {
          content: [{ type: "text", text: JSON.stringify({ success: true, username: confirmedUsername }) }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Error: ${message}` }],
          isError: true,
        };
      }
    })
  );
}
