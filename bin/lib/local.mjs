import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

// Release artifacts have no external dependencies. A checkout compiles from source
// on demand, so edits are visible without rebuilding the CLI or the dashboard.
const packed = existsSync(new URL("../runtime/compiler.cjs", import.meta.url));
export async function loadRuntime(name) {
  if (packed) return createRequire(import.meta.url)(`../runtime/${name}.cjs`);
  const { require: load } = await import("tsx/cjs/api");
  return load(name === "compiler" ? "../runtime/compiler.ts" : "../runtime/operations.mjs", import.meta.url);
}

export async function serverSource() {
  if (packed) return readFile(new URL("../runtime/server.cjs", import.meta.url), "utf8");
  const { bundle } = await import("../../scripts/cli-bundle.mjs");
  return bundle("server.mjs");
}

// Load data only. Never run code from the directory supplied to --local.
export async function readManifest(dir) {
  const path = join(dir, "astrail.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read ${path}. Run astrail generate first. ${error.message}`);
  }
  if (manifest?.format !== "astrail-mcp-v1" || !Array.isArray(manifest.tools) || !Array.isArray(manifest.endpoints)) {
    throw new Error(`Invalid Astrail manifest in ${path}. Run astrail generate to rebuild it.`);
  }
  return manifest;
}

export async function createLocalRpc(dir) {
  const manifest = await readManifest(dir);
  return async (method, params) => {
    const { name, version, tools } = manifest;
    if (method === "initialize") return { result: { serverInfo: { name, version }, capabilities: { tools: {} } } };
    if (method === "tools/list") return { result: { tools } };
    if (method !== "tools/call") throw new Error(`Unsupported local method: ${method}.`);
    const { callTool } = await loadRuntime("operations");
    return { result: await callTool(manifest, params, new AbortController().signal) };
  };
}
