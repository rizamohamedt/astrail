import { chmod, link, lstat, mkdir, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export async function projectDirectory(cwd) {
  const root = await realpath(cwd);
  const home = await realpath(homedir()).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return resolve(homedir());
  });
  if (dirname(root) === root || !relative(home, root)) throw new Error("Run agent commands in a project directory.");
  return root;
}

async function inspect(path, directory = false) {
  let info;
  try { info = await lstat(path); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink > 1) {
    throw new Error(`Expected a regular ${directory ? "directory" : "file"} without links at ${path}.`);
  }
  return info;
}

async function localDirectory(root, local) {
  const path = resolve(root, local);
  const suffix = relative(root, path);
  if (isAbsolute(suffix) || suffix.split(sep)[0] === "..") throw new Error("--local must be inside the project.");
  let current = root;
  for (const part of suffix.split(sep)) {
    current = join(current, part);
    if (!await inspect(current, true)) throw new Error(`Cannot find ${current}. Run astrail generate first.`);
  }
  if (path.includes("${") || /[\p{Cc}]/u.test(path)) throw new Error("Choose a server path without control characters or variable substitutions.");
  return path;
}

export async function localServer(root, local, override) {
  const dir = await localDirectory(root, local);
  const server = join(dir, "server.cjs");
  const manifest = join(dir, "astrail.json");
  if (!(await inspect(server))?.size || !await inspect(manifest)) {
    throw new Error(`Expected server.cjs and astrail.json in ${dir}. Run astrail generate first.`);
  }
  let data;
  try { data = JSON.parse(await readFile(manifest, "utf8")); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error(`Invalid JSON in ${manifest}. Run astrail generate to rebuild it.`);
  }
  if (data?.format !== "astrail-mcp-v1" || typeof data.name !== "string" ||
      !Array.isArray(data.tools) || !Array.isArray(data.endpoints)) {
    throw new Error(`Invalid Astrail manifest at ${manifest}. Run astrail generate to rebuild it.`);
  }
  const slug = data.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return { name: override ?? (slug || "astrail"), server };
}

export async function readConfig(path) {
  if (!await inspect(dirname(path), true)) return null;
  const info = await inspect(path);
  if (!info) return null;
  const bytes = await readFile(path);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes)) throw new Error(`Cannot edit ${path}. Expected UTF-8 text.`);
  return { text, mode: info.mode & 0o777 };
}

export async function saveConfig(path, previous, text) {
  const parent = dirname(path);
  if (!await inspect(parent, true)) await mkdir(parent, { mode: 0o700 });
  const pending = path + ".astrail.tmp";
  const mode = previous?.mode ?? 0o600;
  let handle;
  try {
    handle = await open(pending, "wx", 0o600);
  } catch (error) {
    if (error.code === "EEXIST") throw new Error(`Another edit may be in progress. Check ${pending}.`);
    throw error;
  }
  let renamed = false;
  try {
    try { await handle.writeFile(text); }
    finally { await handle.close(); }
    const actual = await readConfig(path);
    if (actual?.text !== previous?.text || actual?.mode !== previous?.mode) {
      throw new Error(`${path} changed during this edit. Review the change and try again.`);
    }
    await chmod(pending, mode);
    if (previous) {
      await rename(pending, path);
      renamed = true;
    } else {
      // A hard link creates the destination only if another writer has not won.
      await link(pending, path);
    }
  } finally {
    if (!renamed) await unlink(pending);
  }
}
