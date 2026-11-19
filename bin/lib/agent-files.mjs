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
