// Strip routing metadata from schema nodes, never from user-defined property
// names or literal values such as enum members and defaults.
function publicSchema(schema) {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map(publicSchema);
  return Object.fromEntries(Object.entries(schema).filter(([key]) => !key.startsWith("x-astrail-")).map(([key, value]) => {
    if (["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"].includes(key) && value) {
      return [key, Object.fromEntries(Object.entries(value).map(([name, field]) => [name, publicSchema(field)]))];
    }
    if (["default", "const", "enum", "examples", "example"].includes(key)) return [key, value];
    return [key, publicSchema(value)];
  }));
}

function catalog({ name, version, mode, tools, endpoints }) {
  return {
    name, version, mode,
    tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema: publicSchema(inputSchema) })),
    endpoints: endpoints.map(({ name, method, path, policy, requiresAuth, description, inputSchema }) => ({
      name, method, path, policy, requiresAuth, description, inputSchema: publicSchema(inputSchema),
    })),
  };
}

export const formats = new Map([
  ["json", catalog],
]);
