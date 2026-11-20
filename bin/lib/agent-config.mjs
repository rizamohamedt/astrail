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

function readJson(text, key) {
  let config;
  try { config = JSON.parse(text); }
  catch { throw new Error("Expected strict JSON. For comments or trailing commas, merge the output of astrail agent show manually."); }
  const object = value => value && typeof value === "object" && !Array.isArray(value);
  if (!object(config) || (Object.hasOwn(config, key) && !object(config[key]))) {
    throw new Error(`Expected an object with an optional ${key} object. Run astrail agent show for a snippet.`);
  }
  return config;
}
