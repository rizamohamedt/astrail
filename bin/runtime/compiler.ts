import { enrichToolsForAgents } from "../../lib/agent-tool-profile";
import { generateMcpLocally } from "../../lib/generate-mcp";
import { normalizeEndpointMap, parseSpecText } from "../../lib/openapi";
import { isJsonLikeMediaType } from "../../lib/openapiContent";
import { generationValidationError, OpenApiDocumentSchema, validateOpenApiSpec, type OpenApiSpec } from "../../lib/validators";
import type { McpTool, OpenApiEndpoint } from "../../lib/types";

type Mode = "auto" | "static" | "dynamic";
type Fields = Record<string, unknown>;
const methods = new Set(["get", "post", "put", "patch", "delete"]);

function record(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}

// Resolve reusable parameter and body objects. The shared generator resolves schema references.
function resolveObject(spec: OpenApiSpec, value: unknown, at: string) {
  const { $ref } = record(value);
  if (typeof $ref !== "string") return record(value);
  if (!$ref.startsWith("#/")) throw new Error(`${at} uses an external reference. Bundle the spec into one file first.`);
  const result = $ref.slice(2).split("/").reduce<unknown>((node, key) => {
    const item = record(node);
    const name = key.replace(/~1/g, "/").replace(/~0/g, "~");
    return Object.hasOwn(item, name) ? item[name] : undefined;
  }, spec);
  if (!result || record(result).$ref) throw new Error(`Could not resolve ${$ref} in ${at}.`);
  return record(result);
}

function prepareSpec(text: string, allowEmpty: boolean) {
  let spec: OpenApiSpec;
  try {
    const input = parseSpecText(text);
    spec = allowEmpty ? OpenApiDocumentSchema.parse(input) : validateOpenApiSpec(input);
  } catch (error) {
    throw new Error(`Invalid OpenAPI document. ${generationValidationError(error)}`);
  }
  if (!spec.openapi?.startsWith("3.")) {
    throw new Error("Local generation supports OpenAPI 3.x. Convert Swagger 2.0 to OpenAPI 3 first.");
  }

  const warnings = new Set<string>();
  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    if (!path.startsWith("/")) throw new Error(`Expected a path starting with /, received ${path}.`);
    const item = { ...resolveObject(spec, pathItem, path) };
    if (spec.paths) spec.paths[path] = item;
    const inherited = item.parameters ?? [];
    if (!Array.isArray(inherited)) throw new Error(`Invalid path parameters in ${path}.`);
    delete item.parameters;
    for (const [method, value] of Object.entries(item)) {
      const route = `${method.toUpperCase()} ${path}`;
      if (!methods.has(method)) {
        if (["head", "options", "trace"].includes(method)) warnings.add(`Skipped unsupported operation ${route}.`);
        continue;
      }
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid operation for ${route}.`);
      const op = { ...record(value) };
      item[method] = op;
      if (op["x-astrail-enabled"] === false) {
        delete item[method];
        warnings.add(`Skipped disabled operation ${route}.`);
        continue;
      }
      if (op["x-astrail-policy"] !== undefined && !["allow", "approval", "block"].some((value) => value === op["x-astrail-policy"])) {
        throw new Error(`Invalid x-astrail-policy for ${route}. Choose allow, approval or block.`);
      }
      if (op.parameters !== undefined && !Array.isArray(op.parameters)) throw new Error(`Invalid parameters for ${route}.`);
      // Operation-level parameters override inherited parameters by name and location.
      const params = new Map<string, Fields>();
      for (const param of [...inherited, ...(op.parameters ?? [])]) {
        const field = resolveObject(spec, param, route);
        if (!field.name || typeof field.name !== "string" || !["query", "path", "header", "cookie"].includes(String(field.in))) {
          throw new Error(`Invalid parameter in ${route}. Each parameter needs a name and location.`);
        }
        params.set(`${field.in}:${field.name}`, field);
      }
      for (const [, key] of path.matchAll(/\{([^{}]+)\}/g)) {
        if (!params.has(`path:${key}`)) throw new Error(`${route} is missing a path parameter definition for ${key}.`);
      }
      op.parameters = [...params.values()];
      if (op.requestBody !== undefined) {
        op.requestBody = resolveObject(spec, op.requestBody, route);
        if (!Object.keys(record(record(op.requestBody).content)).some(isJsonLikeMediaType)) {
          delete item[method];
          warnings.add(`Skipped ${route}. The local server supports only JSON request bodies.`);
        }
      }
    }
  }
  return { spec, warnings };
}

function bodyOptions(endpoint: OpenApiEndpoint, schema: Fields) {
  if (!endpoint.request_body) return {};
  const mediaTypes = Object.keys(record(record(endpoint.request_body).content));
  const contentType = mediaTypes.find((type) => type.toLowerCase() === "application/json") ?? mediaTypes.find(isJsonLikeMediaType);
  const body = Object.values(record(schema.properties)).map(record).filter((field) => field["x-astrail-in"] === "body");
  const raw = body.length === 1 && body[0]["x-astrail-raw-body"] === true;
  return { contentType, bodyMode: raw ? "raw" : "object", bodyRequired: record(endpoint.request_body).required === true };
}

function serverUrl(spec: OpenApiSpec, endpoint: OpenApiEndpoint) {
  const item = record(spec.paths?.[endpoint.path]);
  const op = record(item[endpoint.method.toLowerCase()]);
  const servers = op.servers ?? item.servers ?? spec.servers;
  const url = Array.isArray(servers) && record(servers[0]).url;
  if (typeof url !== "string" || !url || /[{}]/.test(url) || !URL.canParse(url)) return null;
  const base = new URL(url);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error("Use a plain HTTP(S) server URL without credentials, query or fragment.");
  }
  return url;
}

function asTool(tool: McpTool) {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: { ...tool.input_schema, additionalProperties: false },
    annotations: tool.annotations,
  };
}

export function compile(text: string, requested: Mode, { allowEmpty = false } = {}) {
  const { spec, warnings } = prepareSpec(text, allowEmpty);
  const routes = normalizeEndpointMap(spec);
  if (!routes.length && !allowEmpty) {
    throw new Error(["No enabled GET, POST, PUT, PATCH or DELETE operations found.", ...warnings].join(" "));
  }
  const mode = requested === "auto" ? (routes.length > 30 ? "dynamic" : "static") : requested;

  // Use the same deterministic names, schemas and default policies as the dashboard.
  // No AI call, generated source execution, or truncation of the endpoint map.
  const generated = generateMcpLocally(spec, { clientPreset: "openai", generationMode: "static" });
  const tools = enrichToolsForAgents(generated.tools, routes);
  const endpoints = routes.map((route, index) => {
    const tool = tools[index];
    if (tool.path !== route.path || tool.method !== route.method) throw new Error("Endpoint mapping mismatch.");
    const baseUrl = serverUrl(spec, route);
    if (!baseUrl) warnings.add("Set ASTRAIL_API_BASE_URL before calling operations without an absolute server URL.");
    if (route.requires_auth) warnings.add("Authenticated operations need the hosted runtime and will refuse local calls.");
    const parameters = (route.parameters ?? []).map(record);
    if (parameters.some((p) => p.in === "header" || p.in === "cookie")) {
      warnings.add("The local server only maps path, query and JSON body arguments.");
    }
    const inputSchema = tool.input_schema ?? {};
    const policy = route.method !== "GET" && tool.policy === "allow" ? "approval" : tool.policy;
    const access = route.requires_auth ? "Hosted credentials required" :
      policy === "block" ? "Blocked" : policy === "approval" ? "Approval required" : "Read";
    const description = [`${access} · ${route.method} ${route.path}`, route.summary, route.description].filter(Boolean).join(" · ");
    return {
      name: tool.name, method: route.method, path: route.path, baseUrl,
      operationId: route.operation_id, description, inputSchema, policy,
      requiresAuth: Boolean(route.requires_auth),
      resource: route.resource ?? "default", tags: route.tags ?? [],
      ...bodyOptions(route, inputSchema),
    };
  });
  const exposed = mode === "static"
    ? tools.map((tool, index) => ({ ...tool, description: endpoints[index].description }))
    : generateMcpLocally(spec, { generationMode: "dynamic" }).tools;
  if (mode === "dynamic") {
    const list = exposed.find((tool) => tool.name === "list_api_endpoints");
    if (list) {
      record(list.input_schema?.properties).offset = { type: "integer", minimum: 0, description: "Start at next_offset from a previous page." };
    }
  }
  const manifest = {
    format: "astrail-mcp-v1",
    name: generated.name, version: spec.info?.version || "1.0.0", mode,
    tools: exposed.map(asTool), endpoints,
  };
  return { manifest, warnings: [...warnings] };
}
