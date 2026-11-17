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

function functionTools(tools) {
  return tools.map(({ name, description, inputSchema }) => ({
    name, description: description ?? "", parameters: publicSchema(inputSchema),
  }));
}

function openai(tools) {
  return functionTools(tools).map((definition) => ({ type: "function", function: definition }));
}

function anthropic(tools) {
  return functionTools(tools).map(({ name, description, parameters }) => ({
    name, description, input_schema: parameters,
  }));
}

function gemini(tools) {
  const functionDeclarations = functionTools(tools).map(({ name, description, parameters }) => ({
    name, description, parametersJsonSchema: parameters,
  }));
  return [{ functionDeclarations }];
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

function markdownText(value) {
  return stripVTControlCharacters(String(value)).replace(/\s+/g, " ").trim()
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/[\\|`*[\]~]/g, "\\$&");
}

function parameterTable({ properties = {}, required = [] }) {
  const fields = Object.entries(properties);
  if (!fields.length) return ["No arguments."];
  const rows = fields.map(([name, spec]) => {
    const type = Array.isArray(spec?.type) ? spec.type.join(" or ") : spec?.type ?? "any";
    const cells = [name, type, required.includes(name) ? "Yes" : "No", spec?.description ?? ""];
    return `| ${cells.map(markdownText).join(" | ")} |`;
  });
  return ["| Argument | Type | Required | Description |", "| --- | --- | --- | --- |", ...rows];
}

function operationSummary({ method, path, description = "" }) {
  // The local compiler prefixes its description with the policy and route.
  // These are already present in the heading of each operation.
  const parts = description.split(" · ");
  return parts[1] === `${method} ${path}` ? parts.slice(2).join(" · ") : description;
}

function markdown({ name, version, mode, tools, endpoints }) {
  const lines = [`# ${markdownText(name)}`, "", `Version ${markdownText(version)} · ${mode} mode`, ""];
  if (mode === "dynamic") {
    lines.push("## Catalog tools", "", "Pass the operation name as `endpoint_id` when requesting its schema or invoking it.", "");
    for (const tool of tools) lines.push(`### ${tool.name}`, "", markdownText(tool.description ?? ""), "", ...parameterTable(tool.inputSchema), "");
  }
  lines.push("## Operations", "");
  for (const entry of endpoints) {
    const auth = entry.requiresAuth ? "Hosted credentials required" : "No authentication declared";
    lines.push(`### ${entry.name}`, "", `**${entry.method} ${markdownText(entry.path)}** · ${entry.policy} · ${auth}`, "");
    const summary = operationSummary(entry);
    if (summary) lines.push(markdownText(summary), "");
    lines.push(...parameterTable(entry.inputSchema), "");
  }
  return lines.join("\n");
}

export const formats = new Map([
  ["json", catalog],
  ["markdown", markdown],
  ["csv", csv],
  ["openai", ({ tools }) => openai(tools)],
  ["anthropic", ({ tools }) => anthropic(tools)],
  ["gemini", ({ tools }) => gemini(tools)],
]);
