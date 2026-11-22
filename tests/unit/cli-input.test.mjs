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
