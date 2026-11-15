import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

export async function readProjectJson(dir, filename) {
  const path = join(dir, filename);
  let text;
  try {
    if (!(await lstat(path)).isFile()) throw new Error();
    text = await readFile(path, "utf8");
  } catch {
    throw new Error(`Cannot read ${filename}. Check the generated directory or run astrail generate.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    // SyntaxError can include a fragment of the source document.
    throw new Error(`Invalid JSON in ${filename}. Restore the file or run astrail generate again.`);
  }
}

export async function readManifest(dir) {
  const data = await readProjectJson(dir, "astrail.json");
  if (data?.format !== "astrail-mcp-v1" || typeof data.name !== "string" || !data.name.trim()
    || typeof data.version !== "string" || !data.version.trim()) {
    throw new Error("Unrecognized astrail.json. Run astrail generate to create a local project.");
  }
  if (!Array.isArray(data.tools) || !Array.isArray(data.endpoints)) {
    throw new Error("Invalid tools or endpoints in astrail.json. Check names, input schemas and policies.");
  }
  return data;
}
