import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { readManifest } from "./doctor-project.mjs";
import { formats } from "./export-formats.mjs";
import { projectArgs, writeNewFile } from "./init-files.mjs";

const help = `Export tool declarations or an operation reference from a generated project.

  astrail export --local DIR --format FORMAT [-o FILE] [--json]

  json        Exposed tools and operation schemas, without server URLs
  markdown    Operation reference with policy and argument tables
  csv         One row per operation
  openai      Chat Completions function tools
  anthropic   Messages tool definitions
  gemini      Tool array with function declarations

Write to stdout by default. --out FILE creates a new file and never overwrites.
--json wraps text output in JSON and reports file writes as JSON.
`;

export async function runExport(args) {
  const opts = projectArgs("export", args, {
    local: { type: "string" }, format: { type: "string" }, out: { type: "string", short: "o" },
  });
  if (opts.help) return process.stdout.write(help);
  if (!opts.local) throw new Error("Specify a generated project with --local DIR.");
  const render = formats.get(opts.format);
  if (!render) throw new Error(`Choose --format from ${[...formats.keys()].join(", ")}.`);
  const result = render(await readManifest(opts.local));
  const content = typeof result === "string" ? result : JSON.stringify(result, null, 2) + "\n";
  if (!opts.out || opts.out === "-") {
    return process.stdout.write(opts.json && typeof result === "string"
      ? JSON.stringify({ format: opts.format, content }) + "\n" : content);
  }
  const file = resolve(opts.out);
  await writeNewFile(file, content);
  process.stdout.write(opts.json
    ? JSON.stringify({ status: "exported", format: opts.format, file }) + "\n"
    : stripVTControlCharacters(`Wrote ${opts.format} to ${opts.out}\n`));
}
