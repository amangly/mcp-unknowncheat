import { withBrowserSession } from "../browser.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { loginState } from "../auth.js";
import { fetchHtml } from "../crawl.js";

const UC_HOME = "https://www.unknowncheats.me/forum/";

export function registerCheckLogin(server: McpServer): void {
  server.tool("check_login", "Check if the browser session is logged into UnknownCheats", async () => withBrowserSession(async () => {
    try {
      // Refresh the page used by search_forum after a manual sign-in or sign-out.
      const html = await fetchHtml(UC_HOME, { bypassCache: true });
      return {
        content: [{ type: "text", text: JSON.stringify(loginState(html)) }],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: "text", text: `Error: ${message}` }],
        isError: true,
      };
    }
  }));
}
