import assert from "node:assert/strict";
import test from "node:test";
import { diagnosticOptions, shouldFail } from "../../bin/lib/inspect.mjs";
import { formatInspection, formatLint, inspectManifest, lintManifest } from "../../bin/lib/inspect-report.mjs";

function api(endpoints, warnings = []) {
  const tools = endpoints.map(({ name }) => ({ name }));
  return { manifest: { name: "Notes", version: "1.0", mode: "static", tools, endpoints }, warnings };
}

function endpoint(changes = {}) {
  return {
    name: "notes_list", path: "/notes", method: "GET", policy: "allow", requiresAuth: false, resource: "notes",
    description: "Read · GET /notes · List notes", operationId: "listNotes", baseUrl: "https://example.test",
    inputSchema: { type: "object", properties: {} }, ...changes,
  };
}

function parameter(source, properties = {}, required = false) {
  return {
    type: "object",
    properties: { project_id: { "x-astrail-in": source, "x-astrail-name": "projectId", type: "string", ...properties } },
    required: required ? ["project_id"] : [],
  };
}

function check(changes) {
  return lintManifest(api([endpoint(changes)])).findings;
}

test("summarize independent policy, authentication and server counts", () => {
  const report = inspectManifest(api([
    endpoint(),
    endpoint({ method: "POST", name: "notes_create", policy: "approval", requiresAuth: true }),
    endpoint({ method: "DELETE", name: "notes_remove", policy: "block", baseUrl: null }),
  ]));
  assert.deepEqual(report.summary, {
    operations: 3, tools: 3, policies: { allow: 1, approval: 1, block: 1 }, requiresAuth: 1, missingBaseUrl: 1,
  });
});

test("display the original request name for renamed required inputs", () => {
  const report = inspectManifest(api([endpoint({ inputSchema: parameter("query", {}, true) })]));
  assert.deepEqual(report.endpoints[0].arguments, [
    { name: "project_id", wireName: "projectId", required: true, in: "query", type: "string" },
  ]);
  assert.match(formatInspection(report), /project_id  string  required  query projectId/);
});

test("separate catalog tools from dynamic endpoint ids", () => {
  const doc = api([endpoint()]);
  doc.manifest.mode = "dynamic";
  doc.manifest.tools = ["list_api_endpoints", "get_api_endpoint_schema", "invoke_api_endpoint"].map((name) => ({ name }));
  const report = inspectManifest(doc);
  assert.equal(report.summary.tools, 3);
  assert.equal(report.endpoints[0].tool, "notes_list");
  assert.match(formatInspection(report), /Catalog tools.*invoke_api_endpoint/);
});

test("sort route output consistently and retain compiler notices", () => {
  const report = inspectManifest(api([endpoint(), endpoint({ path: "/drafts" })], ["Skipped unsupported operation HEAD /notes."]));
  assert.deepEqual(report.endpoints.map((item) => item.location), ["GET /drafts", "GET /notes"]);
  assert.match(formatInspection(report), /HEAD \/notes/);
});

test("accept a documented operation with a valid parameter mapping", () => {
  const valid = endpoint({ path: "/notes/{projectId}", inputSchema: parameter("path", {}, true) });
  const result = lintManifest(api([valid]));
  assert.deepEqual(result.summary, { operations: 1, warnings: 0, errors: 0 });
  assert.deepEqual(result.findings, []);
});

test("report empty APIs and explain which disabled operation was skipped", () => {
  const result = lintManifest(api([], ["Skipped disabled operation GET /notes."]));
  assert.deepEqual(result.findings.map((finding) => [finding.code, finding.location]), [
    ["empty_api", "#/paths"], ["skipped_operation", "GET /notes"],
  ]);
  assert.match(formatLint(result), /enabled operation/);
});

test("locate unsupported content notices for paths containing dots", () => {
  const result = lintManifest(api([endpoint()], ["Skipped POST /v2.1/notes.json. The local server supports only JSON request bodies."]));
  assert.equal(result.findings[0].location, "POST /v2.1/notes.json");
  assert.equal(result.summary.warnings, 1);
});

test("warn on missing operation ids that can produce unstable names", () => {
  const [issue] = check({ operationId: null });
  assert.equal(issue.severity, "warning");
  assert.equal(issue.code, "missing_operation_id");
  assert.match(issue.message, /operationId/);
});

test("report ambiguous operation ids against the first sorted route", () => {
  const result = lintManifest(api([endpoint(), endpoint({ path: "/drafts", operationId: "LISTNOTES" })]));
  const [finding] = result.findings;
  assert.equal(finding.code, "duplicate_operation_id");
  assert.equal(finding.location, "GET /notes");
  assert.match(finding.message, /GET \/drafts/);
});

test("exclude compiler access labels from operation documentation", () => {
  const [issue] = check({ description: "Read · GET /notes" });
  assert.equal(issue.code, "missing_description");
  assert.equal(issue.tool, "notes_list");
});

test("make a missing server URL actionable once per operation", () => {
  const report = lintManifest(api([endpoint({ baseUrl: null })], ["Set ASTRAIL_API_BASE_URL before calling operations without an absolute server URL."]));
  assert.equal(report.findings.length, 1);
  assert.match(report.findings[0].message, /ASTRAIL_API_BASE_URL/);
});

test("explain when operations need a hosted runtime", () => {
  const [finding] = check({ requiresAuth: true });
  assert.equal(finding.code, "requires_auth");
  assert.equal(finding.severity, "warning");
});

test("catch missing and unused path mappings together", () => {
  const issues = check({ path: "/notes/{id}", inputSchema: parameter("path", {}, true) });
  assert.deepEqual(issues.map((issue) => issue.code), ["unused_path_parameter", "missing_path_parameter"]);
  assert.match(issues[0].location, /#\/properties\/project_id$/);
  assert.match(issues[1].message, /\{id\}/);
});

test("reject optional placeholders that a caller cannot omit", () => {
  const [issue] = check({ path: "/notes/{projectId}", inputSchema: parameter("path") });
  assert.equal(issue.code, "optional_path_parameter");
  assert.equal(issue.severity, "error");
});

test("distinguish a required header from an optional cookie", () => {
  const [header] = check({ inputSchema: parameter("header", {}, true) });
  const [cookie] = check({ inputSchema: parameter("cookie") });
  assert.equal(header.severity, "error");
  assert.equal(cookie.severity, "warning");
});

test("reject query arrays with object elements while retaining scalar lists", () => {
  const query = (type) => check({ inputSchema: parameter("query", { type: "array", items: { type } }, true) });
  assert.equal(query("object")[0].code, "unsupported_argument");
  assert.deepEqual(query("string"), []);
});

test("flag a required get body and explain how to map it", () => {
  const [finding] = check({ inputSchema: parameter("body", {}, true) });
  assert.equal(finding.severity, "error");
  assert.match(finding.message, /query parameters/);
});

test("warn when a required body has no argument mapping", () => {
  const [finding] = check({ method: "POST", bodyRequired: true });
  assert.equal(finding.code, "missing_body_schema");
});

test("reject missing diff input and attempts to consume stdin twice", () => {
  assert.throws(() => diagnosticOptions("diff", ["a.yaml"]), /old and new/);
  assert.throws(() => diagnosticOptions("diff", ["-", "-"]), /stdin/);
  assert.deepEqual(diagnosticOptions("diff", ["a.yaml", "-", "--json"]).files, ["a.yaml", "-"]);
});

test("reject unknown checks and accidental flag reuse", () => {
  assert.throws(() => diagnosticOptions("inspect", ["a.json", "--strict"]), /strict/);
  assert.throws(() => diagnosticOptions("diff", ["a", "b", "--fail-on", "all"]), /--fail-on/);
  assert.throws(() => diagnosticOptions("lint", ["a", "--strict", "--strict"]), /only once/);
  assert.throws(() => diagnosticOptions("lint", ["a", "--mode=code"]), /--mode/);
});

test("gate changes with breaking, any and never fail modes", () => {
  const summary = { total: 2, breaking: 0 };
  const opts = diagnosticOptions("diff", ["before.json", "after.yaml"]);
  assert.equal(shouldFail("diff", summary, opts), false);
  assert.equal(shouldFail("diff", summary, { "fail-on": "any" }), true);
  assert.equal(shouldFail("diff", { ...summary, breaking: 1 }, { "fail-on": "never" }), false);
  assert.equal(shouldFail("diff", { ...summary, breaking: 1 }, opts), true);
});

test("gate lint warnings only in strict mode while preserving errors", () => {
  const report = { warnings: 1, errors: 0 };
  assert.equal(shouldFail("lint", report, {}), false);
  assert.equal(shouldFail("lint", report, { strict: true }), true);
  assert.equal(shouldFail("lint", { warnings: 0, errors: 1 }, {}), true);
  assert.equal(shouldFail("inspect", { warnings: 3 }, {}), false);
});
