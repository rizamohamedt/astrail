function numeric(schema) {
  const integer = schema.type === "integer";
  const min = typeof schema.exclusiveMinimum === "number" ? schema.exclusiveMinimum : schema.minimum;
  const max = typeof schema.exclusiveMaximum === "number" ? schema.exclusiveMaximum : schema.maximum;
  const lowerOpen = typeof schema.exclusiveMinimum === "number" || schema.exclusiveMinimum === true;
  const upperOpen = typeof schema.exclusiveMaximum === "number" || schema.exclusiveMaximum === true;
  const lower = Number.isFinite(min) ? min : -Infinity;
  const upper = Number.isFinite(max) ? max : Infinity;
  const step = schema.multipleOf ?? (integer ? 1 : 0);
  let value = Math.max(lower, Math.min(1, upper));
  if (step > 0) {
    value = Math.ceil(value / step) * step;
    if (value === lower && lowerOpen) value += step;
    if (value > upper || (upperOpen && value === upper)) value -= step;
  } else if ((lowerOpen && value === lower) || (upperOpen && value === upper)) {
    value = Number.isFinite(upper - lower) ? (lower + upper) / 2 : value + (value === lower ? 1 : -1);
  }
  if (!Number.isFinite(value) || value < lower || value > upper ||
      (value === upper && upperOpen) || (value === lower && lowerOpen) || (integer && !Number.isSafeInteger(value))) {
    throw new Error("Cannot infer a numeric example. Check the bounds with tools describe.");
  }
  return value;
}

const formats = new Map([
  ["date", "2000-01-01"], ["date-time", "2000-01-01T00:00:00Z"],
  ["uuid", "00000000-0000-4000-8000-000000000000"], ["email", "user@example.com"],
  ["url", "https://example.com/"], ["uri", "https://example.com/"],
]);

function stringValue(schema) {
  const min = schema.minLength ?? 0;
  const max = schema.maxLength ?? 4096;
  if (min > 4096 || max < min) throw new Error("Cannot infer a bounded text example.");
  return (formats.get(schema.format) ?? "example").slice(0, max).padEnd(min, "x");
}

function valueFor(schema, state, depth) {
  if (depth > 12 || ++state.count > 1000) throw new Error("Schema is too large to preview. Use tools describe.");
  const nested = child => valueFor(child, state, depth + 1);
  if (!schema || typeof schema !== "object") return null;
  if (Object.hasOwn(schema, "const")) return schema.const;
  if (schema.enum?.length) return schema.enum[0];
  const choices = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(choices) && choices.length) return nested(choices.find(child => child?.type !== "null") ?? choices[0]);
  const type = Array.isArray(schema.type) ? schema.type.find(item => item !== "null") ?? "null"
    : schema.type ?? (schema.properties ? "object" : "string");
  if (type === "object") {
    const entries = Object.entries(schema.properties ?? {});
    const required = new Set(schema.required ?? []);
    return Object.fromEntries(entries.filter(([key]) => state.all || required.has(key))
      .map(([key, field]) => [key, nested(field)]));
  }
  if (type === "array") {
    const count = schema.minItems ?? (schema.maxItems === 0 ? 0 : 1);
    if (!Number.isInteger(count) || count < 0 || count > 50 || count > schema.maxItems) {
      throw new Error("Cannot infer a bounded array example.");
    }
    return Array.from({ length: count }, () => nested(schema.items ?? { type: "string" }));
  }
  if (type === "boolean") return false;
  if (type === "null") return null;
  if (type === "integer" || type === "number") return numeric({ ...schema, type });
  return stringValue(schema);
}

export function toolExample(tool, all = false) {
  const schema = tool.inputSchema ?? {};
  const result = valueFor({ type: "object", ...schema }, { count: 0, all }, 0);
  if (result === null || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("Expected an object input schema. Use tools describe.");
  }
  return result;
}
