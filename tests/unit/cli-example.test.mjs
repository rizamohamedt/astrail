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

test("keep example numbers inside positive and negative ranges", () => {
  const sample = template({ count: { type: "integer", minimum: 5, multipleOf: 2 }, score: { type: "number", maximum: -2 },
    index: { type: "integer", exclusiveMaximum: 0 }, ratio: { type: "number", exclusiveMinimum: 1, exclusiveMaximum: 2 } });
  assert.deepEqual(sample, { count: 6, score: -2, index: -1, ratio: 1.5 });
});

test("bound array and text expansion when generating templates", () => {
  const items = { type: "string", maxLength: 3 };
  assert.deepEqual(template({ tags: { type: "array", minItems: 2, items } }), { tags: ["exa", "exa"] });
  assert.throws(() => template({ large: { type: "array", minItems: 100 } }), /bounded/);
  assert.throws(() => template({ large: { type: "string", minLength: 9000 } }), /bounded/);
});

test("stop expanding recursive example shapes at the nesting limit", () => {
  let nested = { type: "string" };
  for (let i = 0; i < 15; i++) nested = { type: "array", items: nested };
  assert.throws(() => template({ nested }), /large/);
});
