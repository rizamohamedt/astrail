import { readManifest } from "./doctor-project.mjs";
import { formats } from "./export-formats.mjs";
import { projectArgs } from "./init-files.mjs";

const help = `Export tool declarations or an operation reference from a generated project.

  astrail export --local DIR --format FORMAT [--json]

  json        Exposed tools and operation schemas, without server URLs
  markdown    Operation reference with policy and argument tables
  csv         One row per operation
  openai      Chat Completions function tools
  anthropic   Messages tool definitions
  gemini      Tool array with function declarations

`;

export async function runExport(args) {
  const opts = projectArgs("export", args, {
    local: { type: "string" }, format: { type: "string" },
  });
  if (opts.help) return process.stdout.write(help);
  if (!opts.local) throw new Error("Specify a generated project with --local DIR.");
  const render = formats.get(opts.format);
  if (!render) throw new Error(`Choose --format from ${[...formats.keys()].join(", ")}.`);
  const result = render(await readManifest(opts.local));
  const content = typeof result === "string" ? result : JSON.stringify(result, null, 2) + "\n";
  return process.stdout.write(opts.json && typeof result === "string"
      ? JSON.stringify({ format: opts.format, content }) + "\n" : content);
}
