import { validateToolInput } from "../../lib/runtime/tool-input-validation.ts";

export { validateToolInput };

const approved = new Set((process.env.ASTRAIL_APPROVED_TOOLS ?? "").split(",").map((name) => name.trim()).filter(Boolean));
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

function validate(schema, args) {
  // Only declared top-level arguments have a mapping. Nested JSON keeps its own schema.
  const result = validateToolInput({ ...schema, additionalProperties: false }, args);
  if (!result.ok) {
    const error = new Error(`Invalid arguments. ${result.summary}`);
    error.code = "INVALID_ARGUMENTS";
    throw error;
  }
}

function catalogItem(endpoint) {
  const { name, method, path, operationId, description, resource, tags, policy, requiresAuth } = endpoint;
  return {
    endpoint_id: name, method, path, operation_id: operationId, description, resource, tags,
    operation: method === "GET" ? "read" : method === "DELETE" ? "destructive" : "write",
    policy, requires_auth: requiresAuth,
  };
}

function listEndpoints(endpoints, args) {
  const query = args.query?.trim().toLowerCase();
  const resource = args.resource?.trim().toLowerCase();
  const tag = args.tag?.trim().toLowerCase();
  const matches = endpoints.map(catalogItem).filter((item) => {
    if (resource && item.resource.toLowerCase() !== resource) return false;
    if (tag && !item.tags.some((value) => value.toLowerCase() === tag)) return false;
    if (args.operation && args.operation !== item.operation) return false;
    if (args.method && args.method !== item.method) return false;
    const fields = [item.endpoint_id, item.method, item.path, item.operation_id, item.description, item.resource, ...item.tags];
    return !query || fields.join(" ").toLowerCase().includes(query);
  });
  const offset = Math.max(0, args.offset ?? 0);
  const limit = Math.max(1, Math.min(args.limit ?? 20, 50));
  const page = matches.slice(offset, offset + limit);
  const next = offset + page.length;
  return {
    status: "success", total_matches: matches.length, returned: page.length,
    next_offset: next < matches.length ? next : null, endpoints: page,
  };
}

function lookup(endpoints, id) {
  const key = id.trim().toLowerCase();
  const named = endpoints.find((endpoint) => endpoint.name.toLowerCase() === key);
  if (named) return named;
  const matches = endpoints.filter((endpoint) =>
    endpoint.operationId?.toLowerCase() === key || `${endpoint.method} ${endpoint.path}`.toLowerCase() === key
  );
  if (matches.length !== 1) throw new Error("Unknown or ambiguous endpoint. Choose an endpoint_id from list_api_endpoints.");
  return matches[0];
}

function requestFor(endpoint, args) {
  const base = process.env.ASTRAIL_API_BASE_URL ?? endpoint.baseUrl;
  const url = base && URL.canParse(base) && new URL(base);
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || /[{}]/.test(base)) {
    throw new Error("Set ASTRAIL_API_BASE_URL to an absolute HTTP(S) base URL without credentials, query or fragment.");
  }

  const pathArgs = new Map();
  const fields = [];
  for (const [key, value] of Object.entries(args)) {
    const schema = endpoint.inputSchema.properties[key];
    const name = schema["x-astrail-name"] ?? key;
    const location = schema["x-astrail-in"];
    if (location === "path") {
      if (value === null || typeof value === "object" || ["", ".", ".."].includes(String(value))) {
        throw new Error(`Provide a valid path value for ${key}.`);
      }
      pathArgs.set(name, encodeURIComponent(String(value)));
    } else if (location === "query") {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item === null) continue;
        if (typeof item === "object") throw new Error(`Unsupported query object for ${key}. Use a scalar or array of scalars.`);
        url.searchParams.append(name, String(item));
      }
    } else if (location === "body") {
      fields.push([name, value]);
    } else {
      throw new Error(`Unsupported ${location ?? "unmapped"} argument ${key}. The local server supports path, query and JSON body arguments.`);
    }
  }
  const path = endpoint.path.replace(/\{([^{}]+)\}/g, (_, key) => {
    if (!pathArgs.has(key)) throw new Error(`Missing path parameter: ${key}.`);
    return pathArgs.get(key);
  });
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;

  const options = { method: endpoint.method, redirect: "manual" };
  if (fields.length || endpoint.bodyRequired) {
    if (endpoint.bodyMode === "raw" && !fields.length) throw new Error("Provide the required JSON body.");
    const contentType = endpoint.contentType ?? "application/json";
    if (endpoint.method === "GET" || !/^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(contentType)) {
      throw new Error("The local server only supports JSON bodies on non-GET requests.");
    }
    options.headers = { "content-type": contentType };
    options.body = JSON.stringify(endpoint.bodyMode === "raw" ? fields[0][1] : Object.fromEntries(fields));
  }
  return { url, options };
}

function text(value, isError = false) {
  const content = [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }];
  return isError ? { content, isError } : { content };
}

async function readResponse(response, name) {
  if (!response.ok) {
    await response.body?.cancel();
    return text(`${name} returned HTTP ${response.status}. Check the endpoint and arguments.`, true);
  }
  // Count the actual decoded bytes, even for compressed or chunked responses.
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      return text(`${name} exceeded the 4 MiB response limit. Request fewer results or a smaller page.`, true);
    }
    chunks.push(chunk);
  }
  return text(size ? Buffer.concat(chunks, size).toString("utf8") : `HTTP ${response.status}`);
}

async function invoke(endpoint, args, signal) {
  const { name, policy, method } = endpoint;
  if (policy !== "allow" && policy !== "approval") throw new Error(`${name} is blocked by the endpoint policy.`);
  if (endpoint.requiresAuth) throw new Error(`${name} requires authentication. Use an Astrail deployment with credentials configured.`);
  if ((method !== "GET" || policy === "approval") && !approved.has(name)) {
    throw new Error(`Approval required. The server operator must include ${name} in ASTRAIL_APPROVED_TOOLS and restart the server.`);
  }
  validate(endpoint.inputSchema, args);
  const { url, options } = requestFor(endpoint, args);
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
    return await readResponse(response, name);
  } catch (error) {
    if (signal.aborted) throw new Error(`${name} was cancelled.`);
    if (error.name === "TimeoutError") throw new Error(`${name} timed out after 15 seconds.`);
    throw new Error(`Could not reach the API for ${name}. Check ASTRAIL_API_BASE_URL and connectivity.`);
  }
}

// Describe the mapping even when the endpoint is blocked or needs approval.
// The CLI uses this for local contract tests, independently of execution.
export function previewTool({ tools, mode, endpoints }, name, args) {
  const tool = tools.find((item) => item.name === name);
  if (!tool) throw new Error("Unknown tool. Use tools/list to see available tools.");
  validate(tool.inputSchema, args);
  let endpoint;
  if (mode === "static") {
    endpoint = endpoints.find((item) => item.name === name);
    if (!endpoint) throw new Error("Missing endpoint mapping. Regenerate the server.");
  } else if (name === "list_api_endpoints") {
    return { kind: "catalog", tool: name };
  } else {
    endpoint = lookup(endpoints, args.endpoint_id);
    if (name === "get_api_endpoint_schema") return { kind: "catalog", tool: name, endpoint: endpoint.name };
    if (name !== "invoke_api_endpoint") throw new Error("Unsupported catalog tool. Regenerate the server.");
    validate(endpoint.inputSchema, args.arguments ?? {});
  }
  return {
    kind: "operation", tool: name, endpoint: endpoint.name,
    method: endpoint.method, path: endpoint.path, policy: endpoint.policy, requiresAuth: endpoint.requiresAuth,
  };
}

export async function callTool({ tools, mode, endpoints }, params, signal) {
  try {
    const tool = tools.find((item) => item.name === params.name);
    if (!tool) throw new Error("Unknown tool. Use tools/list to see available tools.");
    const args = params.arguments ?? {};
    if (mode === "static") {
      const endpoint = endpoints.find((item) => item.name === tool.name);
      if (!endpoint) throw new Error("Missing endpoint mapping. Regenerate the server.");
      return await invoke(endpoint, args, signal);
    }
    validate(tool.inputSchema, args);
    if (tool.name === "list_api_endpoints") return text(listEndpoints(endpoints, args));
    const endpoint = lookup(endpoints, args.endpoint_id);
    if (tool.name === "get_api_endpoint_schema") {
      return text({ status: "success", endpoint: catalogItem(endpoint), input_schema: endpoint.inputSchema });
    }
    if (tool.name === "invoke_api_endpoint") return await invoke(endpoint, args.arguments, signal);
    throw new Error("Unsupported catalog tool. Regenerate the server.");
  } catch (error) {
    return text(error.message, true);
  }
}
