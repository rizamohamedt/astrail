import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../bin/astrail.mjs", import.meta.url));

function scratch(t) {
  const cwd = mkdtempSync(join(realpathSync(tmpdir()), "astrail-project-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const read = (path) => readFileSync(join(cwd, path), "utf8");
  const write = (path, value) => writeFileSync(join(cwd, path), typeof value === "string" ? value : JSON.stringify(value));
  function run(args, status = 0, env = {}) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd, encoding: "utf8", timeout: 10_000, env: { HOME: cwd, USERPROFILE: cwd, ...env },
    });
    if (result.error) throw result.error;
    const { stdout, stderr } = result;
    assert.equal(result.status, status, `${args.join(" ")}\n${stderr || stdout}`);
    assert.equal(status === 2 ? stdout : stderr, "");
    return status === 2 ? stderr : stdout;
  }
  const json = (args, status, env) => JSON.parse(run([...args, "--json"], status, env));
  return { cwd, read, write, run, json };
}

test("init writes a local Notes document and reports the next command", (t) => {
  const { read, json, cwd } = scratch(t);
  const result = json(["init"]);
  assert.deepEqual(result, {
    status: "created", file: join(cwd, "openapi.json"), format: "json",
    next: ["generate", "--dry-run", "--", "openapi.json"],
  });
  const spec = JSON.parse(read("openapi.json"));
  assert.match(spec.openapi, /^3\./);
  assert.equal(spec.servers[0].url, "http://127.0.0.1:3000");
  assert.equal(spec.paths["/notes"].post.operationId, "createNote");
  assert.equal(spec.paths["/notes/{id}"].delete.parameters[0].required, true);
});

test("init creates nested directories and quotes paths containing spaces", (t) => {
  const { read, run } = scratch(t);
  const target = "my project/specs/local.json";
  assert.match(run(["init", target]), /-- "my project\/specs\/local.json"/);
  assert.equal(JSON.parse(read(target)).info.title, "Notes API");
});

test("init renders both yaml extensions with quoted status codes and nested lists", (t) => {
  const { read, json } = scratch(t);
  assert.equal(json(["init", "api.yaml"]).format, "yaml");
  assert.equal(json(["init", "notes.yml"]).format, "yaml");
  const yaml = read("api.yaml");
  assert.equal(yaml, read("notes.yml"));
  assert.match(yaml, /^openapi: "3\./);
  assert.match(yaml, /servers:\n  -\n    url: "http:\/\/127.0.0.1:3000"/);
  assert.match(yaml, /"201":\n\s+description: "Note created"/);
});

test("init leaves the existing starter path untouched", (t) => {
  const { read, write, json } = scratch(t);
  write("openapi.json", "existing draft");
  assert.match(json(["init"], 2).error, /already exists/);
  assert.equal(read("openapi.json"), "existing draft");
});

test("init rejects unsupported extensions before creating parent directories", (t) => {
  const { cwd, json } = scratch(t);
  assert.match(json(["init", "empty/api.toml"], 2).error, /yaml/);
  assert.deepEqual(readdirSync(cwd), []);
});

test("init rejects extra positional paths without choosing one", (t) => {
  const { cwd, json } = scratch(t);
  assert.match(json(["init", "one.json", "two.json"], 2).error, /one path/);
  assert.deepEqual(readdirSync(cwd), []);
});

test("init preserves a regular file where a parent directory is expected", (t) => {
  const { read, write, json } = scratch(t);
  write("specs", "existing file");
  assert.ok(json(["init", "specs/spec.json"], 2).error);
  assert.equal(read("specs"), "existing file");
});

test("init help describes the default path and does not initialize a project", (t) => {
  const { cwd, run } = scratch(t);
  assert.match(run(["help", "init"]), /openapi\.json/);
  assert.deepEqual(readdirSync(cwd), []);
});

function project(t, dir = "astrail-mcp") {
  const files = scratch(t);
  const { cwd, write, json } = files;
  mkdirSync(join(cwd, dir));
  const server = join(cwd, dir, "server.cjs");
  const config = { mcpServers: { notes: { command: "node", args: [server] } } };
  const inputSchema = {
    type: "object",
    properties: { note_id: { type: "string", "x-astrail-in": "path", "x-astrail-name": "noteId" } },
    required: ["note_id"],
  };
  const tool = { name: "notes_get", description: "Get a note", inputSchema };
  const manifest = {
    format: "astrail-mcp-v1", name: "Notes API", version: "1.0.0", mode: "static", tools: [tool],
    endpoints: [{ ...tool, method: "GET", path: "/notes/{noteId}", policy: "allow", requiresAuth: false, baseUrl: "https://notes.invalid" }],
  };
  const update = () => {
    write(join(dir, "astrail.json"), manifest);
    write(join(dir, "mcp.json"), config);
  };
  update();
  write(join(dir, "server.cjs"), 'require("node:fs").writeFileSync("was-started", "yes");');
  const doctor = (status = 0, env, flags = []) => json(["doctor", "--local", dir, ...flags], status, env);
  const emit = (format, ...flags) => ["export", "--local", dir, "--format", format, ...flags];
  return { ...files, dir, config, tool, manifest, endpoint: manifest.endpoints[0], update, doctor, emit };
}

function check(report, id) {
  const entry = report.checks.find((item) => item.id === id);
  assert.ok(entry, `Missing ${id} diagnostic`);
  return entry.status;
}

test("doctor checks Node and skips an absent implicit project even in strict mode", (t) => {
  const { cwd, json } = scratch(t);
  const report = json(["doctor", "--strict"]);
  assert.equal(report.ok, true);
  assert.equal(check(report, "node"), "pass");
  assert.equal(check(report, "project"), "skip");
  assert.deepEqual(readdirSync(cwd), []);
});

test("doctor fails when the selected directory does not exist", (t) => {
  const { json } = scratch(t);
  const report = json(["doctor", "--local", "absent"], 1);
  assert.equal(report.ok, false);
  assert.equal(check(report, "project"), "fail");
});

test("doctor discovers the default project and never starts its server", (t) => {
  const { cwd, run } = project(t);
  const report = run(["doctor"]);
  assert.match(report, /PASS\s+manifest\s+static/);
  assert.match(report, /PASS\s+client/);
  assert.deepEqual(readdirSync(cwd), ["astrail-mcp"]);
});

test("doctor checks an explicit project independently of hosted settings", (t) => {
  const { doctor } = project(t, "other project");
  const report = doctor(0, { ASTRAIL_MCP_ENDPOINT: "invalid", ASTRAIL_API_KEY: "private-value" }, ["--strict"]);
  assert.ok(report.checks.every((item) => item.status === "pass"));
  assert.doesNotMatch(JSON.stringify(report), /private-value|hosted|notes\.invalid/);
});

test("doctor checks hosted URL syntax without printing query values", (t) => {
  const { json } = scratch(t);
  const report = json(["doctor"], 0, { ASTRAIL_MCP_ENDPOINT: "https://hidden.invalid/mcp?label=private-value" });
  assert.equal(check(report, "hosted"), "pass");
  assert.doesNotMatch(JSON.stringify(report), /hidden|private-value/);
});

test("doctor reports invalid hosted configuration without printing its value", (t) => {
  const { json } = scratch(t);
  const report = json(["doctor"], 1, { ASTRAIL_MCP_ENDPOINT: "private-value" });
  assert.equal(check(report, "hosted"), "fail");
  assert.doesNotMatch(JSON.stringify(report), /private-value/);
});

test("doctor omits malformed manifest excerpts and continues checking the launcher", (t) => {
  const { doctor, write, dir } = project(t);
  write(join(dir, "astrail.json"), "private-value---invalid");
  const report = doctor(1);
  assert.equal(check(report, "manifest"), "fail");
  assert.equal(check(report, "client"), "pass");
  assert.doesNotMatch(JSON.stringify(report), /private-value/);
});

test("doctor rejects an unsupported manifest revision", (t) => {
  const { manifest, update, doctor } = project(t);
  manifest.format = "unknown";
  update();
  assert.equal(check(doctor(1), "manifest"), "fail");
});

test("doctor rejects duplicate tool names even when route counts match", (t) => {
  const { manifest, endpoint, tool, update, doctor } = project(t);
  manifest.tools.push(tool);
  manifest.endpoints.push({ ...endpoint, name: "another_route" });
  update();
  assert.equal(check(doctor(1), "manifest"), "fail");
});

test("doctor catches required inputs missing from the property map", (t) => {
  const { tool, update, doctor } = project(t);
  tool.inputSchema.required.push("missing");
  update();
  assert.equal(check(doctor(1), "manifest"), "fail");
});

test("doctor catches a stale static tool schema even with a matching name", (t) => {
  const { endpoint, update, doctor } = project(t);
  endpoint.inputSchema = { type: "object", properties: {} };
  update();
  assert.equal(check(doctor(1), "manifest"), "fail");
});

test("doctor flags incomplete dynamic catalogs", (t) => {
  const { manifest, update, doctor } = project(t);
  manifest.mode = "dynamic";
  update();
  assert.equal(check(doctor(1), "manifest"), "fail");
});

test("doctor refuses an unknown endpoint policy", (t) => {
  const { endpoint, update, doctor } = project(t);
  endpoint.policy = "unrecognized";
  update();
  assert.equal(check(doctor(1), "manifest"), "fail");
});

test("doctor detects empty server files even when the client points to one", (t) => {
  const { write, dir, doctor } = project(t);
  write(join(dir, "server.cjs"), "");
  assert.equal(check(doctor(1), "server"), "fail");
});

test("doctor catches an absolute launcher path left over from a move", (t) => {
  const { config, cwd, update, doctor } = project(t);
  config.mcpServers.notes.args[0] = join(cwd, "old", "server.cjs");
  update();
  assert.equal(check(doctor(1), "client"), "fail");
});

test("doctor requires an absolute server argument for clients with another working directory", (t) => {
  const { config, update, doctor } = project(t);
  config.mcpServers.notes.args = ["astrail-mcp/server.cjs"];
  update();
  assert.equal(check(doctor(1), "client"), "fail");
});

test("doctor never prints invalid client configuration contents", (t) => {
  const { write, dir, doctor } = project(t);
  write(join(dir, "mcp.json"), '{"env": private-value}');
  const report = doctor(1);
  assert.equal(check(report, "client"), "fail");
  assert.doesNotMatch(JSON.stringify(report), /private-value/);
});

test("doctor treats missing server URLs as warnings unless strict mode is enabled", (t) => {
  const { endpoint, update, doctor } = project(t);
  endpoint.baseUrl = null;
  update();
  assert.equal(check(doctor(), "base"), "warn");
  const report = doctor(1, {}, ["--strict"]);
  assert.equal(report.strict, true);
  assert.equal(report.ok, false);
});

test("doctor recognizes a valid override for an unresolved server URL", (t) => {
  const { endpoint, update, doctor } = project(t);
  endpoint.baseUrl = null;
  update();
  const report = doctor(0, { ASTRAIL_API_BASE_URL: "http://127.0.0.1:3000/api" }, ["--strict"]);
  assert.equal(check(report, "base"), "pass");
  assert.doesNotMatch(JSON.stringify(report), /127\.0\.0\.1/);
});

test("doctor detects unusable base overrides and keeps the URL out of its output", (t) => {
  const { doctor } = project(t);
  const report = doctor(1, { ASTRAIL_API_BASE_URL: "https://private-value.invalid?query=hidden" });
  assert.equal(check(report, "base"), "fail");
  assert.doesNotMatch(JSON.stringify(report), /private-value|hidden/);
});

test("doctor warns about operations that need a hosted deployment", (t) => {
  const { endpoint, update, doctor } = project(t);
  endpoint.requiresAuth = true;
  update();
  assert.equal(check(doctor(), "auth"), "warn");
});

test("doctor surfaces unsupported parameter locations even in a valid schema", (t) => {
  const { tool, update, doctor } = project(t);
  tool.inputSchema.properties.language = { type: "string", "x-astrail-in": "header" };
  update();
  assert.equal(check(doctor(), "parameters"), "warn");
});

test("doctor counts unique preapprovals for eligible endpoints", (t) => {
  const { endpoint, update, doctor } = project(t);
  endpoint.policy = "approval";
  update();
  const report = doctor(0, { ASTRAIL_APPROVED_TOOLS: " notes_get,notes_get " });
  assert.equal(check(report, "approvals"), "pass");
  assert.match(JSON.stringify(report), /1 of 1/);
});

test("doctor identifies blocked and unknown approvals without disclosing names", (t) => {
  const { endpoint, update, doctor } = project(t);
  endpoint.policy = "block";
  update();
  const report = doctor(0, { ASTRAIL_APPROVED_TOOLS: "notes_get,private-value" });
  assert.equal(check(report, "approvals"), "warn");
  assert.doesNotMatch(JSON.stringify(report), /notes_get|private-value/);
});

test("doctor handles invalid arguments without echoing flag values", (t) => {
  const { json } = scratch(t);
  const result = json(["doctor", "--unknown=private-value"], 2);
  assert.match(result.error, /--help/);
  assert.doesNotMatch(result.error, /private-value/);
});

test("export needs an explicit project and a known format before creating files", (t) => {
  const { cwd, json, emit } = project(t);
  assert.match(json(["export", "--format", "json"], 2).error, /--local/);
  assert.match(json(emit("pdf", "--out", "reference.pdf"), 2).error, /--format/);
  assert.deepEqual(readdirSync(cwd), ["astrail-mcp"]);
});

test("export rejects conflicting output paths including their short alias", (t) => {
  const { json, emit } = project(t);
  assert.match(json(emit("csv", "--out", "one.csv", "-o", "two.csv"), 2).error, /only once/);
});

test("export produces a portable JSON catalog from the manifest alone", (t) => {
  const { cwd, dir, json, emit } = project(t);
  rmSync(join(cwd, dir, "mcp.json"));
  rmSync(join(cwd, dir, "server.cjs"));
  const data = json(emit("json"));
  assert.equal(data.name, "Notes API");
  assert.equal(data.tools[0].name, data.endpoints[0].name);
  assert.deepEqual(data.endpoints[0].inputSchema.required, ["note_id"]);
  assert.equal(data.endpoints[0].policy, "allow");
  assert.doesNotMatch(JSON.stringify(data), /notes\.invalid|x-astrail-|server\.cjs/);
});

test("export removes internal mappings while preserving nested field names and literal values", (t) => {
  const { tool, update, json, emit } = project(t);
  const literal = { "x-astrail-name": "value" };
  tool.inputSchema.properties.items = {
    type: "array",
    items: { type: "object", properties: { "x-astrail-name": { type: "string", "x-astrail-in": "body" } }, default: literal },
  };
  update();
  const { items } = json(emit("json")).tools[0].inputSchema.properties.items;
  assert.deepEqual(items.properties, { "x-astrail-name": { type: "string" } });
  assert.deepEqual(items.default, literal);
});

test("export maps MCP definitions to Chat Completions function tools", (t) => {
  const { json, emit } = project(t);
  assert.deepEqual(json(emit("openai")), [{
    type: "function",
    function: {
      name: "notes_get", description: "Get a note",
      parameters: { type: "object", properties: { note_id: { type: "string" } }, required: ["note_id"] },
    },
  }]);
});

test("export produces Anthropic tool input schemas with their original constraints", (t) => {
  const { tool, update, json, emit } = project(t);
  tool.inputSchema.properties.state = { type: "string", enum: ["draft", "done"] };
  update();
  const [definition] = json(emit("anthropic"));
  assert.deepEqual(Object.keys(definition).sort(), ["description", "input_schema", "name"]);
  assert.deepEqual(definition.input_schema.properties.state.enum, ["draft", "done"]);
});

test("export nests Gemini JSON schemas inside function declarations", (t) => {
  const { json, emit } = project(t);
  const [{ functionDeclarations }] = json(emit("gemini"));
  assert.equal(functionDeclarations[0].name, "notes_get");
  assert.deepEqual(functionDeclarations[0].parametersJsonSchema.required, ["note_id"]);
});

test("export keeps provider tools distinct from the dynamic endpoint inventory", (t) => {
  const { manifest, update, json, emit } = project(t);
  const names = ["list_api_endpoints", "get_api_endpoint_schema", "invoke_api_endpoint"];
  manifest.mode = "dynamic";
  manifest.tools = names.map((name) => ({ name, inputSchema: { type: "object", properties: {} } }));
  update();
  assert.deepEqual(json(emit("openai")).map((tool) => tool.function.name), names);
  const markdown = json(emit("markdown")).content;
  assert.match(markdown, /### invoke_api_endpoint/);
  assert.match(markdown, /### notes_get/);
});

test("export escapes Markdown tables and shows required fields and auth", (t) => {
  const { endpoint, update, run, emit } = project(t);
  endpoint.requiresAuth = true;
  endpoint.inputSchema.properties.note_id.description = "Key | <id>\nnew line";
  update();
  const markdown = run(emit("markdown"));
  assert.match(markdown, /^# Notes API/);
  assert.match(markdown, /Hosted credentials required/);
  assert.ok(markdown.includes("| note_id | string | Yes | Key \\| &lt;id&gt; new line |"));
});

test("export quotes commas and double quotes in CSV and uses CRLF records", (t) => {
  const { endpoint, update, run, emit } = project(t);
  endpoint.description = 'Fetch "a,b"';
  update();
  const csv = run(emit("csv"));
  assert.match(csv, /^name,method,path,policy,requires_auth,required_arguments,description\r\n/);
  assert.ok(csv.endsWith(',"note_id","Fetch ""a,b"""\r\n'));
});

test("export preserves formula-like CSV descriptions as literal text", (t) => {
  const { endpoint, update, run, emit } = project(t);
  endpoint.description = " =1+1";
  update();
  assert.ok(run(emit("csv")).includes("\"' =1+1\""));
});

test("export wraps textual stdout with metadata only when requested", (t) => {
  const { json, run, emit } = project(t);
  const args = emit("markdown", "--out", "-");
  assert.deepEqual(json(args), { format: "markdown", content: run(args) });
});

test("export creates parent directories and keeps the JSON receipt out of the file", (t) => {
  const { json, run, emit, cwd, read } = project(t);
  const path = "reference/api.md";
  assert.deepEqual(json(emit("markdown", "-o", path)), {
    status: "exported", format: "markdown", file: join(cwd, path),
  });
  assert.equal(read(path), run(emit("markdown")));
});

test("export refuses to replace existing generated files", (t) => {
  const { dir, json, emit, read } = project(t);
  const path = join(dir, "astrail.json");
  const before = read(path);
  assert.match(json(emit("openai", "--out", path), 2).error, /already exists/);
  assert.equal(read(path), before);
});

test("export validates the manifest before creating an output directory", (t) => {
  const { manifest, update, cwd, json, emit } = project(t);
  manifest.endpoints = [];
  update();
  assert.match(json(emit("json", "--out", "bad/api.json"), 2).error, /endpoints/);
  assert.deepEqual(readdirSync(cwd), ["astrail-mcp"]);
});
