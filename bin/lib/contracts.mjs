import { parseArgs, stripVTControlCharacters } from "node:util";
import { loadRuntime, readManifest } from "./local.mjs";
import { callInput } from "./call-input.mjs";

function object(value, label, keys) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  if (keys) {
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) throw new Error(`Unknown field ${label}.${key}.`);
    }
  }
}

const expected = {
  valid: "boolean",
  kind: ["operation", "catalog"],
  endpoint: "string",
  method: ["GET", "POST", "PATCH", "PUT", "DELETE"],
  path: "string",
  policy: ["allow", "approval", "block"],
  requiresAuth: "boolean",
};

function expectation(value, label) {
  object(value, label, Object.keys(expected));
  if (!Object.keys(value).length) throw new Error(`${label} needs at least one assertion.`);
  for (const [key, actual] of Object.entries(value)) {
    const type = expected[key];
    if (Array.isArray(type) ? !type.includes(actual) : typeof actual !== type) {
      throw new Error(`${label}.${key} must be ${Array.isArray(type) ? type.join(" or ") : type}.`);
    }
  }
  if (value.valid === false && Object.keys(value).length > 1) {
    throw new Error(`${label} cannot assert a route for invalid arguments.`);
  }
}

function contract(value, index) {
  const label = `cases[${index}]`;
  object(value, label, ["name", "tool", "arguments", "expect"]);
  for (const key of ["name", "tool"]) {
    if (typeof value[key] !== "string" || !value[key].trim()) throw new Error(`${label}.${key} is required.`);
  }
  const args = value.arguments === undefined ? {} : value.arguments;
  object(args, label + ".arguments");
  expectation(value.expect, label + ".expect");
  return { name: value.name.trim(), tool: value.tool, args, expect: value.expect };
}

export function parseSuite(input) {
  object(input, "suite", ["cases"]);
  if (!Array.isArray(input.cases) || !input.cases.length) throw new Error("Provide a nonempty cases array.");
  const names = new Set();
  return input.cases.map((value, index) => {
    const row = contract(value, index);
    if (names.has(row.name)) throw new Error(`Duplicate case name: ${row.name}`);
    names.add(row.name);
    return row;
  });
}

export function selectCases(cases, filter) {
  if (filter === undefined) return cases;
  if (!filter.trim()) throw new Error("Provide a name or tool with --filter.");
  const match = filter.trim().toLowerCase();
  const selected = cases.filter(row => [row.tool, row.name].some(text => text.toLowerCase().includes(match)));
  if (!selected.length) throw new Error("No matching contract tests.");
  return selected;
}

function evaluate(row, manifest, preview) {
  const { name, tool, args, expect } = row;
  if (!manifest.tools.some(item => item.name === tool)) return [`Tool ${tool} is missing.`];
  let actual;
  try {
    actual = preview(manifest, tool, args);
  } catch (error) {
    if (error.message.startsWith("Invalid arguments.")) {
      return expect.valid === false ? [] : [`${name} failed input validation.`];
    }
    return [error.message];
  }
  if (expect.valid === false) return ["Expected input validation to fail."];
  return Object.entries(expect).flatMap(([key, value]) =>
    key === "valid" || actual[key] === value ? [] : [`${key}: expected ${value}, received ${actual[key] ?? "(absent)"}`]);
}

export function checkCases(cases, manifest, preview, failFast = false) {
  const results = [];
  let failed = 0;
  for (const row of cases) {
    if (failFast && failed) {
      results.push({ name: row.name, tool: row.tool, status: "skipped", failures: [] });
      continue;
    }
    const failures = evaluate(row, manifest, preview);
    if (failures.length) failed++;
    results.push({ name: row.name, tool: row.tool, status: failures.length ? "failed" : "passed", failures });
  }
  const skipped = results.filter(row => row.status === "skipped").length;
  return { total: results.length, passed: results.length - skipped - failed, failed, skipped, results };
}

export function textReport(report) {
  const rows = report.results.flatMap(row => [
    `${row.status.padEnd(7)}  ${row.name} (${row.tool})`,
    ...row.failures.map(reason => "         " + reason),
  ]);
  rows.push(`${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`);
  return rows.map(text => stripVTControlCharacters(text).replace(/[\r\n]/g, " ")).join("\n") + "\n";
}

function xml(value) {
  return value.toWellFormed().replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function junitReport(report) {
  const rows = report.results.map(({ name, tool, failures, status }) => {
    const outcome = status === "skipped" ? "<skipped/>" : status === "passed" ? ""
      : `<failure message="${xml(failures[0])}">${xml(failures.join("\n"))}</failure>`;
    return `  <testcase classname="${xml(tool)}" name="${xml(name)}">${outcome}</testcase>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="astrail" tests="${report.total}" failures="${report.failed}" skipped="${report.skipped}">`,
    ...rows, "</testsuite>", "",
  ].join("\n");
}

export function testOptions(args) {
  const { positionals, values, tokens } = parseArgs({
    args, allowPositionals: true, tokens: true,
    options: {
      local: { type: "string", default: "astrail-mcp" }, filter: { type: "string" },
      json: { type: "boolean" }, junit: { type: "boolean" }, "fail-fast": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return { help: true };
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new Error(`Specify --${token.name} only once.`);
    seen.add(token.name);
  }
  if (values.json && values.junit) throw new Error("Choose either --json or --junit.");
  if (!values.local.trim()) throw new Error("Specify a directory after --local.");
  if (positionals.length !== 1 || !positionals[0]) throw new Error("Provide one contract suite file or - for stdin.");
  return { ...values, file: positionals[0] };
}

export async function runTest(args) {
  const opts = testOptions(args);
  if (opts.help) {
    return process.stdout.write(`Usage: astrail test SUITE.json [--local DIR] [--filter TEXT] [--fail-fast] [--json | --junit]
Check argument validation, route mapping and policy without sending any HTTP requests.
The default directory is astrail-mcp. Use - for a suite on stdin.

Example suite
{"cases":[{"name":"read notes","tool":"notes_list_notes","expect":{"method":"GET","policy":"allow"}}]}

Pass "arguments" as a JSON object and assert valid, kind, endpoint, path, method, policy or requiresAuth.
Use {"valid":false} to expect invalid arguments. A missing tool always fails.
`);
  }
  const suite = parseSuite(await callInput({ "input-file": opts.file }));
  const selected = selectCases(suite, opts.filter);
  const manifest = await readManifest(opts.local);
  const { previewTool } = await loadRuntime("operations");
  const report = checkCases(selected, manifest, previewTool, opts["fail-fast"]);
  process.stdout.write(opts.json ? JSON.stringify(report, null, 2) + "\n" : opts.junit ? junitReport(report) : textReport(report));
  if (report.failed) process.exitCode = 1;
}
