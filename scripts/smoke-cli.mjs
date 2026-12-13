import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };

let observedTaskToken = null;
const observedNotifications = [];
const calls = [];
const firstPage = {
  tools: [{ name: "hello", description: "Say hello", inputSchema: { type: "object" } }],
  nextCursor: "next",
};
const lastPage = {
  tools: [{
    name: "search", description: "Find matching notes",
    inputSchema: {
      type: "object", required: ["query"],
      properties: { query: { type: "string" }, pageSize: { type: "integer" }, show_all: { type: "boolean" } },
    },
  }],
};
const failure = { isError: true, content: [{ type: "text", text: "Request failed" }] };
const configHome = await mkdtemp(join(tmpdir(), "astrail-cli-smoke-"));

const server = createServer(async (request, response) => {
  observedTaskToken = request.headers["x-astrail-task-authorization"] ?? observedTaskToken;
  if (request.method === "GET" && request.url === "/api/marketplace") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ servers: [{
      id: "preset-github",
      name: "GitHub Connector",
      category: "Code",
      description: "Executable GitHub connector",
      source_url: "https://docs.github.com/en/rest",
      endpoint_map: [{ method: "GET", path: "/search/repositories" }],
      tools_json: [{ name: "github_search_repositories" }],
      diagnostics: { warnings: ["Authentication: Use a fine-grained token restricted to the repositories and read permissions these tools need."] },
    }] }));
    return;
  }
  if (request.method === "POST" && request.url === "/api/marketplace/preset-github/clone") {
    assert.equal(request.headers.authorization, "Bearer ag_cli_smoke_key");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ id: "installed-github", hosted_endpoint: `http://127.0.0.1:${server.address().port}/api/mcp/installed-github` }));
    return;
  }
  let body = "";
  for await (const chunk of request) body += chunk;
  const rpc = JSON.parse(body);
  if (!Object.hasOwn(rpc, "id")) {
    observedNotifications.push(rpc);
    response.writeHead(202);
    response.end();
    return;
  }
  if (rpc.method === "test/http-error") {
    response.writeHead(503); response.end(); return;
  }
  if (rpc.method === "test/rpc-error") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, error: { code: -32602, message: "Invalid params" } }));
    return;
  }
  let result;
  if (rpc.method === "initialize") {
    result = { serverInfo: { name: "CLI smoke", version: "1" }, capabilities: { tools: {} } };
  } else if (rpc.method === "tools/list") {
    result = rpc.params.cursor === "next" ? lastPage : firstPage;
  } else if (rpc.method === "tools/call") {
    calls.push(rpc.params);
    result = rpc.params.name === "fail" ? failure : { content: [{ type: "text", text: `hello ${rpc.params.arguments.name}` }] };
  } else {
    result = rpc.params.execution_id === "fail" ? failure : { resumed: rpc.params.execution_id };
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const endpoint = `http://127.0.0.1:${address.port}/mcp`;

async function run(args, input = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["bin/astrail.mjs", ...args, "--endpoint", endpoint], { cwd: process.cwd(), env: { ...process.env, XDG_CONFIG_HOME: configHome } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(stdout) : reject(Object.assign(new Error(stderr), { code, stdout })));
    if (input !== null) child.stdin.end(input); else child.stdin.end();
  });
}

try {
  assert.equal((await run(["--version"])).trim(), pkg.version);
  assert.match(await run(["--help"]), /astrail generate --help/);
  assert.match(await run(["status"]), /CLI smoke/);
  assert.match(await run(["status", "--task-token", "atask_cli_smoke_token"]), /CLI smoke/);
  assert.equal(observedTaskToken, "atask_cli_smoke_token");
  assert.deepEqual(JSON.parse(await run(["tools", "list"])), [...firstPage.tools, ...lastPage.tools]);
  assert.deepEqual(JSON.parse(await run(["tools", "list", "--json"])), [...firstPage.tools, ...lastPage.tools]);
  assert.deepEqual(JSON.parse(await run(["tools", "search", "--query", "notes"])), lastPage.tools);
  assert.deepEqual(JSON.parse(await run(["tools", "describe", "search"])), lastPage.tools[0]);
  assert.match(await run(["call", "search", "--help"]), /--query <string> \(required\)/);
  await assert.rejects(run(["call", "search", "--page-size", "5"]), /Missing --query/);
  await assert.rejects(run(["call", "search", "--query", "abc", "--args", "{}"]), /either --args/);
  await assert.rejects(run(["call", "search", "--query", "abc", "--sort", "asc"]), /Unknown flag --sort/);
  const template = JSON.parse(await run(["tools", "example", "search"]));
  assert.deepEqual(template, { query: "example" });
  const preview = JSON.parse(await run(["call", "search", "--input-file", "-", "--dry-run"], JSON.stringify(template)));
  assert.deepEqual(preview, { executed: false, kind: "hosted", tool: "search" });
  await assert.rejects(run(["call", "search", "--input", "{}", "--dry-run"]), /required/);
  assert.equal(calls.length, 0, "Help, previews and invalid flags must not call a tool.");
  await run(["call", "search", "--query", "001", "--page-size=5", "--show-all", "false"]);
  assert.deepEqual(calls, [{ name: "search", arguments: { query: "001", pageSize: 5, show_all: false } }]);
  assert.match(await run(["call", "hello", "--args", '{"name":"Astrail"}']), /hello Astrail/);
  assert.match(await run(["resume", "approval-1"]), /approval-1/);
  for (const command of ["call", "resume"]) {
    await assert.rejects(run([command, "fail"]), error => {
      assert.equal(error.code, 1);
      assert.deepEqual(JSON.parse(error.stdout), failure);
      return true;
    });
  }
  assert.match(await run(["connectors", "list"]), /GitHub Connector/);
  assert.match(await run(["connectors", "describe", "preset-github"]), /github_search_repositories/);
  const installed = await run(["connectors", "install", "preset-github", "--api-key", "ag_cli_smoke_key"]);
  assert.match(installed, /"installed": true/);
  assert.match(installed, /installed-github/);
  assert.match(await run(["mcp"], '{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{}}\n'), /"id":7/);
  const bridgeInput = [
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 0, method: "test/rpc-error" },
    { jsonrpc: "2.0", id: "failed-request", method: "test/http-error" },
  ].map(value => JSON.stringify(value)).join("\n") + "\nbroken-json\nnull\n";
  const responses = (await run(["mcp"], bridgeInput)).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(observedNotifications.length, 1);
  assert.equal(Object.hasOwn(observedNotifications[0], "id"), false);
  assert.equal(responses.length, 4, "Notifications must not generate replies.");
  assert.deepEqual(responses[0], { jsonrpc: "2.0", id: 0, error: { code: -32602, message: "Invalid params" } });
  assert.equal(responses[1].id, "failed-request");
  assert.match(responses[1].error.message, /HTTP 503/);
  assert.equal(responses[2].error.code, -32700);
  assert.equal(responses[3].error.code, -32600);
  await assert.rejects(run(["call", "hello", "--args", "null"]), /JSON object/);
  await assert.rejects(run(["call", "hello", "--args", "[]"]), /JSON object/);
  await assert.rejects(run(["workspace", "use"]), /Workspace name/);
  console.log("PASS: Astrail CLI status, tool and connector discovery, call, resume, and stdio bridge.");
} finally {
  server.close();
  await rm(configHome, { recursive: true, force: true });
}
