import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { callTool } from "./operations.mjs";

async function main() {
  const file = join(dirname(process.argv[1]), "astrail.json");
  const manifest = JSON.parse(await readFile(file, "utf8"));
  const { name, version, tools } = manifest;
  const server = new Server({ name, version }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) => callTool(manifest, params, signal));
  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  process.stderr.write(`Could not start the local Astrail server. Check astrail.json next to the server file. ${error.message}\n`);
  process.exitCode = 1;
});
