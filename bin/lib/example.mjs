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
