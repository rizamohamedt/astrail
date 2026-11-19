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

function compareSchema(before, after, pointer, add) {
  const report = (severity, code, message, from, to) => add(severity, code, message, from, to, pointer);
  compareTypes(before, after, report);
  compareChoices(before, after, report);
  compareBounds(before, after, report);
  compareRules(before, after, report);
  compareMapping(before, after, report);
  if (before.items || after.items) {
    compareSchema(before.items ?? {}, after.items ?? {}, pointer + "/items", add);
  }
  const oldFields = before.properties ?? {};
  const newFields = after.properties ?? {};
  const requiredBefore = new Set(before.required);
  const requiredAfter = new Set(after.required);
  const keys = new Set([...Object.keys(oldFields), ...Object.keys(newFields), ...requiredBefore, ...requiredAfter]);
  for (const key of [...keys].sort()) {
    const location = propertyPath(pointer, key);
    const wasRequired = requiredBefore.has(key);
    const required = requiredAfter.has(key);
    if (!Object.hasOwn(newFields, key) && Object.hasOwn(oldFields, key)) {
      add("breaking", "argument_removed", `Stop sending ${key}.`, oldFields[key].type, undefined, location);
    } else if (!Object.hasOwn(oldFields, key) && Object.hasOwn(newFields, key)) {
      add(required ? "breaking" : "compatible", required ? "required_argument_added" : "optional_argument_added",
        required ? `Supply the new required argument ${key}.` : `An optional argument ${key} is available.`, undefined, newFields[key].type, location);
    } else {
      if (wasRequired !== required) {
        add(required ? "breaking" : "compatible", required ? "argument_required" : "argument_optional",
          required ? `Always supply ${key}.` : `${key} may be omitted.`, wasRequired, required, location);
      }
      if (Object.hasOwn(oldFields, key)) compareSchema(oldFields[key], newFields[key], location, add);
    }
  }
}

function compareAccess(before, after, add) {
  const policyOrder = ["allow", "approval", "block"];
  if (before.policy !== after.policy) {
    const stricter = policyOrder.indexOf(after.policy) > policyOrder.indexOf(before.policy);
    add(stricter ? "breaking" : "compatible", "policy_changed",
      stricter ? "Existing calls may now require approval or be blocked." : "This operation has fewer restrictions.", before.policy, after.policy);
  }
  if (before.requiresAuth !== after.requiresAuth) {
    add(after.requiresAuth ? "breaking" : "compatible", "auth_changed",
      after.requiresAuth ? "Local calls now require a hosted runtime with credentials." : "Authentication is no longer required.",
      before.requiresAuth, after.requiresAuth);
  }
}

function compareEndpoint(before, after, add) {
  if (before.name !== after.name) {
    add("breaking", "tool_renamed", "Update the tool name or catalog endpoint ID used by clients.", before.name, after.name);
  }
  if (before.operationId !== after.operationId) {
    add(before.operationId ? "breaking" : "compatible", "operation_id_changed",
      "Check callers that select this operation by ID.", before.operationId, after.operationId);
  }
  if (before.baseUrl !== after.baseUrl) {
    add(after.baseUrl ? "review" : "breaking", "base_url_changed", "Check the request destination.", before.baseUrl, after.baseUrl);
  }
  if (endpointText(before) !== endpointText(after)) {
    add("review", "description_changed", "The summary or description shown to agents changed.", endpointText(before), endpointText(after));
  }
  for (const key of ["bodyMode", "contentType", "bodyRequired"]) {
    if (before[key] === after[key] || (!before[key] && !after[key])) continue;
    const compatible = key === "bodyRequired" ? !after[key] : !before[key] && !after.bodyRequired;
    add(compatible ? "compatible" : "breaking", "body_changed", `Request ${key} changed.`, before[key], after[key]);
  }
  compareAccess(before, after, add);
  compareSchema(before.inputSchema, after.inputSchema, "#", add);
}

export function diffManifests(before, after) {
  const changes = [];
  const previous = byRoute(before);
  const current = byRoute(after);
  const addAt = (route, tool) => (severity, code, message, from, to, pointer = "") => {
    changes.push({ severity, code, location: route + pointer, tool, message, before: from, after: to });
  };
  if (before.mode !== after.mode) {
    addAt("#/mode")("breaking", "mode_changed", "The MCP interface changed. Pin --mode to keep the previous interface.", before.mode, after.mode);
  }
  const locations = new Set([...previous.keys(), ...current.keys()]);
  for (const location of [...locations].sort()) {
    const oldEndpoint = previous.get(location);
    const newEndpoint = current.get(location);
    const add = addAt(location, newEndpoint?.name ?? oldEndpoint.name);
    if (!oldEndpoint) {
      add("compatible", "endpoint_added", "An operation is available.", undefined, newEndpoint.name);
    } else if (!newEndpoint) {
      add("breaking", "endpoint_removed", "Migrate callers before removing this operation.", oldEndpoint.name);
    } else {
      compareEndpoint(oldEndpoint, newEndpoint, add);
    }
  }
  const summary = { total: changes.length, breaking: 0, compatible: 0, review: 0 };
  for (const change of changes) summary[change.severity]++;
  return { summary, changes };
}

export function formatDiff({ summary, changes }) {
  if (!changes.length) return "No changes to the generated API contract.";
  const lines = [`Changes  ${summary.total} · Breaking  ${summary.breaking} · Compatible  ${summary.compatible} · Review  ${summary.review}`];
  const label = (value) => value === undefined ? "—" : JSON.stringify(value);
  for (const change of changes) {
    lines.push("", `${change.severity.toUpperCase()}  ${change.location}  [${change.code}]`);
    if (change.tool) lines.push(`  Tool  ${change.tool}`);
    lines.push(`  ${change.message}`);
    if (change.before !== undefined || change.after !== undefined) lines.push(`  ${label(change.before)} → ${label(change.after)}`);
  }
  return lines.join("\n");
}
