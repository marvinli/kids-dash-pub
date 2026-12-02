import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { clientFromEnv, familyFromEnv } from "./admin-client";
import { createMcpServer } from "./mcp";
import { FamilyAdmin } from "./transport";

// stdout is the MCP channel; anything diagnostic goes to stderr.
const family = familyFromEnv();
if (!family) {
  console.error("Set KIDS_DASH_FAMILY to the id of the family this MCP manages");
  process.exit(2);
}
const server = createMcpServer(new FamilyAdmin(clientFromEnv(), family));
await server.connect(new StdioServerTransport());
console.error("kids-dash MCP ready");
