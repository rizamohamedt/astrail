import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

export async function readProjectJson(dir, filename) {
  const path = join(dir, filename);
  let text;
  try {
    if (!(await lstat(path)).isFile()) throw new Error();
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`Cannot read ${filename}. Check the generated directory or run astrail generate.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    // SyntaxError can include a fragment of the source document.
    throw new Error(`Invalid JSON in ${filename}. Restore the file or run astrail generate again.`);
  }
}

function record(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function validSchema(schema) {
  if (!record(schema) || schema.type !== "object") return false;
  if (schema.properties !== undefined && !record(schema.properties)) return false;
  if (schema.required === undefined) return true;
  return Array.isArray(schema.required) && schema.required.every((key) =>
    typeof key === "string" && Object.hasOwn(schema.properties ?? {}, key)
  );
}

function validEntries(entries) {
  if (!Array.isArray(entries) || !entries.length) return false;
  const names = new Set();
  for (const entry of entries) {
    if (typeof entry?.name !== "string" || !/^[a-zA-Z0-9_.-]+$/.test(entry.name)) return false;
    if (entry.description !== undefined && typeof entry.description !== "string") return false;
    if (!validSchema(entry.inputSchema) || names.has(entry.name)) return false;
    names.add(entry.name);
  }
  return true;
}

function validRoute(endpoint) {
  return ["GET", "POST", "PATCH", "PUT", "DELETE"].includes(endpoint.method)
    && typeof endpoint.path === "string" && endpoint.path.startsWith("/")
    && ["allow", "approval", "block"].includes(endpoint.policy)
    && typeof endpoint.requiresAuth === "boolean";
}

function matchingTools({ mode, tools, endpoints }) {
  if (mode === "dynamic") {
    const names = new Set(tools.map((tool) => tool.name));
    return names.size === 3 && ["list_api_endpoints", "get_api_endpoint_schema", "invoke_api_endpoint"]
      .every((name) => names.has(name));
  }
  if (mode !== "static" || tools.length !== endpoints.length) return false;
  const schemas = new Map(endpoints.map(({ name, inputSchema }) => [name, inputSchema]));
  return tools.every(({ name, inputSchema }) => {
    const schema = schemas.get(name);
    return schema && isDeepStrictEqual(schema.properties, inputSchema.properties)
      && isDeepStrictEqual(schema.required, inputSchema.required);
  });
}

export async function readManifest(dir) {
  const data = await readProjectJson(dir, "astrail.json");
  if (data?.format !== "astrail-mcp-v1" || typeof data.name !== "string" || !data.name.trim()
    || typeof data.version !== "string" || !data.version.trim()) {
    throw new Error("Unrecognized astrail.json. Run astrail generate to create a local project.");
  }
  if (!validEntries(data.tools) || !validEntries(data.endpoints) || !data.endpoints.every(validRoute)) {
    throw new Error("Invalid tools or endpoints in astrail.json. Check names, input schemas and policies.");
  }
  if (!matchingTools(data)) {
    throw new Error("The tools do not match the endpoint map in astrail.json. Regenerate the project.");
  }
  return data;
}
