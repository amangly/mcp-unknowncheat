import { afterAll, expect, mock, test } from "bun:test";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// Only navigation is faked; the real crawl cache and browser session queue are used.
const realBrowser = await import("../src/browser.ts");
let served = "";
mock.module("../src/browser.ts", () => ({
  ...realBrowser,
  navigateWithRetry: async () => ({ page: { content: async () => served }, html: served }),
}));
afterAll(() => {
  mock.module("../src/browser.ts", () => realBrowser);
});

const { fetchHtml, getCacheStats, clearCache } = await import("../src/crawl.ts");
const { registerLogin } = await import("../src/tools/login.ts");

type ToolResult = { content: Array<{ text: string }>; isError?: boolean };
let handler!: (args: { username: string; password: string }) => Promise<ToolResult>;
registerLogin({ tool: (...args: unknown[]) => { handler = args[args.length - 1] as typeof handler; } } as unknown as McpServer);

const GUEST_INDEX = `<script>var SECURITYTOKEN = "guest";</script><input type="hidden" name="securitytoken" value="guest">`;
const MEMBER_INDEX = `<script>var SECURITYTOKEN = "1795843376-11c553ba78962a2662dcdd5a3785e50332c65b59";</script>
  <a href="https://www.unknowncheats.me/forum/login.php?do=logout&amp;logouthash=x">Log Out tester</a>`;

test("login on a session signed in by hand reports the account and drops cached guest pages", async () => {
  clearCache();
  served = GUEST_INDEX;
  await fetchHtml("https://www.unknowncheats.me/forum/");
  expect(getCacheStats().entries).toBe(1);

  served = MEMBER_INDEX;
  const result = await handler({ username: "other-account", password: "unused" });
  expect(result.isError).toBeUndefined();
  expect(JSON.parse(result.content[0].text)).toEqual({ success: true, alreadyLoggedIn: true, username: "tester" });
  expect(getCacheStats().entries).toBe(0);
});
