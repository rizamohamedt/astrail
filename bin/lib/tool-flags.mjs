import { isDeepStrictEqual } from "node:util";
import { reservedFlag } from "./arguments.mjs";

export async function listTools(rpc) {
  const tools = [];
  const seen = new Set();
  let cursor;
  for (;;) {
    const { result } = await rpc("tools/list", cursor === undefined ? {} : { cursor });
    if (!Array.isArray(result?.tools)) throw new Error("Expected a tools array from tools/list.");
    for (const tool of result.tools) {
      if (typeof tool?.name !== "string") throw new Error("Expected a named tool from tools/list.");
      tools.push(tool);
    }
    cursor = result.nextCursor;
    if (cursor == null) return tools;
    if (typeof cursor !== "string" || seen.has(cursor)) {
      throw new Error("Invalid or repeated cursor from tools/list.");
    }
    seen.add(cursor);
  }
}

export function findTool(tools, name) {
  const matches = tools.filter(tool => tool.name === name);
  if (!matches.length) throw new Error(`Tool not found: ${name ?? ""}. Run astrail tools list.`);
  if (matches.length > 1) throw new Error(`Multiple tools named ${name}. Check the endpoint's tool list.`);
  return matches[0];
}

// Expose a flag only when it maps unambiguously back to one schema key.
function describe(tool) {
  const schema = tool.inputSchema ?? {};
  const required = new Set(schema.required ?? []);
  const taken = new Set();
  const blocked = new Set();
  const fields = Object.entries(schema.properties ?? {}).map(([key, property]) => {
    const flag = key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replaceAll("_", "-").toLowerCase();
    if (taken.has(flag) || reservedFlag(flag) || !/^[a-z0-9][a-z0-9-]*$/.test(flag)) blocked.add(flag);
    taken.add(flag);
    const types = [property?.type].flat().filter(Boolean);
    const nullable = types.includes("null") || property?.nullable === true;
    const choices = types.filter(type => type !== "null");
    const type = choices.length === 1 ? choices[0] : "json";
    return { key, flag, type, nullable, required: required.has(key), property };
  });
  return { fields, blocked };
}

export function callHelp(tool) {
  const { fields, blocked } = describe(tool);
  const lines = [`Usage: astrail call ${tool.name} [--field VALUE ... | --args JSON | --input-file FILE]`, tool.description ?? ""];
  for (const { key, flag, type, nullable, required, property } of fields) {
    const label = blocked.has(flag) ? `${key} (via --args)` : `--${flag}`;
    const choices = property?.enum ? ` choices: ${JSON.stringify(property.enum)}` : "";
    lines.push(`  ${label} <${type}${nullable ? "|null" : ""}>${required ? " (required)" : ""}${choices} ${property?.description ?? ""}`.trimEnd());
  }
  lines.push("Use true or false for booleans and JSON for arrays and objects.",
    "Use --args with a JSON object for the entire input, including any reserved or ambiguous fields.",
    "Read the whole object with --input-file PATH or pipe JSON with --input-file -.");
  return lines.join("\n") + "\n";
}

function valueOf({ flag, type, nullable, property }, text) {
  let value = text;
  if (nullable && text === "null") {
    value = null;
  } else if (type !== "string") {
    const expected = type === "boolean" ? "true or false" : `a JSON ${type === "json" ? "value" : type}`;
    const invalid = () => new Error(`--${flag} expects ${expected}.`);
    try { value = JSON.parse(text); } catch { throw invalid(); }
    if (type === "integer" && !Number.isSafeInteger(value)) throw invalid();
    if (type === "number" && !Number.isFinite(value)) throw invalid();
    if (type === "boolean" && typeof value !== "boolean") throw invalid();
    if (type === "array" && !Array.isArray(value)) throw invalid();
    if (type === "object" && (!value || typeof value !== "object" || Array.isArray(value))) throw invalid();
  }
  if (Array.isArray(property?.enum) && !property.enum.some(choice => isDeepStrictEqual(choice, value))) {
    throw new Error(`--${flag} expects one of ${JSON.stringify(property.enum)}.`);
  }
  return value;
}

export function toolArguments(tool, flags) {
  const { fields, blocked } = describe(tool);
  const byFlag = new Map(fields.map(field => [field.flag, field]));
  const entries = [];
  for (const [flag, text] of flags) {
    if (blocked.has(flag)) throw new Error(`Reserved or ambiguous --${flag}. Use --args with the original field names.`);
    const field = byFlag.get(flag);
    if (!field) throw new Error(`Unknown flag --${flag}. Run astrail call ${tool.name} --help.`);
    entries.push([field.key, valueOf(field, text)]);
  }
  for (const { key, flag, required } of fields) {
    if (required && blocked.has(flag)) throw new Error(`Required field ${key} needs --args with a JSON object.`);
    if (required && !flags.has(flag)) throw new Error(`Missing --${flag}. Run astrail call ${tool.name} --help.`);
  }
  return Object.fromEntries(entries);
}
