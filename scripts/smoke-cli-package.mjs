import assert from "node:assert/strict";
import { promisify } from "node:util";
import { execFile, execSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const spec = await readJson(new URL("../examples/openapi-to-tools/openapi.json", import.meta.url));
const project = await mkdtemp(join(await realpath(tmpdir()), "astrail-package-"));
const output = join(project, "astrail-mcp");

// Keep npm, npx and the generated server outside the checkout, with an empty
// cache and no inherited credentials, project binaries or approval settings.
const systemPath = process.env.PATH.split(delimiter).filter((path) => !path.endsWith(join("node_modules", ".bin")));
const env = {
  PATH: [dirname(process.execPath), ...systemPath].join(delimiter),
  ...(process.platform === "win32" ? { SYSTEMROOT: process.env.SYSTEMROOT, USERPROFILE: project, APPDATA: project } : {}),
  HOME: project,
  npm_config_cache: join(project, "cache"),
  npm_config_globalconfig: join(project, "global.npmrc"),
  npm_config_offline: "true",
  npm_config_update_notifier: "false",
  npm_config_ignore_scripts: "true",
};
const run = (command) => execSync(command, { cwd: project, env, encoding: "utf8", timeout: 30_000 });

async function installPackage() {
  await writeFile(join(project, "package.json"), '{"name":"smoke-project","private":true}');
  const source = join(project, "release");
  await cp(new URL("../.tmp/cli/", import.meta.url), source, { recursive: true });
  const [tarball] = JSON.parse(run("npm pack ./release --json"));
  assert.equal(tarball.name, "astrail-cli");
  await rename(join(project, tarball.filename), join(project, "cli.tgz"));
  await rm(source, { recursive: true });
  run("npm install --offline --no-audit --no-fund --ignore-scripts --save-dev ./cli.tgz");
  assert.equal(run("npx astrail --version").trim(), tarball.version);
}

async function generate(expectedMode) {
  await writeFile(join(project, "openapi.json"), JSON.stringify(spec));
  run("npx astrail generate openapi.json");
  const manifest = await readJson(join(output, "astrail.json"));
  assert.equal(manifest.mode, expectedMode);
  const { mcpServers } = await readJson(join(output, "mcp.json"));
  const servers = Object.values(mcpServers);
  assert.equal(servers.length, 1);
  assert.equal(servers[0].command, "node");
  assert.deepEqual(servers[0].args, [join(output, "server.cjs")]);
  return servers[0];
}

async function withServer(config, overrides, check) {
  const client = new Client({ name: "astrail-package-smoke", version: "1.0.0" });
  try {
    await client.connect(new StdioClientTransport({ ...config, cwd: project, env: { ...env, ...overrides } }));
    assert.ok(client.getServerCapabilities()?.tools);
    const { tools } = await client.listTools();
    const call = async (name, args, expectedError) => {
      const result = await client.callTool({ name, arguments: args });
      const text = result.content[0].text;
      assert.equal(Boolean(result.isError), Boolean(expectedError), `${name}: ${text}`);
      if (expectedError) assert.match(text, expectedError);
      else return JSON.parse(text);
    };
    await check(Object.fromEntries(tools.map((tool) => [tool.name, tool.inputSchema])), call);
  } finally {
    await client.close();
  }
}

const requests = [];
const api = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  requests.push({ method: req.method, url: req.url, body });
  res.writeHead(req.method === "POST" ? 201 : 200, { "content-type": "application/json" });
  res.end(JSON.stringify({ id: "from-local-api" }));
});

try {
  await installPackage();
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  spec.servers = [{ url: `http://127.0.0.1:${api.address().port}/v1` }];
  spec.paths["/notes/{noteId}/preview"] = {
    get: {
      operationId: "getNote",
      parameters: [
        { name: "noteId", in: "path", required: true, schema: { type: "string" } },
        { name: "sortBy", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { 200: { description: "Note preview" } },
    },
  };
  const args = { note_id: "demo note", sort_by: "createdAt" };
  const expectedGet = { method: "GET", url: "/v1/notes/demo%20note/preview?sortBy=createdAt", body: "" };
  const note = { title: "Local note" };
  const config = await generate("static");
  const local = (...args) => promisify(execFile)(process.execPath, [
    join(project, "node_modules/astrail-cli/bin/astrail.mjs"), ...args, "--local", output,
  ], { cwd: project, env, timeout: 10_000 });
  assert.equal(JSON.parse((await local("status")).stdout).status, "local");
  assert.equal(JSON.parse((await local("tools", "list")).stdout).length, 4);
  assert.match((await local("call", "notes_get_note", "--help")).stdout, /--note-id/);
  await assert.rejects(local("call", "notes_create_note", "--title", "Local note"), (error) =>
    error.code === 1 && JSON.parse(error.stdout).isError === true);
  await assert.rejects(local("tools", "list", "--endpoint", "https://example.test"), /hosted endpoint options/);
  assert.deepEqual(requests, []);
  const result = await local("call", "notes_get_note", "--note-id", "demo note", "--sort-by", "createdAt");
  assert.equal(JSON.parse(result.stdout).content[0].text, '{"id":"from-local-api"}');
  assert.deepEqual(requests, [expectedGet]);
  requests.length = 0;
  await withServer(config, {}, async (schemas, call) => {
    assert.deepEqual(Object.keys(schemas).sort(), ["notes_create_note", "notes_delete_note", "notes_get_note", "notes_list_notes"]);
    assert.deepEqual(schemas.notes_get_note.required.toSorted(), ["note_id", "sort_by"]);
    await call("notes_delete_note", { id: "demo" }, /block/i);
    await call("notes_create_note", note, /approv/i);
    await call("notes_get_note", { note_id: "demo" }, /sort_by/);
    assert.deepEqual(requests, [], "Restricted or invalid operations must not reach the API");
    assert.deepEqual(await call("notes_get_note", args), { id: "from-local-api" });
    assert.deepEqual(requests, [expectedGet]);
  });
  await withServer(config, { ASTRAIL_APPROVED_TOOLS: "notes_create_note" }, async (_, call) => {
    assert.deepEqual(await call("notes_create_note", note), { id: "from-local-api" });
    assert.deepEqual(requests, [expectedGet, { method: "POST", url: "/v1/notes", body: JSON.stringify(note) }]);
  });

  // Expand from four operations to 31, just over the automatic catalog threshold.
  await rm(output, { recursive: true });
  for (let i = 0; i < 27; i++) {
    spec.paths[`/lists/${i}`] = { get: { operationId: `listItems${i}`, responses: { 200: { description: "Items" } } } };
  }
  requests.length = 0;
  await withServer(await generate("dynamic"), {}, async (schemas, call) => {
    assert.deepEqual(Object.keys(schemas).sort(), ["get_api_endpoint_schema", "invoke_api_endpoint", "list_api_endpoints"]);
    const first = await call("list_api_endpoints", {});
    assert.equal(first.next_offset, 20);
    const last = await call("list_api_endpoints", { offset: first.next_offset });
    assert.equal(last.next_offset, null);
    assert.equal(new Set([...first.endpoints, ...last.endpoints].map((item) => item.endpoint_id)).size, 31);
    const { endpoints } = await call("list_api_endpoints", { query: "getNote" });
    assert.equal(endpoints.length, 1);
    const { endpoint_id } = endpoints[0];
    const { input_schema } = await call("get_api_endpoint_schema", { endpoint_id });
    assert.deepEqual(input_schema.required.toSorted(), ["note_id", "sort_by"]);
    await call("invoke_api_endpoint", { endpoint_id: "deleteNote", arguments: { id: "demo" } }, /block/i);
    assert.deepEqual(requests, []);
    assert.deepEqual(await call("invoke_api_endpoint", { endpoint_id, arguments: args }), { id: "from-local-api" });
    assert.deepEqual(requests, [expectedGet]);
  });
  console.log("PASS: Offline npm package, npx generate, MCP discovery, HTTP routing and write policies.");
} finally {
  api.close();
  await rm(project, { recursive: true, force: true });
}
