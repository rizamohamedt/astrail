import { isDeepStrictEqual } from "node:util";
import { clients } from "./agent-options.mjs";

export function serverSnippet(client, name, server) {
  if (client === "codex") {
    return `[mcp_servers.${name}]\ncommand = "node"\nargs = [${JSON.stringify(server)}]\n`;
  }
  const stdio = { command: "node", args: [server] };
  if (client !== "cursor") stdio.type = "stdio";
  return { [clients[client].key]: { [name]: stdio } };
}

function planToml(text, snippet, remove) {
  if (!text.trim()) return { state: "missing", next: snippet };
  if (text.replaceAll("\r\n", "\n") !== snippet) return { state: "conflict" };
  return { state: "current", next: remove ? "" : text };
}
