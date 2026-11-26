import { loadRuntime, serverSource } from "./local.mjs";
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";

const help = `Generate a local MCP server from OpenAPI 3.x. No account or model key needed.

  astrail generate openapi.json
  astrail generate api.yaml --out ./my-server
  astrail generate - --dry-run --json < openapi.json

  -o, --out DIR   Write server.cjs, astrail.json and mcp.json (default: astrail-mcp)
      --mode MODE auto, static or dynamic. Auto uses a catalog above 30 operations.
      --dry-run   Preview tools and policies without writing anything
      --check     Check generated files for changes. Exit 1 for drift.
      --force     Replace generated files in an existing Astrail directory
      --json      Print a single JSON result
  -h, --help      Show these options

Reads are enabled by default. Writes require operator approval. Blocked operations
never run. Add the mcpServers entry in mcp.json to your MCP client to connect.
`;

function options(args) {
  const { values, positionals, tokens } = parseArgs({
    args, allowPositionals: true, tokens: true,
    options: {
      out: { type: "string", short: "o", default: "astrail-mcp" },
      mode: { type: "string", default: "auto" },
      "dry-run": { type: "boolean" }, check: { type: "boolean" },
      force: { type: "boolean" }, json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return { help: true };
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new Error(`Specify --${token.name} only once.`);
    seen.add(token.name);
  }
  if (positionals.length !== 1 || !positionals[0]) throw new Error("Provide one OpenAPI file or - for stdin.");
  if (!values.out.trim()) throw new Error("--out requires a directory.");
  if (!["auto", "static", "dynamic"].includes(values.mode)) throw new Error("--mode must be auto, static or dynamic.");
  if ([values["dry-run"], values.check, values.force].filter(Boolean).length > 1) {
    throw new Error("Choose only one of --dry-run, --check and --force.");
  }
  return { ...values, input: positionals[0], dir: resolve(values.out) };
}

async function readSpec(file) {
  if (file !== "-") {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") throw new Error(`Cannot find ${file}. Check the path or use - for stdin.`);
      if (error.code === "EISDIR") throw new Error(`${file} is a directory. Pass a JSON or YAML file.`);
      throw error;
    }
  }
  if (process.stdin.isTTY) throw new Error("Pipe the OpenAPI document to stdin or specify its path.");
  process.stdin.setEncoding("utf8");
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

const json = (data) => JSON.stringify(data, null, 2) + "\n";

async function statIfPresent(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function updateFiles(opts, files) {
  const { dir, input, check, force } = opts;
  const directory = await statIfPresent(dir);
  if (directory && !directory.isDirectory()) throw new Error(`${dir} must be a directory, not a file or symlink.`);
  const changed = [];
  const existing = new Map();
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    if (input !== "-" && path === resolve(input)) throw new Error("The output would overwrite the input file. Choose another --out directory.");
    const info = await statIfPresent(path);
    if (info && !info.isFile()) throw new Error(`Refusing to replace ${path}. Choose another --out directory.`);
    if (info) existing.set(name, await readFile(path, "utf8"));
    if (existing.get(name) !== content) changed.push(name);
  }
  if (!changed.length) return { status: "current", changed };
  if (check) return { status: "outdated", changed };
  if (changed.some((file) => existing.has(file))) {
    let owned = false;
    try { owned = JSON.parse(existing.get("astrail.json") ?? "{}").format === "astrail-mcp-v1"; }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    if (!owned || !force) {
      const action = owned ? "Use --force to regenerate or choose a new --out directory." : "Choose a different --out directory.";
      throw new Error(`Files in ${dir} would be overwritten. ${action}`);
    }
  }

  // Stage complete files beside the destination. Never remove an output directory
  // or touch files outside the three owned paths.
  await mkdir(dirname(dir), { recursive: true });
  const staging = await mkdtemp(join(dirname(dir), ".astrail-build-"));
  try {
    for (const name of changed) await writeFile(join(staging, name), files[name]);
    if (!directory) {
      await rename(staging, dir);
    } else {
      for (const name of changed) await rename(join(staging, name), join(dir, name));
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return { status: "generated", changed };
}

async function run(opts) {
  const text = await readSpec(opts.input);
  const { compile } = await loadRuntime("compiler");
  const { manifest, warnings } = compile(text, opts.mode);
  const server = join(opts.dir, "server.cjs");
  const key = manifest.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "astrail";
  const config = { mcpServers: { [key]: { command: "node", args: [server] } } };
  const outcome = opts["dry-run"] ? { status: "preview", changed: [] } : await updateFiles(opts, {
    "astrail.json": json(manifest),
    "server.cjs": await serverSource(),
    "mcp.json": json(config),
  });
  return {
    ...outcome, directory: opts.dir, mode: manifest.mode,
    tools: manifest.tools.map((tool) => tool.name),
    endpoints: manifest.endpoints.map(({ name, method, path, policy, requiresAuth }) => ({ name, method, path, policy, requiresAuth })),
    warnings, config,
  };
}

function format(result) {
  const { status, directory, mode, tools, endpoints, warnings } = result;
  const display = relative(process.cwd(), directory) || ".";
  const heading = { preview: "Preview", current: "Up to date", generated: "Generated", outdated: "Out of date" }[status];
  const lines = [
    `${heading} · ${display} · ${mode} mode`,
    `${endpoints.length} operation${endpoints.length === 1 ? "" : "s"} → ${tools.length} MCP tool${tools.length === 1 ? "" : "s"}`,
    "",
  ];
  if (mode === "dynamic") lines.push(tools.join("  "), "");
  const visible = endpoints.slice(0, 12);
  const width = Math.max(...visible.map(({ name }) => name.length));
  for (const entry of visible) {
    lines.push(`  ${entry.name.padEnd(width)}  ${entry.policy.padEnd(8)}  ${entry.method.padEnd(6)} ${entry.path}${entry.requiresAuth ? " (auth required)" : ""}`);
  }
  if (visible.length < endpoints.length) lines.push(`  … ${endpoints.length - visible.length} more. Use --json to see all operations.`);
  for (const message of warnings) lines.push("", message);
  if (status === "outdated") lines.push("", `Changed or missing: ${result.changed.join(", ")}`);
  if (status === "preview") lines.push("", "No files written.");
  if (status === "generated" || status === "current") {
    lines.push("", `Inspect tools with npx astrail-cli tools list --local ${JSON.stringify(display)}`,
      `Add the mcpServers entry from ${join(display, "mcp.json")} to your MCP client.`,
      `Review the endpoint policies in ${join(display, "astrail.json")} before connecting.`);
  }
  return stripVTControlCharacters(lines.join("\n")) + "\n";
}

export async function generate(args) {
  try {
    const opts = options(args);
    if (opts.help) return process.stdout.write(help);
    const result = await run(opts);
    process.stdout.write(opts.json ? json(result) : format(result));
    if (result.status === "outdated") process.exitCode = 1;
  } catch (error) {
    const message = stripVTControlCharacters(error.message);
    process.stderr.write(args.includes("--json") ? json({ error: message }) : `astrail generate: ${message}\nRun astrail generate --help for usage.\n`);
    process.exitCode = 2;
  }
}
