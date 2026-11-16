import { lstat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { validateEndpoint } from "./arguments.mjs";
import { projectArgs } from "./init-files.mjs";
import { readManifest, readProjectJson } from "./doctor-project.mjs";

const help = `Check the CLI and a generated project offline.

  astrail doctor [--local DIR] [--strict] [--json]

Without --local, check ./astrail-mcp and ASTRAIL_MCP_ENDPOINT if present.
No server is started. No URLs or credentials are printed.
--strict returns exit code 1 for warnings as well as failures.
`;

function runtimeCheck() {
  const floor = pkg.engines.node.replace(/^>=/, "").split(".").map(Number);
  const current = process.versions.node.split(".").map(Number);
  const diff = floor.findIndex((value, i) => value !== current[i]);
  if (diff >= 0 && current[diff] < floor[diff]) {
    return { id: "node", status: "fail", detail: `Install Node.js ${pkg.engines.node}.` };
  }
  if (typeof fetch !== "function" || typeof AbortSignal.any !== "function") {
    return { id: "node", status: "fail", detail: "Enable native fetch and AbortSignal.any in Node.js." };
  }
  return { id: "node", status: "pass", detail: `Node.js ${process.versions.node}, Astrail ${pkg.version}.` };
}

function hostedCheck() {
  try {
    validateEndpoint(process.env.ASTRAIL_MCP_ENDPOINT);
    return { id: "hosted", status: "pass", detail: "ASTRAIL_MCP_ENDPOINT has a valid URL format." };
  } catch {
    return { id: "hosted", status: "fail", detail: "Correct ASTRAIL_MCP_ENDPOINT or unset it to use the saved endpoint." };
  }
}

async function serverCheck(dir) {
  const file = await lstat(join(dir, "server.cjs")).catch(() => null);
  return file?.isFile() && file.size > 0
    ? { id: "server", status: "pass", detail: "Found server.cjs." }
    : { id: "server", status: "fail", detail: "Missing or empty server.cjs. Restore it with astrail generate." };
}

async function clientCheck(dir) {
  let config;
  try {
    config = await readProjectJson(dir, "mcp.json");
  } catch (error) {
    return { id: "client", status: "fail", detail: error.message };
  }
  const entries = config?.mcpServers;
  if (entries && typeof entries === "object" && !Array.isArray(entries)
    && Object.values(entries).some((entry) =>
      entry?.command === "node" && Array.isArray(entry.args) && entry.args.length === 1
      && typeof entry.args[0] === "string" && isAbsolute(entry.args[0])
      && resolve(entry.args[0]) === join(dir, "server.cjs")
    )) {
    return { id: "client", status: "pass", detail: "mcp.json points to this server." };
  }
  return {
    id: "client", status: "fail",
    detail: "mcp.json must launch node with the absolute path to this server.cjs. Back up edits before regenerating with --force.",
  };
}

function validBase(value) {
  if (typeof value !== "string" || /[{}]/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
}

function count(n, noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function baseCheck(endpoints) {
  const override = process.env.ASTRAIL_API_BASE_URL;
  if (override !== undefined) {
    return validBase(override)
      ? { id: "base", status: "pass", detail: "ASTRAIL_API_BASE_URL overrides all server URLs." }
      : { id: "base", status: "fail", detail: "Set ASTRAIL_API_BASE_URL to a plain HTTP(S) base URL." };
  }
  const missing = endpoints.filter((entry) => !validBase(entry.baseUrl)).length;
  return missing
    ? { id: "base", status: "warn", detail: `Set ASTRAIL_API_BASE_URL for ${count(missing, "operation")} without a valid server URL.` }
    : { id: "base", status: "pass", detail: "Every operation has an absolute server URL." };
}

function approvalCheck(endpoints) {
  const enabled = new Set((process.env.ASTRAIL_APPROVED_TOOLS ?? "").split(",").map((name) => name.trim()).filter(Boolean));
  const eligible = new Set(endpoints.filter((entry) =>
    !entry.requiresAuth && entry.policy !== "block" && (entry.method !== "GET" || entry.policy === "approval")
  ).map((entry) => entry.name));
  const unused = [...enabled].filter((name) => !eligible.has(name)).length;
  return unused
    ? { id: "approvals", status: "warn", detail: `Review ${count(unused, "unused name")} in ASTRAIL_APPROVED_TOOLS. Check the endpoint IDs.` }
    : { id: "approvals", status: "pass", detail: `${enabled.size} of ${count(eligible.size, "eligible operation")} preapproved.` };
}

function endpointChecks(endpoints) {
  const checks = [baseCheck(endpoints), approvalCheck(endpoints)];
  const hosted = endpoints.filter((entry) => entry.requiresAuth).length;
  if (hosted) checks.push({
    id: "auth", status: "warn", detail: `Use a hosted deployment for ${count(hosted, "operation")} requiring credentials.`,
  });
  const unsupported = endpoints.filter(({ inputSchema }) =>
    Object.values(inputSchema.properties ?? {}).some((field) => ["cookie", "header"].includes(field?.["x-astrail-in"]))
  ).length;
  if (unsupported) checks.push({
    id: "parameters", status: "warn", detail: `Check ${count(unsupported, "operation")} with unsupported cookie or header inputs. Use path, query or body arguments locally.`,
  });
  return checks;
}

async function projectChecks(local) {
  const dir = resolve(local ?? "astrail-mcp");
  try {
    if (!(await lstat(dir)).isDirectory()) throw new Error();
  } catch (error) {
    if (local === undefined && error.code === "ENOENT") {
      return [{ id: "project", status: "skip", detail: "No astrail-mcp directory. Use --local DIR or run astrail generate." }];
    }
    return [{ id: "project", status: "fail", detail: "Expected a generated directory. Check --local or run astrail generate." }];
  }
  const checks = [];
  try {
    const { mode, tools, endpoints } = await readManifest(dir);
    checks.push({ id: "manifest", status: "pass", detail: `${mode} mode · tools ${tools.length} · operations ${endpoints.length}` });
    checks.push(...endpointChecks(endpoints));
  } catch (error) {
    checks.push({ id: "manifest", status: "fail", detail: error.message });
  }
  checks.push(await serverCheck(dir), await clientCheck(dir));
  return checks;
}

export async function runDoctor(args) {
  const { help: showHelp, local, strict = false, json } = projectArgs("doctor", args, {
    local: { type: "string" }, strict: { type: "boolean" },
  });
  if (showHelp) return process.stdout.write(help);
  const checks = [runtimeCheck()];
  if (!local && process.env.ASTRAIL_MCP_ENDPOINT) checks.push(hostedCheck());
  checks.push(...await projectChecks(local));
  const ok = !checks.some(({ status }) => status === "fail" || (strict && status === "warn"));
  const lines = checks.map(({ id, status, detail }) => `${status.toUpperCase().padEnd(5)} ${id.padEnd(12)} ${detail}`);
  process.stdout.write((json ? JSON.stringify({ ok, strict, checks }, null, 2) : lines.join("\n")) + "\n");
  if (!ok) process.exitCode = 1;
}
