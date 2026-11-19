import { readFile } from "node:fs/promises";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { loadRuntime } from "./local.mjs";
import { formatInspection, formatLint, inspectManifest, lintManifest } from "./inspect-report.mjs";
import { diffManifests, formatDiff } from "./inspect-diff.mjs";

const usage = {
  inspect: `Review generated tool names, input mappings, policies and compiler warnings.

  astrail inspect openapi.json
  astrail inspect - --json < openapi.yaml`,
  lint: `Check local compatibility and tool documentation before generation.

  astrail lint openapi.yaml
  astrail lint openapi.yaml --strict --json

  --strict       Exit 1 for warnings as well as errors. Errors always exit 1.`,
  diff: `Compare the generated tool contracts for two OpenAPI documents.

  astrail diff before.yaml after.json
  astrail diff baseline.yaml - --fail-on any --json < current.yaml

  --fail-on MODE Exit 1 for breaking changes (default: breaking), any change
                 (any), or never (never). Input errors still exit 2.`,
};

const sharedHelp = `

  --mode MODE    auto, static or dynamic. Auto uses a catalog above 30 operations.
  --json         Print a single JSON report.
  -h, --help     Show these options.

Read OpenAPI 3.x JSON or YAML files offline. Use - once to read from stdin.
`;

export function diagnosticOptions(command, args) {
  const { values, positionals, tokens } = parseArgs({
    args, allowPositionals: true, tokens: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      mode: { type: "string", default: "auto" },
      ...(command === "lint" && { strict: { type: "boolean" } }),
      ...(command === "diff" && { "fail-on": { type: "string", default: "breaking" } }),
    },
  });
  if (values.help) return { help: usage[command] + sharedHelp };
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new Error(`Specify --${token.name} only once.`);
    seen.add(token.name);
  }
  const diff = command === "diff";
  if (positionals.length !== (diff ? 2 : 1) || positionals.some((file) => !file.trim())) {
    throw new Error(diff ? "Provide the old and new OpenAPI files, in that order." : "Provide one OpenAPI file or - for stdin.");
  }
  if (positionals.filter((file) => file === "-").length > 1) throw new Error("Only one document can come from stdin.");
  if (!["auto", "static", "dynamic"].includes(values.mode)) throw new Error("--mode must be auto, static or dynamic.");
  if (diff && !["breaking", "any", "never"].includes(values["fail-on"])) {
    throw new Error("--fail-on must be breaking, any or never.");
  }
  return { ...values, files: positionals };
}

async function readDocument(file) {
  if (file !== "-") return readFile(file, "utf8");
  if (process.stdin.isTTY) throw new Error("Pipe an OpenAPI document to stdin or supply a filename.");
  process.stdin.setEncoding("utf8");
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

async function compileDocument(compile, file, mode) {
  try {
    const text = await readDocument(file);
    return compile(text, mode, { allowEmpty: true });
  } catch (error) {
    const source = file === "-" ? "stdin" : file;
    if (error.code === "ENOENT") throw new Error(`Cannot find ${source}. Check the path or use - for stdin.`);
    if (error.code === "EISDIR") throw new Error(`${source} is a directory. Pass a JSON or YAML file.`);
    throw new Error(`${source} — ${error.message}`, { cause: error });
  }
}

export function shouldFail(command, summary, options) {
  if (command === "lint") return summary.errors > 0 || (options.strict === true && summary.warnings > 0);
  if (command === "diff") {
    if (options["fail-on"] === "never") return false;
    return options["fail-on"] === "any" ? summary.total > 0 : summary.breaking > 0;
  }
  return false;
}

async function run(command, args, analyze, format) {
  const options = diagnosticOptions(command, args);
  if (options.help) return process.stdout.write(options.help);
  const { compile } = await loadRuntime("compiler");
  const documents = [];
  for (const file of options.files) documents.push(await compileDocument(compile, file, options.mode));
  const report = analyze(...documents);
  process.stdout.write((options.json ? JSON.stringify(report, null, 2) : stripVTControlCharacters(format(report))) + "\n");
  if (shouldFail(command, report.summary, options)) process.exitCode = 1;
}

export function runInspect(args) {
  return run("inspect", args, inspectManifest, formatInspection);
}

export function runLint(args) {
  return run("lint", args, lintManifest, formatLint);
}

export function runDiff(args) {
  return run("diff", args, (before, after) => diffManifests(before.manifest, after.manifest), formatDiff);
}
