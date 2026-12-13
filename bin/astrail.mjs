#!/usr/bin/env node
import pkg from "../package.json" with { type: "json" };

const [command, ...args] = process.argv.slice(2);
if (command === "generate") {
  const { generate } = await import("./lib/generate.mjs");
  await generate(args);
} else if (command === "--version" || command === "-v") {
  process.stdout.write(`${pkg.version}\n`);
} else {
  await import("./lib/hosted.mjs");
}
