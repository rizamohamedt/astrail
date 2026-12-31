import assert from "node:assert/strict";
import test from "node:test";
import { parseArguments } from "../../bin/lib/arguments.mjs";
import { callHelp, findTool, listTools, toolArguments } from "../../bin/lib/tool-flags.mjs";

const tool = {
  name: "search",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Search terms" },
      pageSize: { type: "integer" },
      ratio: { type: "number" },
      show_all: { type: "boolean" },
      tags: { type: "array" },
      filter: { type: "object" },
      sort: { type: "string", enum: ["asc", "desc"] },
      after: { type: ["string", "null"] },
    },
    required: ["query"],
  },
};

test("tool flags preserve schema keys and parse explicit typed values", () => {
  const { options, fields } = parseArguments(["call", "search", "--query", "007", "--page-size=2",
    "--ratio", "0.5", "--show-all", "false", "--tags", '["red"]', "--filter", '{"id":1}',
    "--sort=asc", "--after", "null", "--endpoint", "https://example.test/mcp"]);
  assert.deepEqual(options, { endpoint: "https://example.test/mcp" });
  assert.deepEqual(toolArguments(tool, fields), {
    query: "007", pageSize: 2, ratio: 0.5, show_all: false, tags: ["red"], filter: { id: 1 }, sort: "asc", after: null,
  });
  assert.match(callHelp(tool), /--query <string> \(required\) Search terms/);
});

test("invalid flags fail before a tool can run", () => {
  for (const [flag, value] of [
    ["page-size", "2.5"], ["ratio", "1e400"], ["show-all", "yes"], ["tags", "{}"],
    ["filter", "[]"], ["filter", "null"], ["sort", "up"], ["typo", "yes"],
  ]) {
    assert.throws(() => toolArguments(tool, new Map([["query", "test"], [flag, value]])), new RegExp("--" + flag));
  }
  for (const args of [["--args", "{}", "--query", "one"], ["--query", "one", "--query", "two"], ["--page-size"]]) {
    assert.throws(() => parseArguments(["call", "search", ...args]));
  }
});

test("nullable flags still have to match the enum", () => {
  const search = { name: "search", inputSchema: { properties: {
    sort: { type: ["string", "null"], enum: ["asc", "desc"] },
    limit: { type: "integer", nullable: true, enum: [10, null] },
  } } };
  const args = (sort, limit) => toolArguments(search, new Map([["sort", sort], ["limit", limit]]));

  assert.throws(() => args("null", "10"), /--sort expects one of/);
  assert.deepEqual(args("asc", "null"), { sort: "asc", limit: null });
  assert.deepEqual(args("desc", "10"), { sort: "desc", limit: 10 });
  assert.throws(() => args("asc", "20"), /--limit expects one of/);
});

test("ambiguous and reserved field names point users to --args", () => {
  const schema = { type: "string" };
  const colliding = { name: "test", inputSchema: { properties: {
    pageSize: schema, page_size: schema, apiKey: schema, endpoint: schema, args: schema, help: schema,
  } } };
  for (const flag of ["page-size", "api-key", "endpoint", "args", "help"]) {
    assert.throws(() => toolArguments(colliding, new Map([[flag, "value"]])), /--args/);
  }
  assert.match(callHelp(colliding), /pageSize \(via --args\)/);
  assert.throws(() => findTool([tool, tool], "search"), /Multiple tools/);
});

test("tool listing stops on invalid pages or a repeated cursor", async () => {
  const pages = ["a", "b", "a"];
  await assert.rejects(listTools(async () => ({ result: { tools: [], nextCursor: pages.shift() } })), /repeated cursor/);
  await assert.rejects(listTools(async () => ({ result: {} })), /tools array/);
  await assert.rejects(listTools(async () => ({ result: { tools: [], nextCursor: 42 } })), /Invalid/);
});
