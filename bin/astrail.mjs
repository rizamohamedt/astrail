#!/usr/bin/env node
import { stripVTControlCharacters } from "node:util";
import pkg from "../package.json" with { type: "json" };

const argv = process.argv.slice(2);
const commands = {
  generate: async () => (await import("./lib/generate.mjs")).generate(args),
  init: async () => (await import("./lib/init.mjs")).runInit(args),
  inspect: async () => (await import("./lib/inspect.mjs")).runInspect(args),
  lint: async () => (await import("./lib/inspect.mjs")).runLint(args),
  diff: async () => (await import("./lib/inspect.mjs")).runDiff(args),
  doctor: async () => (await import("./lib/doctor.mjs")).runDoctor(args),
  test: async () => (await import("./lib/contracts.mjs")).runTest(args),
  export: async () => (await import("./lib/export.mjs")).runExport(args),
  agent: async () => (await import("./lib/agent.mjs")).runAgent(args),
  completion: async () => (await import("./lib/completion.mjs")).runCompletion(args),
};

const [command, ...args] = argv[0] === "help" && Object.hasOwn(commands, argv[1])
  ? [argv[1], "--help"]
  : argv;

if (Object.hasOwn(commands, command)) {
  try {
    await commands[command]();
  } catch (error) {
    const message = stripVTControlCharacters(error.message);
    const output = args.includes("--json")
      ? JSON.stringify({ error: message })
      : `astrail ${command}: ${message}\nRun astrail ${command} --help for usage.`;
    process.stderr.write(output + "\n");
    process.exitCode = 2;
  }
} else if (command === "--version" || command === "-v") {
  process.stdout.write(`${pkg.version}\n`);
} else {
  await import("./lib/hosted.mjs");
}
