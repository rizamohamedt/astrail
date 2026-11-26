import assert from "node:assert/strict";
import test from "node:test";
import { checkCases, junitReport, parseSuite, selectCases, testOptions, textReport } from "../../bin/lib/contracts.mjs";

const manifest = { tools: [{ name: "list" }, { name: "add" }] };
const list = { name: "request notes", tool: "list", expect: { path: "/notes", method: "GET" } };
const add = { name: "create", tool: "add", arguments: { title: "Note" }, expect: { policy: "approval" } };
const route = () => ({ path: "/notes", method: "GET", policy: "allow" });
const cases = (...items) => parseSuite({ cases: items });

test("default contract inputs to an empty object", () => {
  const [row] = cases(list);
  assert.deepEqual(row.args, {});
  assert.equal(row.tool, "list");
});

test("require a nonempty contract suite to avoid false passes", () => {
  for (const input of [{}, { cases: [] }, { cases: {} }]) assert.throws(() => parseSuite(input), /nonempty/);
});

test("reject duplicate test names even with surrounding whitespace", () => {
  assert.throws(() => cases(list, { ...add, name: "  request notes " }), /Duplicate/);
});

test("flag typos in suite and case keys before validation", () => {
  assert.throws(() => parseSuite({ cases: [list], strict: true }), /suite.strict/);
  assert.throws(() => cases({ ...add, input: {} }), /cases\[0\].input/);
});

test("identify the exact case with missing tool metadata", () => {
  assert.throws(() => cases(list, { ...add, tool: " " }), /cases\[1\].tool/);
  assert.throws(() => cases({ ...list, name: null }), /cases\[0\].name/);
});

test("refuse scalar and null contract arguments", () => {
  for (const value of ["", false, [], null]) assert.throws(() => cases({ ...list, arguments: value }), /arguments/);
});

test("require at least one assertion per test case", () => {
  assert.throws(() => cases({ ...add, expect: {} }), /at least one/);
});

test("reject unknown assertion names and incorrectly typed expectations", () => {
  for (const expect of [{ policy: "yes" }, { method: "get" }, { valid: "false" }, { auth: false }, { endpoint: 42 }]) {
    assert.throws(() => cases({ ...list, expect }), /expect/);
  }
});

test("disallow combining expected validation failures with route assertions", () => {
  assert.throws(() => cases({ ...add, expect: { valid: false, policy: "block" } }), /invalid arguments/);
});

test("match contract filters against tool names and case descriptions", () => {
  const rows = cases(add, list);
  assert.equal(selectCases(rows, " ADD ")[0].name, "create");
  assert.deepEqual(selectCases(rows, "notes"), [rows[1]]);
});

test("fail closed on empty or unmatched contract filters", () => {
  for (const filter of [" ", "missing"]) assert.throws(() => selectCases(cases(list), filter), /filter|matching/);
});

test("report every mismatched route assertion in one pass", () => {
  const report = checkCases(cases(list), manifest, () => ({ method: "PUT", path: "/moved" }));
  assert.equal(report.failed, 1);
  assert.equal(report.results[0].failures.length, 2);
  assert.match(textReport(report), /path: expected \/notes, received \/moved/);
});

test("assert blocked routes without invoking an operation", () => {
  const row = { ...add, expect: { policy: "block", requiresAuth: true, endpoint: "add" } };
  const report = checkCases(cases(row), manifest, (source, name, args) => {
    assert.equal(source, manifest);
    assert.deepEqual(args, add.arguments);
    return { endpoint: name, policy: "block", requiresAuth: true };
  });
  assert.equal(report.passed, 1);
});

test("distinguish expected schema errors from a missing tool", () => {
  const row = { ...list, expect: { valid: false } };
  const reject = () => { throw Object.assign(new Error("private content"), { code: "INVALID_ARGUMENTS" }); };
  assert.equal(checkCases(cases(row), manifest, reject).passed, 1);
  assert.equal(checkCases(cases(row), { tools: [] }, reject).failed, 1);
  assert.equal(checkCases(cases(row), manifest, route).failed, 1);
  assert.doesNotMatch(JSON.stringify(checkCases(cases(list), manifest, reject)), /private content/);
});

test("surface failed endpoint lookups even for negative argument cases", () => {
  const row = { ...list, expect: { valid: false } };
  const noMatch = () => { throw new Error("Unknown endpoint"); };
  assert.match(textReport(checkCases(cases(row), manifest, noMatch)), /Unknown endpoint/);
});

test("record fail-fast skips without evaluating later cases", () => {
  let calls = 0;
  const report = checkCases(cases(add, list), manifest, () => { calls++; return route(); }, true);
  assert.equal(calls, 1);
  assert.deepEqual([report.passed, report.failed, report.skipped, report.total], [0, 1, 1, 2]);
  assert.match(junitReport(report), /<skipped\/>/);
});

test("omit supplied tool arguments from contract reports", () => {
  const report = checkCases(cases(add, list), manifest, route);
  assert.equal(report.passed, 1);
  assert.equal(report.failed, 1);
  assert.doesNotMatch(JSON.stringify(report), /"title"/);
  assert.match(textReport(report), /1 passed, 1 failed, 0 skipped/);
});

test("escape control characters and reserved xml markup in junit results", () => {
  const row = { ...add, name: 'A & "B" <C>\u0000' };
  const xml = junitReport(checkCases(cases(row), manifest, route));
  assert.match(xml, /name="A &amp; &quot;B&quot; &lt;C&gt;"/);
  assert.match(xml, /<failure message=/);
  assert.ok(!xml.includes("\u0000"));
});

test("keep each contract on one terminal line", () => {
  const row = { ...list, name: "a\n\x1b[31mb" };
  const text = textReport(checkCases(cases(row), manifest, route));
  assert.equal(text.trim().split("\n").length, 2);
  assert.ok(text.includes("a b"));
});

test("parse stdin suites and explicit local directories", () => {
  const opts = testOptions(["--local", "server with spaces", "-", "--json", "--filter=notes"]);
  assert.equal(opts.file, "-");
  assert.equal(opts.filter, "notes");
  assert.equal(opts.local, "server with spaces");
  assert.equal(opts.json, true);
  assert.equal(testOptions(["suite.json"]).local, "astrail-mcp");
});

test("reject conflicting reporters and repeated or missing suite options", () => {
  for (const args of [[], ["a", "b"], ["a", "--local="], ["a", "--json", "--junit"], ["a", "--fail-fast", "--fail-fast"]]) {
    assert.throws(() => testOptions(args));
  }
});
