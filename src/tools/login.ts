import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { isForumPostForm, navigateWithRetry, withBrowserSession } from "../browser.js";
import { clearCache, fetchHtml } from "../crawl.js";
import { confirmLogin, loginState } from "../auth.js";

const UC_HOME = "https://www.unknowncheats.me/forum/";
const UC_LOGIN = UC_HOME + "login.php";
export const LOGIN_FORM = 'form:has(input[name="vb_login_username"]):has(input[type="password"][name="vb_login_password"])';

function failure(error: string) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ success: false, error }) }],
    isError: true,
  };
}

function success(username?: string, alreadyLoggedIn = false) {
  // A manual sign-in can leave guest pages in the cache too.
  clearCache();
  const result = { success: true, username, ...(alreadyLoggedIn && { alreadyLoggedIn }) };
  return { content: [{ type: "text" as const, text: JSON.stringify(result) }] };
}

async function login(username: string, password: string) {
  try {
    const { page, html } = await navigateWithRetry(UC_LOGIN);
    const current = loginState(html);
    if (current.loggedIn) return success(current.username, true);

    const form = await page.$(LOGIN_FORM);
    if (!form) return failure("Login form not found");
    if (!await form.evaluate(isForumPostForm, UC_LOGIN)) return failure("Unexpected forum login destination");

    const usernameInput = await form.$('input[name="vb_login_username"]');
    const passwordInput = await form.$('input[type="password"][name="vb_login_password"]');
    if (!usernameInput || !passwordInput) return failure("Missing login form fields");
    // Type into cleared fields so a prefilled username is replaced.
    await usernameInput.evaluate((input) => { input.value = ""; });
    await usernameInput.type(username, { delay: 60 });
    await passwordInput.evaluate((input) => { input.value = ""; });
    await passwordInput.type(password, { delay: 60 });
    const submit = await form.$(':is(input, button)[type="submit"]:not([formaction], [formmethod])');

    // A timeout on the redirect alone cannot tell us whether the login succeeded.
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch((error) => {
        if (!(error instanceof Error) || (error.name !== "TimeoutError" && !error.message.includes("ERR_ABORTED"))) throw error;
      }),
      submit ? submit.click() : form.evaluate((element) => (element as HTMLFormElement).requestSubmit()),
    ]);

    const landing = await page.content().catch(() => "");
    const check = await confirmLogin(landing, () => fetchHtml(UC_HOME, { bypassCache: true }));
    if (!check.loggedIn) return failure(check.error.replaceAll(password, "[redacted]"));
    return success(check.username ?? username);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return failure(message.replaceAll(password, "[redacted]"));
  }
}

export function registerLogin(server: McpServer): void {
  server.tool(
    "login",
    "Log into UnknownCheats. Pass both username and password, or omit both to use UC_USERNAME and UC_PASSWORD.",
    {
      username: z.string().optional().describe("UnknownCheats username"),
      password: z.string().optional().describe("UnknownCheats password"),
    },
    async (args) => {
      const useEnv = args.username === undefined && args.password === undefined;
      const username = useEnv ? process.env.UC_USERNAME : args.username;
      const password = useEnv ? process.env.UC_PASSWORD : args.password;
      if (!username?.trim() || !password) {
        return failure("Provide username and password together, or set UC_USERNAME and UC_PASSWORD and call login({})");
      }
      return withBrowserSession(() => login(username, password));
    }
  );
}
