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
