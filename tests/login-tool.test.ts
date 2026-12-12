import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import * as browser from "../src/browser.ts";
import { clearCache, fetchHtml, getCacheStats } from "../src/crawl.ts";
import { registerCheckLogin } from "../src/tools/check-login.ts";
import { registerLogin } from "../src/tools/login.ts";

const client = new Client({ name: "login-test", version: "1" });
const server = new McpServer({ name: "login-test", version: "1" });
const original = { UC_USERNAME: process.env.UC_USERNAME, UC_PASSWORD: process.env.UC_PASSWORD };
const guest = '<input name="securitytoken" value="guest">';
const member = '<a href="/forum/login.php?do=logout">Log Out tester</a>';
type Page = Awaited<ReturnType<typeof browser.navigateWithRetry>>["page"];

function payload(result: unknown) {
  const [first] = CallToolResultSchema.parse(result).content;
  if (first?.type !== "text") throw new Error("Expected a JSON text result");
  return JSON.parse(first.text);
}

beforeAll(async () => {
  registerLogin(server);
  registerCheckLogin(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
});
afterAll(async () => {
  await client.close();
  await server.close();
});
beforeEach(() => {
  process.env.UC_USERNAME = "configured-user";
  process.env.UC_PASSWORD = "configured-pass";
});
afterEach(() => {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  clearCache();
});

test("missing or partial credentials stop before opening a browser", async () => {
  using navigate = spyOn(browser, "navigateWithRetry").mockRejectedValue(new Error("Unexpected navigation"));
  for (const args of [{ username: "other" }, { password: "explicit" }, { username: "", password: "" }]) {
    const result = await client.callTool({ name: "login", arguments: args });
    expect(result.isError).toBe(true);
    expect(payload(result).error).toContain("Provide username and password together");
  }
  delete process.env.UC_PASSWORD;
  const missing = await client.callTool({ name: "login", arguments: {} });
  expect(missing.isError).toBe(true);
  expect(payload(missing).error).toContain("UC_USERNAME and UC_PASSWORD");
  expect(navigate).not.toHaveBeenCalled();
});

test("login keeps the configured password out of browser errors", async () => {
  using navigate = spyOn(browser, "navigateWithRetry").mockRejectedValue(new Error("Failed with configured-pass"));
  const result = await client.callTool({ name: "login", arguments: {} });
  expect(result.isError).toBe(true);
  expect(payload(result)).toEqual({ success: false, error: "Failed with [redacted]" });
  expect(navigate).toHaveBeenCalledTimes(1);
});

test("login reports the active account and drops cached guest pages after manual sign-in", async () => {
  using navigate = spyOn(browser, "navigateWithRetry")
    .mockResolvedValueOnce({ page: {} as Page, html: guest })
    .mockResolvedValue({ page: {} as Page, html: member });
  await fetchHtml("https://www.unknowncheats.me/forum/");
  expect(getCacheStats().entries).toBe(1);

  const result = await client.callTool({ name: "login", arguments: { username: "other", password: "unused" } });
  expect(result.isError).toBeUndefined();
  expect(payload(result)).toEqual({ success: true, alreadyLoggedIn: true, username: "tester" });
  expect(getCacheStats().entries).toBe(0);
  const status = await client.callTool({ name: "check_login" });
  expect(payload(status)).toEqual({ loggedIn: true, username: "tester" });
  expect(await fetchHtml("https://www.unknowncheats.me/forum/")).toBe(member);
  expect(navigate).toHaveBeenCalledTimes(3);
});

test("login uses one complete pair, with explicit arguments taking priority", async () => {
  const typed: string[] = [];
  const field = { evaluate: async () => {}, type: async (value: string) => { typed.push(value); } };
  const form = {
    evaluate: async () => true,
    $: async (selector: string) => selector.includes("submit") ? { click: async () => {} } : field,
  };
  const page = {
    $: async () => form,
    waitForNavigation: async () => {},
    content: async () => '<input name="securitytoken" value="fixture-member">',
  } as unknown as Page;
  using navigate = spyOn(browser, "navigateWithRetry").mockResolvedValue({ page, html: guest });
  const configured = await client.callTool({ name: "login", arguments: {} });
  const explicit = await client.callTool({ name: "login", arguments: { username: "explicit", password: "other-pass" } });
  expect(typed).toEqual(["configured-user", "configured-pass", "explicit", "other-pass"]);
  expect(payload(configured)).toEqual({ success: true, username: "configured-user" });
  expect(payload(explicit)).toEqual({ success: true, username: "explicit" });
  expect(navigate).toHaveBeenCalledTimes(2);
});
