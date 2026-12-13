const callOptions = new Set(["endpoint", "api-key", "task-token", "args", "local"]);
const valueOptions = new Set([...callOptions, "query", "execution-id", "workspace"]);

export function reservedFlag(key) {
  return callOptions.has(key) || key === "help" || key === "version";
}

export function parseArguments(argv) {
  const options = {};
  const positional = [];
  const fields = new Map();
  let toolHelp = false;
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--") {
      positional.push(...argv.slice(index + 1));
      break;
    }
    const calling = positional[0] === "call" && positional.length >= 2;
    if (value === "--help" || value === "-h") {
      if (!calling) return { options: {}, positional: ["help"] };
      toolHelp = true;
      continue;
    }
    if (value === "--json" && positional[0] === "tools") {
      options.json = true;
      continue;
    }
    if (!value.startsWith("--")) {
      positional.push(value);
      continue;
    }
    const equals = value.indexOf("=");
    const key = value.slice(2, equals === -1 ? undefined : equals);
    const field = calling && !reservedFlag(key);
    if (!field && !valueOptions.has(key)) throw new Error(`Unknown option: --${key}`);
    const next = equals === -1 ? argv[++index] : value.slice(equals + 1);
    if (next === undefined || (equals === -1 && next.startsWith("--"))) throw new Error(`--${key} requires a value.`);
    if (Object.hasOwn(options, key) || fields.has(key)) throw new Error(`--${key} must be specified only once.`);
    if (field) fields.set(key, next);
    else options[key] = next;
  }
  if (positional[0] === "call") {
    for (const key of Object.keys(options)) {
      if (!callOptions.has(key)) throw new Error(`Place --${key} after the tool name: astrail call TOOL --${key} VALUE.`);
    }
    if (fields.size && options.args !== undefined) throw new Error("Choose either --args or tool flags.");
    if (toolHelp || fields.size) return { options, positional, fields, toolHelp };
  }
  return { options, positional };
}

export function validateEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("The endpoint must be an absolute HTTP or HTTPS URL."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("The endpoint must use HTTP or HTTPS.");
  if (url.username || url.password) throw new Error("Do not put credentials in the endpoint URL. Use ASTRAIL_API_KEY instead.");
  if (url.hash) throw new Error("The endpoint URL must not contain a fragment.");
  return url.toString();
}
