import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";

export function projectArgs(command, args, options = {}) {
  let parsed;
  try {
    parsed = parseArgs({
      args, tokens: true, allowPositionals: command === "init",
      options: { help: { type: "boolean", short: "h" }, json: { type: "boolean" }, ...options },
    });
  } catch {
    // Never echo unknown flags or their values in diagnostic output.
    throw new Error(`Invalid arguments. Run astrail ${command} --help to see the options.`);
  }
  const seen = new Set();
  for (const token of parsed.tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new Error(`Specify --${token.name} only once.`);
    if (typeof token.value === "string" && !token.value.trim()) throw new Error(`--${token.name} needs a value.`);
    seen.add(token.name);
  }
  return { ...parsed.values, paths: parsed.positionals };
}

export async function writeNewFile(path, content) {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, { flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST" || error.code === "EISDIR") {
      throw new Error("The destination already exists. Choose another file name.");
    }
    if (error.code === "ENOTDIR") throw new Error("The parent path must be a directory.");
    throw new Error(`Could not create the file (${error.code}). Check the destination and permissions.`);
  }
}
