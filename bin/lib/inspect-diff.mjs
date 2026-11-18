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
