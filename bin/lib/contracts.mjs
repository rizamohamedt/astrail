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
