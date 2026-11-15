import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import pkg from "../../package.json" with { type: "json" };
import { projectArgs, writeNewFile } from "./init-files.mjs";

const help = `Create a starter OpenAPI 3 document for a local Notes API.

  astrail init [path] [--json]

The default is openapi.json. Use .yaml or .yml for YAML.
Parent directories are created. Existing files are never replaced.
Edit the server URL and paths before calling your API.
`;

async function starter() {
  const source = pkg.name === "astrail-cli" ? "../../openapi.json" : "../../examples/openapi-to-tools/openapi.json";
  const spec = JSON.parse(await readFile(new URL(source, import.meta.url), "utf8"));
  spec.servers = [{ url: "http://127.0.0.1:3000" }];
  return spec;
}

// Only the bundled template is rendered here. JSON string quoting is also valid YAML.
function yaml(value, indent = "") {
  const list = Array.isArray(value);
  return Object.entries(value).map(([key, entry]) => {
    const label = list ? "-" : `${/^[A-Za-z_][\w-]*$/.test(key) ? key : JSON.stringify(key)}:`;
    const nested = entry && typeof entry === "object" && Object.keys(entry).length;
    const body = nested ? `\n${yaml(entry, indent + "  ")}` : ` ${JSON.stringify(entry)}`;
    return indent + label + body;
  }).join("\n");
}

export async function runInit(args) {
  const { paths, json, help: showHelp } = projectArgs("init", args);
  if (showHelp) return process.stdout.write(help);
  if (paths.length > 1) throw new Error("Provide at most one path. Try astrail init api.yaml.");
  const target = paths[0] ?? "openapi.json";
  const ext = extname(target).toLowerCase();
  if (![".json", ".yaml", ".yml"].includes(ext)) throw new Error("Choose a .json, .yaml or .yml file.");
  const format = ext === ".json" ? "json" : "yaml";
  const file = resolve(target);
  const spec = await starter();
  await writeNewFile(file, (format === "json" ? JSON.stringify(spec, null, 2) : yaml(spec)) + "\n");
  const next = ["generate", "--dry-run", "--", target];
  const display = /^[\w./-]+$/.test(target) ? target : JSON.stringify(target);
  process.stdout.write(json
    ? JSON.stringify({ status: "created", file, format, next }) + "\n"
    : stripVTControlCharacters(`Created ${display}. Edit the server URL and paths.\nPreview with astrail generate --dry-run -- ${display}\n`));
}
