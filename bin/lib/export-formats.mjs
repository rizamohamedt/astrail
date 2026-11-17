import { stripVTControlCharacters } from "node:util";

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

function csvCell(value) {
  const text = stripVTControlCharacters(String(value));
  const prefix = /^\s*[=+\-@]/.test(text) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

function csv({ endpoints }) {
  const rows = endpoints.map(({ name, method, path, policy, requiresAuth, inputSchema, description }) =>
    [name, method, path, policy, requiresAuth, (inputSchema.required ?? []).join(", "), description ?? ""].map(csvCell).join(",")
  );
  return ["name,method,path,policy,requires_auth,required_arguments,description", ...rows, ""].join("\r\n");
}

export const formats = new Map([
  ["json", catalog],
  ["csv", csv],
]);
