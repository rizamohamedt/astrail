import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseAgentArgs } from "../../bin/lib/agent-options.mjs";
import { manageAgent } from "../../bin/lib/agent.mjs";
import { saveConfig } from "../../bin/lib/agent-files.mjs";

const args = ["setup", "--client", "claude", "--local", "Test API"];
const server = parseAgentArgs(args);
const run = (root, options = {}) => manageAgent({ ...server, ...options }, root);
const agentUrl = new URL("../../bin/lib/agent.mjs", import.meta.url);
const windows = process.platform === "win32";

async function project(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "astrail-agent-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, server.local);
  await mkdir(dir);
  await writeFile(join(dir, "server.cjs"), 'throw new Error("Do not run this server");');
  await writeFile(join(dir, "astrail.json"), JSON.stringify({
    format: "astrail-mcp-v1", name: "Notes API!", tools: [], endpoints: [],
  }));
  return root;
}

function invoke(cwd, args, env = {}) {
  return spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { runAgent } from ${JSON.stringify(agentUrl.href)}; await runAgent(process.argv.slice(1));`, "--", ...args],
  { cwd, encoding: "utf8", env: { ...process.env, ...env } });
}

test("require a supported explicit agent client", () => {
  assert.throws(() => parseAgentArgs(["setup", "--local", "api"]), /--client/);
  assert.throws(() => parseAgentArgs(["show", "--local", "api", "--client", "constructor"]), /--client/);
});

test("require a nonempty server directory for agent configuration", () => {
  assert.throws(() => parseAgentArgs(["setup", "--client", "vscode"]), /--local/);
  assert.throws(() => parseAgentArgs(["setup", "--client", "vscode", "--local", " "]), /--local/);
});

test("reject ambiguous agent actions and repeated options", () => {
  assert.throws(() => parseAgentArgs([...args, "remove"]), /one agent action/);
  assert.throws(() => parseAgentArgs([...args, "--client=cursor"]), /only once/);
  assert.throws(() => parseAgentArgs([...args, "--force"]), /Unknown option/);
});

test("restrict agent dry runs to commands that edit files", () => {
  for (const operation of ["check", "show"]) {
    assert.throws(() => parseAgentArgs([operation, ...args.slice(1), "--dry-run"]), /setup or remove/);
  }
});

test("validate server aliases before formatting toml table names", () => {
  for (const id of ["", "api.name", "bad\\", "x]\n[a", "-foo"]) {
    assert.throws(() => parseAgentArgs([...args, "--name=" + id]), /--name/);
  }
  assert.equal(parseAgentArgs([...args, "--name=My_API-v2"]).name, "My_API-v2");
});

test("print client setup help without opening a project", () => {
  const result = invoke(tmpdir(), ["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--client CLIENT/);
  assert.match(result.stdout, /--dry-run/);
});

test("show only the calculated server snippet without loading client settings", async t => {
  const root = await project(t);
  await writeFile(join(root, ".mcp.json"), "this is not valid JSON");
  await writeFile(join(root, server.local, "mcp.json"), '{"command":"ignored"}');
  const result = invoke(root, ["show", ...args.slice(1)]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    mcpServers: { "notes-api": { type: "stdio", command: "node", args: [join(root, server.local, "server.cjs")] } },
  });
});

test("preview cursor setup without creating its configuration directory", async t => {
  const root = await project(t);
  const preview = await run(root, { client: "cursor", "dry-run": true });
  assert.equal(preview.status, "would-add");
  assert.equal(preview.file, ".cursor/mcp.json");
  assert.ok(preview.snippet.mcpServers["notes-api"]);
  await assert.rejects(lstat(join(root, ".cursor")), { code: "ENOENT" });
});

test("install a vscode stdio server under the servers key", async t => {
  const root = await project(t);
  const result = await run(root, { client: "vscode", name: "project" });
  assert.equal(result.status, "added");
  assert.deepEqual(JSON.parse(await readFile(join(root, ".vscode/mcp.json"), "utf8")), {
    servers: { project: { type: "stdio", command: "node", args: [join(root, server.local, "server.cjs")] } },
  });
});

test("leave a matching project entry untouched on repeated setup", async t => {
  const root = await project(t);
  await run(root);
  const path = join(root, ".mcp.json");
  const before = await lstat(path);
  assert.equal((await run(root)).status, "current");
  const after = await lstat(path);
  assert.equal(before.ino, after.ino);
  assert.equal(before.mtimeMs, after.mtimeMs);
});

test("return a failing status from agent check until setup succeeds", async t => {
  const root = await project(t);
  const check = ["check", ...args.slice(1), "--json"];
  const before = invoke(root, check);
  assert.equal(before.status, 1);
  assert.equal(JSON.parse(before.stdout).status, "missing");
  assert.equal(invoke(root, [...args, "--json"]).status, 0);
  const after = invoke(root, check);
  assert.equal(after.status, 0, after.stderr);
  assert.equal(JSON.parse(after.stdout).status, "current");
});

test("report changed server settings without revealing existing values", async t => {
  const root = await project(t);
  const path = join(root, ".mcp.json");
  const text = JSON.stringify({ mcpServers: { "notes-api": { command: "custom-entrypoint" } } });
  await writeFile(path, text);
  const check = invoke(root, ["check", ...args.slice(1), "--json"]);
  assert.equal(check.status, 1);
  assert.equal(JSON.parse(check.stdout).status, "conflict");
  assert.doesNotMatch(check.stdout + check.stderr, /custom-entrypoint/);
  await assert.rejects(run(root), /differ/);
  assert.equal(await readFile(path, "utf8"), text);
});

test("protect a modified server from agent removal", async t => {
  const root = await project(t);
  await run(root);
  const path = join(root, ".mcp.json");
  const config = JSON.parse(await readFile(path, "utf8"));
  config.mcpServers["notes-api"].env = { FEATURE: "demo" };
  await writeFile(path, JSON.stringify(config));
  await assert.rejects(run(root, { action: "remove" }), /manually/);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), config);
});

test("preview agent removal and keep the file unchanged", async t => {
  const root = await project(t);
  await run(root);
  const preview = await run(root, { action: "remove", "dry-run": true });
  assert.equal(preview.status, "would-remove");
  assert.equal((await run(root, { action: "check" })).status, "current");
});

test("remove only the requested alias and preserve a second registration", async t => {
  const root = await project(t);
  await run(root);
  await run(root, { name: "secondary" });
  assert.equal((await run(root, { action: "remove" })).status, "removed");
  assert.equal((await run(root, { action: "remove" })).status, "missing");
  assert.equal((await run(root, { action: "check", name: "secondary" })).status, "current");
});

test("refuse configuration writes from the home directory", async t => {
  const root = await project(t);
  const result = invoke(root, args, { HOME: root, USERPROFILE: root });
  assert.match(result.stderr, /project directory/);
  await assert.rejects(lstat(join(root, ".mcp.json")), { code: "ENOENT" });
});

test("reject a generated directory outside the current project", async t => {
  const root = await project(t);
  await assert.rejects(run(root, { local: dirname(root) }), /inside the project/);
});

test("reject missing local server entrypoints before editing any files", async t => {
  const root = await project(t);
  await rm(join(root, server.local, "server.cjs"));
  await assert.rejects(run(root), /server\.cjs/);
  await assert.rejects(lstat(join(root, ".mcp.json")), { code: "ENOENT" });
});

test("require a recognized generated manifest before enabling an agent", async t => {
  const root = await project(t);
  const file = join(root, server.local, "astrail.json");
  await writeFile(file, "{");
  await assert.rejects(run(root), /Invalid JSON/);
  await writeFile(file, '{"name":"Notes","format":"unknown"}');
  await assert.rejects(run(root), /Invalid Astrail manifest/);
});

test("avoid following a linked parent of a local server", { skip: windows }, async t => {
  const root = await project(t);
  await symlink(root, join(root, "alias"));
  await assert.rejects(run(root, { local: join("alias", server.local) }), /without links/);
});

test("leave linked client configuration directories untouched", { skip: windows }, async t => {
  const root = await project(t);
  await symlink(join(root, server.local), join(root, ".cursor"));
  await assert.rejects(run(root, { client: "cursor" }), /without links/);
  await assert.rejects(lstat(join(root, server.local, "mcp.json")), { code: "ENOENT" });
});

test("refuse to replace a symlinked configuration file", { skip: windows }, async t => {
  const root = await project(t);
  await symlink(join(root, server.local, "astrail.json"), join(root, ".mcp.json"));
  await assert.rejects(run(root), /without links/);
});

test("preserve existing unix permissions when replacing a config", { skip: windows }, async t => {
  const root = await project(t);
  const path = join(root, ".mcp.json");
  await writeFile(path, "{}");
  await chmod(path, 0o640);
  await run(root);
  assert.equal((await lstat(path)).mode & 0o777, 0o640);
});

test("cancel stale project edits and remove the unused staging file", async t => {
  const root = await project(t);
  const path = join(root, ".mcp.json");
  await writeFile(path, '{"recent":true}', { mode: 0o600 });
  await assert.rejects(saveConfig(path, { text: "{}", mode: 0o600 }, "stale"), /changed during/);
  assert.equal(await readFile(path, "utf8"), '{"recent":true}');
  await assert.rejects(lstat(path + ".astrail.tmp"), { code: "ENOENT" });
});

test("leave another in progress edit in place", async t => {
  const root = await project(t);
  const pending = join(root, ".mcp.json.astrail.tmp");
  await writeFile(pending, "other change");
  await assert.rejects(run(root), /in progress/);
  assert.equal(await readFile(pending, "utf8"), "other change");
});

test("reuse the same portable project entry across claude code and copilot", async t => {
  const root = await project(t);
  const result = await run(root, { client: "copilot" });
  assert.equal(result.file, ".mcp.json");
  assert.equal((await run(root)).status, "current");
  const parsed = JSON.parse(await readFile(join(root, ".mcp.json"), "utf8"));
  assert.equal(parsed.mcpServers["notes-api"].type, "stdio");
});
