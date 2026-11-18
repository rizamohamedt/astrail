import { isDeepStrictEqual } from "node:util";
import { byRoute, endpointText, propertyPath } from "./inspect-report.mjs";

function typeList(schema) {
  const values = Array.isArray(schema.type) ? schema.type : [schema.type ?? "any"];
  return [...new Set(schema.nullable ? [...values, "null"] : values)].sort();
}

function acceptsTypes(allowed, incoming) {
  return incoming.every((type) => allowed.includes("any") || allowed.includes(type) || (type === "integer" && allowed.includes("number")));
}

function compareTypes(before, after, report) {
  const previous = typeList(before);
  const current = typeList(after);
  if (acceptsTypes(current, previous)) {
    if (!acceptsTypes(previous, current)) report("compatible", "type_widened", "More input types are accepted.", previous, current);
  } else {
    report("breaking", "type_changed", "Some previously accepted input types are no longer valid.", previous, current);
  }
}

function compareChoices(before, after, report) {
  const choices = (schema) => Object.hasOwn(schema, "const") ? [schema.const] : schema.enum;
  const previous = choices(before);
  const current = choices(after);
  if (!previous && !current) return;
  const difference = (left, right) => left.filter((a) => !right.some((b) => isDeepStrictEqual(a, b)));
  if (!previous || (current && difference(previous, current).length)) {
    report("breaking", "enum_restricted", "Update callers to use the allowed values.", previous, current);
  } else if (!current || difference(current, previous).length) {
    report("compatible", "enum_expanded", "Additional values are allowed.", previous, current);
  }
}

// Inclusive and exclusive bounds can be represented differently in OpenAPI 3.0 and 3.1.
function bound(schema, side) {
  const exclusive = schema[side === "minimum" ? "exclusiveMinimum" : "exclusiveMaximum"];
  const value = schema[side];
  if (typeof exclusive === "number" && (value === undefined || (side === "minimum" ? exclusive >= value : exclusive <= value))) {
    return { value: exclusive, exclusive: true };
  }
  return value === undefined ? null : { value, exclusive: exclusive === true };
}

function compareBounds(before, after, report) {
  for (const key of ["minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties"]) {
    const numeric = key === "minimum" || key === "maximum";
    const from = numeric ? bound(before, key) : before[key];
    const to = numeric ? bound(after, key) : after[key];
    if (isDeepStrictEqual(from, to)) continue;
    const min = key.startsWith("min");
    const previous = numeric ? from?.value : from;
    const current = numeric ? to?.value : to;
    const fallback = min ? (numeric ? -Infinity : 0) : Infinity;
    const delta = ((current ?? fallback) - (previous ?? fallback)) * (min ? 1 : -1);
    if (delta === 0 && !numeric) continue;
    const tighter = delta === 0 ? to.exclusive : delta > 0;
    report(tighter ? "breaking" : "compatible", tighter ? "bound_tightened" : "bound_relaxed",
      `${key} ${tighter ? "tightened" : "relaxed"}.`, from, to);
  }
}

function compareRules(before, after, report) {
  for (const key of ["multipleOf", "pattern", "format", "uniqueItems", "anyOf", "oneOf"]) {
    const previous = before[key];
    const current = after[key];
    if (isDeepStrictEqual(previous, current)) continue;
    if (key === "uniqueItems" && !previous && !current) continue;
    let severity = "review";
    if (previous === undefined || current === true) severity = "breaking";
    if (current === undefined || current === false) severity = "compatible";
    if (key === "multipleOf" && previous > 0 && current > 0) {
      const ratio = previous / current;
      const divides = ratio >= 1 && Math.abs(ratio - Math.round(ratio)) <= Number.EPSILON * ratio;
      severity = divides ? "compatible" : "breaking";
    }
    report(severity, "constraint_changed", `Check the ${key} constraint.`, previous, current);
  }
  const openBefore = before.additionalProperties !== false;
  const openAfter = after.additionalProperties !== false;
  if (openBefore !== openAfter) {
    report(openAfter ? "compatible" : "breaking", "additional_properties_changed",
      openAfter ? "Extra fields are accepted." : "Remove undeclared fields from requests.", openBefore, openAfter);
  }
}

function compareMapping(before, after, report) {
  for (const key of ["x-astrail-in", "x-astrail-name"]) {
    if (before[key] !== after[key]) {
      report("breaking", "mapping_changed", "This argument maps to a different part of the HTTP request.", before[key], after[key]);
    }
  }
  if (!isDeepStrictEqual(before.default, after.default)) {
    report("review", "default_changed", "Check clients that rely on the documented default.", before.default, after.default);
  }
}
