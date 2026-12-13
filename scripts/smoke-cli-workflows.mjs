import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../.tmp/cli/bin/astrail.mjs", import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), "astrail-workflows-"));
const read = file => JSON.parse(readFileSync(join(cwd, file), "utf8"));
const write = (file, value) => writeFileSync(join(cwd, file), JSON.stringify(value));

function run(args, status = 0, input = "") {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd, env: { HOME: join(cwd, "home"), USERPROFILE: join(cwd, "home"), PATH: process.env.PATH },
    encoding: "utf8", input, timeout: 15000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${args.join(" ")}\n${result.stderr || result.stdout}`);
  assert.equal(status === 2 ? result.stdout : result.stderr, "");
  return status === 2 ? result.stderr : result.stdout;
}

const json = (...args) => JSON.parse(run(...args));
const local = ["--local", "astrail-mcp"];
const create = ["call", "notes_create_note", ...local];
try {
  run(["init"]);
  run(["init", "notes.yaml"]);
  assert.match(json(["init", "--json"], 2).error, /already exists/);
  const spec = read("openapi.json");
  assert.equal(json(["diff", "openapi.json", "notes.yaml", "--json"]).summary.total, 0);
  assert.equal(json(["inspect", "-", "--json"], 0, JSON.stringify(spec)).endpoints.length, 3);
  assert.equal(json(["lint", "notes.yaml", "--strict", "--json"]).summary.errors, 0);
  write("empty.json", { ...spec, paths: {} });
  assert.equal(json(["lint", "empty.json", "--json"], 1).findings[0].code, "empty_api");
  assert.equal(json(["diff", "notes.yaml", "empty.json", "--json"], 1).summary.breaking, 3);
  assert.match(json(["generate", "empty.json", "--json"], 2).error, /path/);
  run(["generate", "notes.yaml"]);
  assert.equal(json(["doctor", ...local, "--json"]).ok, true);

  const args = json(["tools", "example", "notes_create_note", ...local]);
  assert.deepEqual(args, { title: "example" });
  write("input.json", args);
  const preview = json([...create, "--dry-run", "--input-file", "input.json"]);
  assert.equal(preview.executed, false);
  assert.equal(preview.policy, "approval");
  assert.deepEqual(json([...create, "--input-file", "-", "--dry-run"], 0, JSON.stringify(args)), preview);
  assert.deepEqual(json([...create, "--input", JSON.stringify(args), "--dry-run"]), preview);
  assert.deepEqual(json([...create, "--title", args.title, "--dry-run"]), preview);
  assert.equal(json(["call", "notes_delete_note", ...local, "--id=1", "--dry-run"]).policy, "block");

  const suite = JSON.parse(readFileSync(new URL("../.tmp/cli/contracts.json", import.meta.url), "utf8"));
  write("node-suite.json", suite);
  const report = json(["test", "node-suite.json", "--json"]);
  assert.equal(report.passed, suite.cases.length);
  assert.equal(report.failed, 0);
  assert.match(run(["test", "-", "--junit", "--filter", "create"], 0, JSON.stringify(suite)), /<testsuite /);
  suite.cases[0].expect.policy = "block";
  const failed = json(["test", "-", "--fail-fast", "--json"], 1, JSON.stringify(suite));
  assert.equal(failed.failed, 1);
  assert.equal(failed.skipped, suite.cases.length - 1);

  for (const format of ["openai", "anthropic", "gemini", "json"]) {
    const result = json(["export", ...local, "--format", format]);
    const tools = format === "gemini" ? result[0].functionDeclarations : format === "json" ? result.tools : result;
    assert.equal(tools.length, 3);
    assert.doesNotMatch(JSON.stringify(tools), /x-astrail-in/);
  }
  assert.match(run(["export", ...local, "--format", "markdown"]), /notes_create_note/);
  for (const client of ["claude", "copilot", "codex", "vscode", "cursor"]) {
    const opts = ["--client", client, ...local, "--json"];
    assert.equal(json(["agent", "setup", ...opts, "--dry-run"]).status, "would-add");
    assert.equal(json(["agent", "setup", ...opts]).status, "added");
    assert.equal(json(["agent", "check", ...opts]).status, "current");
    assert.equal(json(["agent", "remove", ...opts]).status, "removed");
    assert.equal(json(["agent", "check", ...opts], 1).status, "missing");
  }
  run(["generate", "notes.yaml", "--mode", "dynamic", "--force"]);
  const dynamic = ["call", "invoke_api_endpoint", ...local, "--dry-run"];
  const input = { endpoint_id: "notes_create_note", arguments: args };
  const routed = json([...dynamic, "--args", JSON.stringify(input)]);
  assert.equal(routed.method, "POST");
  assert.equal(routed.policy, "approval");
  assert.equal(json(["doctor", ...local, "--json"]).ok, true);
  assert.equal(json(["export", ...local, "--format", "anthropic"])[0].name, "list_api_endpoints");
  console.log("PASS: Starter specs, diagnostics, call previews, contract tests, exports and client setup.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
