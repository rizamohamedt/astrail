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

// JSON.parse has already checked the grammar. Locate direct properties only,
// skipping nested collections and respecting punctuation inside quoted strings.
function members(text, start) {
  const tokens = /"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g;
  tokens.lastIndex = start + 1;
  const result = new Map();
  let depth = 0;
  let entry;
  for (const token of text.matchAll(tokens)) {
    const [value] = token;
    if (!depth && value === "}") break;
    if (!depth && value === ",") {
      entry = undefined;
      continue;
    }
    if (!entry) {
      const name = JSON.parse(value);
      if (result.has(name)) throw new Error("Duplicate JSON keys. Resolve them before editing the client configuration.");
      entry = { start: token.index };
      result.set(name, entry);
      continue;
    }
    if (value === ":") continue;
    entry.value ??= token.index;
    entry.end = token.index + value.length;
    if (value === "{" || value === "[") depth++;
    if (value === "}" || value === "]") depth--;
  }
  return result;
}

function addMember(text, start, entries, key, value) {
  const last = [...entries.values()].at(-1);
  const offset = last?.end ?? start + 1;
  const indent = text.match(/\n([ \t]+)"/)?.[1] ?? "  ";
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lineIndent = index => text.slice(text.lastIndexOf("\n", index) + 1, index).match(/^[ \t]*/)[0];
  const base = lineIndent(start);
  const existing = last ? lineIndent(last.start) : "";
  const pad = existing.length > base.length ? existing : base + indent;
  const formatted = JSON.stringify(value, null, indent).replaceAll("\n", () => newline + pad);
  const prefix = last ? "," : "";
  const suffix = text[offset] === "}" ? newline + base : "";
  return text.slice(0, offset) + prefix + newline + pad + JSON.stringify(key) + ": " + formatted + suffix + text.slice(offset);
}

function removeMember(text, entries, name) {
  const list = [...entries.values()];
  const target = entries.get(name);
  const index = list.indexOf(target);
  const start = index > 0 ? list[index - 1].end : target.start;
  const end = index === 0 && list.length > 1 ? list[1].start : target.end;
  return text.slice(0, start) + text.slice(end);
}

export function planConfig(text, client, name, snippet, remove) {
  if (client === "codex") return planToml(text, snippet, remove);
  if (!text.trim()) return { state: "missing", next: JSON.stringify(snippet, null, 2) + "\n" };
  const { key } = clients[client];
  const config = readJson(text, key);
  const start = text.indexOf("{");
  const root = members(text, start);
  const collection = root.get(key);
  if (!collection) return { state: "missing", next: addMember(text, start, root, key, snippet[key]) };
  const servers = members(text, collection.value);
  const entry = snippet[key][name];
  if (!servers.has(name)) return { state: "missing", next: addMember(text, collection.value, servers, name, entry) };
  if (!isDeepStrictEqual(config[key][name], entry)) return { state: "conflict" };
  // Also reject duplicate keys inside a seemingly matching entry.
  members(text, servers.get(name).value);
  return { state: "current", next: remove ? removeMember(text, servers, name) : text };
}
