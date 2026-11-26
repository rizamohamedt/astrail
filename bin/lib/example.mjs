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
