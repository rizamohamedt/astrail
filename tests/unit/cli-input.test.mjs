import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parseArguments } from "../../bin/lib/arguments.mjs";
import { callInput, parseInput, readInput } from "../../bin/lib/call-input.mjs";
import { callHelp } from "../../bin/lib/tool-flags.mjs";

test("keep empty calls compatible with zero-argument tools", async () => {
  assert.deepEqual(await callInput({}), {});
});

test("preserve numeric strings and nested json in inline input", async () => {
  const input = { id: "001", filters: [{ unread: false, limit: 20 }], cursor: null };
  const { options } = parseArguments(["call", "search", "--input=" + JSON.stringify(input)]);
  assert.deepEqual(await callInput(options), input);
});

test("support byte order marks in json argument files", () => {
  assert.deepEqual(parseInput('\uFEFF{"count":2}', "--args"), { count: 2 });
});

test("exclude malformed argument contents from parse errors", () => {
  assert.throws(() => parseInput('{"email":private}', "--input"), { message: "--input must be valid JSON." });
});

test("require object inputs even when the json is syntactically valid", () => {
  for (const value of ["false", "1", "null", "[]", '"alone"']) {
    assert.throws(() => parseInput(value, "--args"), /must be a JSON object/);
  }
});

test("decode split multibyte characters from streamed input", async () => {
  const bytes = Buffer.from('{"note":"☀️"}');
  const stdin = Readable.from([bytes.subarray(0, 11), bytes.subarray(11)]);
  assert.deepEqual(await callInput({ "input-file": "-" }, stdin), { note: "☀️" });
});

test("enforce input byte limits across chunk boundaries", async () => {
  assert.equal(await readInput(Readable.from(["a", "日"]), 4), "a日");
  await assert.rejects(readInput(Readable.from(["a", "日"]), 3), /exceeds 3 bytes/);
});

test("reject malformed utf8 instead of mutating argument values", async () => {
  await assert.rejects(readInput(Readable.from([Buffer.from([0xf0, 0x81])])), TypeError);
});

test("read json input directly from the requested file", async () => {
  const path = fileURLToPath(new URL("../../examples/openapi-to-tools/openapi.json", import.meta.url));
  const { options } = parseArguments(["call", "import", "--input-file", path]);
  assert.equal((await callInput(options)).info.title, "Notes API");
});

test("fail promptly when piped input is requested from a terminal", async () => {
  await assert.rejects(callInput({ "input-file": "-" }, { isTTY: true }), /Pipe a JSON object/);
});

test("distinguish a missing input file from invalid json", async () => {
  await assert.rejects(callInput({ "input-file": "does-not-exist/astrail-test-input.json" }), { code: "ENOENT" });
});

test("reject competing input sources before reading files", () => {
  for (const pair of [["--input", "--args"], ["--input-file", "--args"], ["--input", "--input-file"], ["--input", "--title"]]) {
    assert.throws(() => parseArguments(["call", "add", pair[0], "{}", pair[1], "{}"]), /Choose either/);
  }
});

test("catch input options applied to discovery commands", () => {
  assert.throws(() => parseArguments(["tools", "list", "--input-file", "a.json"]), /require a call/);
});

test("preserve preview intent alongside typed tool fields", () => {
  const parsed = parseArguments(["call", "search", "--dry-run", "--query", "release"]);
  assert.equal(parsed.options["dry-run"], true);
  assert.deepEqual([...parsed.fields], [["query", "release"]]);
});

test("reject ambiguous dry run switches before dispatch", () => {
  for (const flags of [["--dry-run", "--dry-run"], ["--dry-run=false"], ["--dry-run=true"]]) {
    assert.throws(() => parseArguments(["call", "add", ...flags]), /--dry-run/);
  }
});

test("explain how to pass tool properties that collide with input options", () => {
  const properties = { input: { type: "integer" }, input_file: { type: "string" }, dryRun: { type: "boolean" } };
  const help = callHelp({ name: "demo", inputSchema: { properties } });
  for (const key of Object.keys(properties)) assert.ok(help.includes(key + " (via --args)"));
});
