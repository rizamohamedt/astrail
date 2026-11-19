import { parseArgs } from "node:util";

export const clients = {
  claude: { file: ".mcp.json", key: "mcpServers" },
  copilot: { file: ".mcp.json", key: "mcpServers" },
  cursor: { file: ".cursor/mcp.json", key: "mcpServers" },
  vscode: { file: ".vscode/mcp.json", key: "servers" },
  codex: { file: ".codex/config.toml", key: "mcp_servers" },
};

export const agentHelp = `Connect a generated MCP server to a client in the current project.

  astrail agent setup  --client CLIENT --local DIR [--name ID] [--dry-run]
  astrail agent show   --client CLIENT --local DIR [--name ID]
  astrail agent check  --client CLIENT --local DIR [--name ID]
  astrail agent remove --client CLIENT --local DIR [--name ID] [--dry-run]

  --client CLIENT  claude, copilot, cursor, vscode or codex
  --local DIR      Generated server directory within this project
  --name ID        Override the server name derived from the API title
  --dry-run        Preview setup or removal without writing files
  --json           Print a single JSON result
  -h, --help       Show this help

Choose copilot for portable .mcp.json or vscode for editor-managed .vscode/mcp.json.
Use show for a copyable snippet, or check to detect missing or changed entries.
Review server.cjs before letting the client start it.
`;

export function parseAgentArgs(args) {
  const { values, positionals, tokens } = parseArgs({
    args, allowPositionals: true, tokens: true,
    options: {
      client: { type: "string" }, local: { type: "string" }, name: { type: "string" },
      "dry-run": { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || !args.length) return { help: true };
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new Error(`Specify --${token.name} only once.`);
    seen.add(token.name);
  }
  const [action] = positionals;
  if (positionals.length !== 1 || !["setup", "show", "check", "remove"].includes(action)) {
    throw new Error("Choose one agent action from setup, show, check or remove.");
  }
  if (!Object.hasOwn(clients, values.client)) throw new Error("Choose --client claude, copilot, cursor, vscode or codex.");
  if (!values.local?.trim()) throw new Error("Provide a generated server directory with --local DIR.");
  if (values.name !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(values.name)) {
    throw new Error("--name must start with a letter or digit. Use letters, digits, underscores and hyphens.");
  }
  if (values["dry-run"] && !["setup", "remove"].includes(action)) {
    throw new Error("Use --dry-run with setup or remove.");
  }
  return { action, ...values };
}
