import { parseArgs, stripVTControlCharacters } from "node:util";
import { loadRuntime, readManifest } from "./local.mjs";
import { callInput } from "./call-input.mjs";

function object(value, label, keys) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  if (keys) {
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) throw new Error(`Unknown field ${label}.${key}.`);
    }
  }
}

const expected = {
  valid: "boolean",
  kind: ["operation", "catalog"],
  endpoint: "string",
  method: ["GET", "POST", "PATCH", "PUT", "DELETE"],
  path: "string",
  policy: ["allow", "approval", "block"],
  requiresAuth: "boolean",
};

function expectation(value, label) {
  object(value, label, Object.keys(expected));
  if (!Object.keys(value).length) throw new Error(`${label} needs at least one assertion.`);
  for (const [key, actual] of Object.entries(value)) {
    const type = expected[key];
    if (Array.isArray(type) ? !type.includes(actual) : typeof actual !== type) {
      throw new Error(`${label}.${key} must be ${Array.isArray(type) ? type.join(" or ") : type}.`);
    }
  }
  if (value.valid === false && Object.keys(value).length > 1) {
    throw new Error(`${label} cannot assert a route for invalid arguments.`);
  }
}

function contract(value, index) {
  const label = `cases[${index}]`;
  object(value, label, ["name", "tool", "arguments", "expect"]);
  for (const key of ["name", "tool"]) {
    if (typeof value[key] !== "string" || !value[key].trim()) throw new Error(`${label}.${key} is required.`);
  }
  const args = value.arguments === undefined ? {} : value.arguments;
  object(args, label + ".arguments");
  expectation(value.expect, label + ".expect");
  return { name: value.name.trim(), tool: value.tool, args, expect: value.expect };
}

export function parseSuite(input) {
  object(input, "suite", ["cases"]);
  if (!Array.isArray(input.cases) || !input.cases.length) throw new Error("Provide a nonempty cases array.");
  const names = new Set();
  return input.cases.map((value, index) => {
    const row = contract(value, index);
    if (names.has(row.name)) throw new Error(`Duplicate case name: ${row.name}`);
    names.add(row.name);
    return row;
  });
}

export function selectCases(cases, filter) {
  if (filter === undefined) return cases;
  if (!filter.trim()) throw new Error("Provide a name or tool with --filter.");
  const match = filter.trim().toLowerCase();
  const selected = cases.filter(row => [row.tool, row.name].some(text => text.toLowerCase().includes(match)));
  if (!selected.length) throw new Error("No matching contract tests.");
  return selected;
}
