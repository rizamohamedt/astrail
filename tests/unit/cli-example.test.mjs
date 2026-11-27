import assert from "node:assert/strict";
import test from "node:test";
import { toolExample } from "../../bin/lib/example.mjs";

const template = (properties, required = Object.keys(properties), all = false) =>
  toolExample({ inputSchema: { type: "object", properties, required } }, all);

test("omit optional fields from default input templates at every depth", () => {
  const fields = { filter: { type: "object", required: ["n"], properties: { n: { type: "integer" }, q: { type: "string" } } }, debug: { type: "boolean" } };
  assert.deepEqual(template(fields, ["filter"]), { filter: { n: 1 } });
  assert.deepEqual(template(fields, ["filter"], true), { filter: { n: 1, q: "example" }, debug: false });
});

test("generate placeholders without copying private sample values", () => {
  const example = template({ email: { type: "string", format: "email", example: "private" }, title: { type: "string", default: "private" } });
  assert.deepEqual(example, { email: "user@example.com", title: "example" });
});

test("respect enums and falsy constants in example arguments", () => {
  assert.deepEqual(template({ state: { enum: ["draft", "live"] }, draft: { const: false }, offset: { const: 0 } }),
    { state: "draft", draft: false, offset: 0 });
});

test("choose non-null alternatives for nullable fields", () => {
  assert.deepEqual(template({ when: { type: ["null", "string"], format: "date" }, tags: { anyOf: [{ type: "null" }, { type: "array" }] } }),
    { when: "2000-01-01", tags: ["example"] });
});
