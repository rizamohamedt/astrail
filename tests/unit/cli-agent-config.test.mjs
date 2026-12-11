import assert from "node:assert/strict";
import test from "node:test";
import { planConfig, serverSnippet } from "../../bin/lib/agent-config.mjs";

const snippet = serverSnippet("claude", "notes", "/example/server.cjs");
const entry = snippet.mcpServers.notes;
const change = (text, remove = false) => planConfig(text, "claude", "notes", snippet, remove);

test("merge into an existing server map without reformatting unrelated records", () => {
  const other = String.raw`"custom" : {"args" : [1, { "weird" : "}[],\\\"{" }], "limit" : 9007199254740993}`;
  const before = `{"mcpServers" : {${other}}, "n":1e+007}`;
  const { next } = change(before);
  assert.ok(next.includes(other));
  assert.ok(next.endsWith('"n":1e+007}'));
  assert.deepEqual(JSON.parse(next).mcpServers.notes, entry);
});

test("add the server collection alongside preexisting project settings", () => {
  const { next } = change('{"inputs": [{"name":"prompt","values":[1,2]}]}');
  assert.deepEqual(JSON.parse(next), { inputs: [{ name: "prompt", values: [1, 2] }], ...snippet });
});

test("retain crlf endings and tabs for multiline configuration", () => {
  const { next } = change('{\r\n\t"mcpServers": {}\r\n}\r\n');
  assert.match(next, /\r\n\t\t"notes"/);
  assert.doesNotMatch(next, /(?<!\r)\n/);
  assert.deepEqual(JSON.parse(next), snippet);
});

test("reject json comments without including private content in errors", () => {
  assert.throws(() => change('{// private\n"entry":42}'), error => {
    assert.match(error.message, /agent show/);
    assert.doesNotMatch(error.message, /private/);
    return true;
  });
});

test("guard against replacing nonobject root and server values", () => {
  for (const invalid of ["null", "[]", '{"mcpServers":[]}', '{"mcpServers":false}']) {
    assert.throws(() => change(invalid), /object/);
  }
});

test("detect escaped duplicate names in edited json objects", () => {
  for (const invalid of [
    '{"mcpServers":{},"mcpServers":{}}',
    '{"mcpServers":{"notes":{},"no\\u0074es":{}}}',
    '{"mcpServers":{"notes":{"command":"custom","command":"node","type":"stdio","args":["/example/server.cjs"]}}}',
  ]) assert.throws(() => change(invalid), /Duplicate JSON keys/);
});

test("preserve valid json when deleting first middle last and sole server entries", () => {
  const a = { first: { args: ["keep,me"] } };
  const b = { last: { args: ["another"] } };
  const n = snippet.mcpServers;
  for (const mcpServers of [n, { ...n, ...a }, { ...a, ...n, ...b }, { ...a, ...n }]) {
    const { next } = change(JSON.stringify({ mcpServers }, null, 4), true);
    const remaining = { ...mcpServers };
    delete remaining.notes;
    assert.deepEqual(JSON.parse(next), { mcpServers: remaining });
  }
});

test("detect existing entries regardless of json property order", () => {
  const text = '{"mcpServers":{"notes":{"args":["/example/server.cjs"],"command":"node","type":"stdio"}}}';
  assert.deepEqual(change(text), { state: "current", next: text });
});

test("quote server paths with spaces and backslashes in codex configuration", () => {
  const path = "C:\\My Project\\server.cjs";
  const toml = serverSnippet("codex", "test-notes", path);
  assert.equal(toml, '[mcp_servers.test-notes]\ncommand = "node"\nargs = ["C:\\\\My Project\\\\server.cjs"]\n');
});

test("round trip a single codex table through setup check and removal", () => {
  const toml = serverSnippet("codex", "notes", "/demo/server.cjs");
  const plan = (text, remove) => planConfig(text, "codex", "notes", toml, remove);
  assert.deepEqual(plan("", false), { state: "missing", next: toml });
  assert.equal(plan(toml, false).state, "current");
  assert.equal(plan(toml.replaceAll("\n", "\r\n"), true).next, "");
});

test("protect existing codex settings and hand edited tables from replacement", () => {
  const toml = serverSnippet("codex", "notes", "/demo/server.cjs");
  for (const existing of ['model = "custom"\n', toml + "enabled = false\n", "# keep\n" + toml]) {
    for (const remove of [true, false]) {
      assert.deepEqual(planConfig(existing, "codex", "notes", toml, remove), { state: "conflict" });
    }
  }
});
