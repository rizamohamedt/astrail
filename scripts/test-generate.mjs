import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../.tmp/cli/bin/astrail.mjs", import.meta.url));
const notes = readFileSync(new URL("../.tmp/cli/openapi.json", import.meta.url), "utf8");
const cwd = mkdtempSync(join(tmpdir(), "astrail-generate-"));
const read = (path) => readFileSync(join(cwd, path), "utf8");
const write = (path, text) => writeFileSync(join(cwd, path), text);

function generate(args, input = "", status = 0) {
  const result = spawnSync(process.execPath, [cli, "generate", ...args, "--json"], {
    cwd, input, encoding: "utf8", timeout: 15_000, env: { HOME: cwd, USERPROFILE: cwd },
  });
  if (result.error) throw result.error;
  const { stdout, stderr } = result;
  assert.equal(result.status, status, `${args.join(" ")}\n${stderr || stdout}`);
  assert.equal(status === 2 ? stdout : stderr, "");
  return JSON.parse(status === 2 ? stderr : stdout);
}

try {
  const preview = generate(["-", "--dry-run"], notes);
  assert.equal(preview.status, "preview");
  assert.deepEqual(preview.endpoints.map((op) => op.policy), ["allow", "approval", "block"]);
  assert.equal(generate(["-", "--check"], notes, 1).status, "outdated");
  assert.match(generate(["missing.json"], "", 2).error, /missing\.json/);
  assert.match(generate(["-"], "{invalid", 2).error, /Invalid OpenAPI/);
  assert.match(generate(["-", "--mode", "unknown"], notes, 2).error, /--mode/);
  assert.match(generate(["-", "--dry-run", "--force"], notes, 2).error, /--dry-run/);
  assert.deepEqual(readdirSync(cwd), [], "Preview, check and invalid input must not write files");

  const catalog = generate(["-", "--dry-run", "--mode", "dynamic"], notes);
  assert.equal(catalog.mode, "dynamic");
  assert.ok(catalog.tools.includes("invoke_api_endpoint"));
  const spec = JSON.parse(notes);
  for (let i = 0; i < 27; i++) {
    spec.paths[`/groups/${i}`] = { get: { operationId: `getGroup${i}`, responses: { 200: { description: "Group" } } } };
  }
  assert.equal(generate(["-", "--dry-run"], JSON.stringify(spec)).mode, "static");
  spec.paths["/more"] = { get: { operationId: "more", responses: { 200: { description: "More" } } } };
  const large = JSON.stringify(spec);
  assert.deepEqual(generate(["-", "--dry-run"], large).tools, catalog.tools);
  assert.equal(generate(["-", "--dry-run", "--mode", "static"], large).tools.length, 31);

  write("api.yaml", `openapi: 3.0.3
info: { title: Notes API, version: "1.0" }
components:
  parameters:
    NoteId: { name: noteId, in: path, required: true, schema: { type: string } }
paths:
  /notes/{noteId}:
    parameters:
      - $ref: '#/components/parameters/NoteId'
    get:
      operationId: getNote
      responses: { "200": { description: Note } }
    delete:
      x-astrail-enabled: false
      responses: { "204": { description: Deleted } }
`);
  const args = ["api.yaml", "-o", "my server"];
  const result = generate(args);
  assert.equal(result.status, "generated");
  assert.deepEqual(result.tools, ["notes_get_note"]);
  assert.match(result.warnings.join(" "), /disabled.*DELETE/i);
  const manifest = JSON.parse(read("my server/astrail.json"));
  assert.deepEqual(manifest.tools[0].inputSchema.required, ["note_id"]);
  assert.equal(generate(args).status, "current");
  assert.equal(generate([...args, "--check"]).status, "current");

  // A field literally called "body" still belongs inside its containing JSON object.
  const comments = JSON.parse(notes);
  const create = comments.paths["/notes"].post;
  comments.components = { schemas: { Comment: {
    type: "object", properties: { body: { type: "string" } },
  } } };
  create.requestBody.content["application/json"].schema = { $ref: "#/components/schemas/Comment" };
  create["x-astrail-policy"] = "allow";
  comments.paths["/notes"].get.parameters = [
    { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
  ];
  generate(["-", "-o", "comments"], JSON.stringify(comments));
  const [listNotes, createNote] = JSON.parse(read("comments/astrail.json")).endpoints;
  assert.equal(listNotes.inputSchema.properties.limit.maximum, 50);
  assert.equal(createNote.policy, "approval");
  assert.equal(createNote.bodyMode, "object");
  assert.equal(createNote.bodyRequired, true);

  const original = read("my server/mcp.json");
  write("my server/mcp.json", "local edit");
  write("my server/keep.txt", "unrelated");
  const drift = generate([...args, "--check"], "", 1);
  assert.equal(drift.status, "outdated");
  assert.deepEqual(drift.changed, ["mcp.json"]);
  assert.match(generate(args, "", 2).error, /--force/);
  assert.equal(read("my server/mcp.json"), "local edit");
  assert.deepEqual(generate([...args, "--force"]).changed, ["mcp.json"]);
  assert.equal(read("my server/mcp.json"), original);
  assert.equal(read("my server/keep.txt"), "unrelated");

  write("server.cjs", "unrelated server");
  assert.match(generate(["api.yaml", "--out", ".", "--force"], "", 2).error, /overwritten/);
  assert.equal(read("server.cjs"), "unrelated server");
  write("astrail.json", notes);
  assert.match(generate(["astrail.json", "--out", ".", "--force"], "", 2).error, /input file/);
  assert.equal(read("astrail.json"), notes);
  console.log("PASS: Generator preview, mode selection, YAML, references, drift and replacement checks.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
