import assert from "node:assert/strict";
import test from "node:test";
import { diffManifests, formatDiff } from "../../bin/lib/inspect-diff.mjs";

function endpoint(changes = {}) {
  return {
    method: "GET", path: "/tickets", operationId: "listTickets", name: "help_list_tickets",
    requiresAuth: false, policy: "allow", baseUrl: "https://example.test/v1",
    description: "Read · GET /tickets · List tickets",
    inputSchema: { type: "object", properties: {} }, ...changes,
  };
}

function compare(oldFields, newFields) {
  return diffManifests(
    { endpoints: [endpoint(oldFields)], mode: "static" },
    { endpoints: [endpoint(newFields)], mode: "static" },
  ).changes;
}

function input(properties, required = []) {
  return { inputSchema: { type: "object", properties, required } };
}

function field(before, after) {
  return compare(input({ limit: before }), input({ limit: after }));
}

test("ignore route order and version bumps without tool changes", () => {
  const a = endpoint();
  const b = endpoint({ path: "/agents", name: "list_agents" });
  const report = diffManifests({ endpoints: [a, b], version: "1" }, { endpoints: [b, a], version: "2" });
  assert.deepEqual(report.summary, { total: 0, breaking: 0, compatible: 0, review: 0 });
  assert.match(formatDiff(report), /No changes/);
});

test("identify route replacements by method and path even with an unchanged operation id", () => {
  const result = compare({}, { method: "POST" });
  assert.deepEqual(result.map((c) => [c.location, c.code, c.severity]), [
    ["GET /tickets", "endpoint_removed", "breaking"],
    ["POST /tickets", "endpoint_added", "compatible"],
  ]);
});

test("report removal of the last enabled route with its previous tool name", () => {
  const report = diffManifests({ endpoints: [endpoint()] }, { endpoints: [] });
  assert.equal(report.summary.breaking, 1);
  assert.equal(report.changes[0].tool, "help_list_tickets");
  assert.match(formatDiff(report), /Migrate callers/);
});

test("flag switches from direct tools to the dynamic catalog", () => {
  const route = endpoint();
  const { changes } = diffManifests({ mode: "static", endpoints: [route] }, { mode: "dynamic", endpoints: [route] });
  assert.equal(changes[0].code, "mode_changed");
  assert.equal(changes[0].severity, "breaking");
  assert.match(changes[0].message, /--mode/);
});

test("show both generated names when a client must rename a tool", () => {
  const [change] = compare({}, { name: "desk_list_tickets" });
  assert.equal(change.code, "tool_renamed");
  assert.equal(change.before, "help_list_tickets");
  assert.equal(change.after, "desk_list_tickets");
  assert.equal(change.severity, "breaking");
});

test("surface operation id changes that normalize to the same tool", () => {
  const changes = compare({}, { operationId: "list_tickets" });
  assert.deepEqual(changes.map((c) => c.code), ["operation_id_changed"]);
  assert.equal(changes[0].severity, "breaking");
});

test("treat a changed service destination as a review and a lost destination as breaking", () => {
  const [moved] = compare({}, { baseUrl: "https://example.test/v2" });
  assert.equal(moved.code, "base_url_changed");
  assert.equal(moved.severity, "review");
  assert.equal(compare({}, { baseUrl: null })[0].severity, "breaking");
});

test("distinguish policy tightening from a generated description prefix", () => {
  const changes = compare({}, { policy: "approval", description: "Approval required · GET /tickets · List tickets" });
  assert.deepEqual(changes.map((c) => [c.code, c.severity]), [["policy_changed", "breaking"]]);
  assert.equal(compare({ policy: "block" }, { policy: "approval" })[0].severity, "compatible");
});

test("flag new authentication requirements and allow their removal", () => {
  const [change] = compare({}, { requiresAuth: true });
  assert.equal(change.code, "auth_changed");
  assert.equal(change.severity, "breaking");
  assert.equal(compare({ requiresAuth: true }, {})[0].severity, "compatible");
});

test("request review when the operation summary changes", () => {
  const [change] = compare({}, { description: "Read · GET /tickets · List active tickets" });
  assert.equal(change.code, "description_changed");
  assert.equal(change.severity, "review");
  assert.equal(change.after, "List active tickets");
});

test("classify a newly required input separately from an optional addition", () => {
  const result = compare({}, input({ page: { type: "integer" }, team: { type: "string" } }, ["team"]));
  assert.deepEqual(result.map((c) => [c.code, c.severity]), [
    ["optional_argument_added", "compatible"], ["required_argument_added", "breaking"],
  ]);
});

test("detect an existing argument becoming mandatory and then optional", () => {
  const props = { state: { type: "string" } };
  const required = input(props, ["state"]);
  const optional = input(props);
  assert.equal(compare(optional, required)[0].code, "argument_required");
  assert.equal(compare(required, optional)[0].code, "argument_optional");
});

test("report dropped optional fields because existing callers can still send them", () => {
  const [change] = compare(input({ state: { type: "string" } }), {});
  assert.equal(change.code, "argument_removed");
  assert.equal(change.severity, "breaking");
});

test("escape nested field names inside array item pointers", () => {
  const make = (required) => input({ rows: { type: "array", items: {
    type: "object", properties: { "key~/id": { type: "string" } }, required,
  } } });
  const [change] = compare(make([]), make(["key~/id"]));
  assert.equal(change.location, "GET /tickets#/properties/rows/items/properties/key~0~1id");
  assert.equal(change.severity, "breaking");
});

test("recognize the integer subset of numeric inputs in both directions", () => {
  const number = { type: "number" };
  const integer = { type: "integer" };
  assert.equal(field(number, integer)[0].severity, "breaking");
  assert.equal(field(integer, number)[0].severity, "compatible");
});

test("ignore nullable type order and detect removal of null", () => {
  const old = { type: ["string", "null"] };
  assert.deepEqual(field(old, { type: ["null", "string"] }), []);
  assert.equal(field(old, { type: "string" })[0].severity, "breaking");
});

test("identify replacements and pure expansions of enum choices", () => {
  const choices = { enum: ["new", "open"] };
  assert.deepEqual(field(choices, { enum: ["open", "new"] }), []);
  assert.equal(field(choices, { enum: ["new", "closed"] })[0].code, "enum_restricted");
  assert.equal(field(choices, { enum: ["new", "open", "closed"] })[0].code, "enum_expanded");
});

test("compare constant inputs as one allowed value including false", () => {
  assert.equal(field({}, { const: false })[0].severity, "breaking");
  assert.deepEqual(field({ const: false }, { enum: [false] }), []);
  assert.equal(field({ const: false }, {})[0].severity, "compatible");
});

test("normalize numeric exclusive bounds across openapi versions", () => {
  const old = { minimum: 1, exclusiveMinimum: true };
  assert.deepEqual(field(old, { exclusiveMinimum: 1 }), []);
  assert.equal(field({ minimum: 1 }, old)[0].code, "bound_tightened");
  assert.equal(field(old, { minimum: 1 })[0].code, "bound_relaxed");
});

test("distinguish stricter size limits from removed minimum lengths", () => {
  const changes = field({ minLength: 2, maxLength: 50 }, { maxLength: 10 });
  assert.deepEqual(changes.map((c) => [c.code, c.severity]), [
    ["bound_relaxed", "compatible"], ["bound_tightened", "breaking"],
  ]);
  assert.deepEqual(field({}, { minItems: 0 }), []);
});

test("check multiple constraints by whether former values remain valid", () => {
  assert.equal(field({ multipleOf: 10 }, { multipleOf: 5 })[0].severity, "compatible");
  assert.equal(field({ multipleOf: 0.3 }, { multipleOf: 0.1 })[0].severity, "compatible");
  assert.equal(field({ multipleOf: 10 }, { multipleOf: 6 })[0].severity, "breaking");
});

test("request review when two input patterns cannot be ordered", () => {
  const [change] = field({ pattern: "^[a-z]+$" }, { pattern: "^abc" });
  assert.equal(change.severity, "review");
  assert.match(change.message, /pattern/);
});

test("flag closing previously open nested objects", () => {
  assert.equal(field({ type: "object" }, { type: "object", additionalProperties: false })[0].severity, "breaking");
  assert.deepEqual(field({}, { additionalProperties: true }), []);
});

test("detect wire name and parameter source changes with stable argument names", () => {
  const a = { "x-astrail-in": "query", "x-astrail-name": "pageSize" };
  const b = { "x-astrail-in": "body", "x-astrail-name": "limit" };
  assert.deepEqual(field(a, b).map((item) => item.before), ["query", "pageSize"]);
  assert.equal(field(a, b).every((item) => item.severity === "breaking"), true);
});

test("identify body serialization and content type changes", () => {
  const previous = { method: "POST", bodyMode: "object", contentType: "application/json" };
  const current = { method: "POST", bodyMode: "raw", contentType: "application/merge-patch+json" };
  const changes = compare(previous, current);
  assert.deepEqual(changes.map((item) => item.severity), ["breaking", "breaking"]);
  assert.ok(changes.every((item) => item.code === "body_changed"));
});
