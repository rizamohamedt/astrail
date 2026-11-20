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
