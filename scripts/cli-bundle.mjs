import { build } from "esbuild";
import { isBuiltin } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));

// The CLI package and the server it writes each run without node_modules.
// Keep the upstream license text next to the code when the server is copied.
async function licenses(inputs) {
  const packages = new Set();
  for (const input of Object.keys(inputs)) {
    const folder = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (folder) packages.add(folder);
  }
  const notices = [await readFile(join(root, "LICENSE"), "utf8")];
  for (const dir of [...packages].sort()) {
    const folder = join(root, dir);
    const license = (await readdir(folder)).find((file) => /^licen[cs]e(\.(md|txt))?$/i.test(file));
    if (!license) throw new Error(`Missing license for ${dir}.`);
    const { name, version } = JSON.parse(await readFile(join(folder, "package.json"), "utf8"));
    notices.push(`${name} ${version}\n${await readFile(join(folder, license), "utf8")}`);
  }
  return notices.join("\n").split("\n").map((line) => "// " + line).join("\n");
}

export async function bundle(entry) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [`bin/runtime/${entry}`],
    bundle: true, write: false, platform: "node", target: "node22", format: "cjs",
    minify: true, metafile: true, legalComments: "eof",
    plugins: [{
      name: "offline-generation",
      setup(builder) {
        // These imports in generate-mcp.ts only serve remote loading and AI generation.
        // Tree-shake them without changing the dashboard's build.
        builder.onResolve({ filter: /^\.\/(anthropic|runtime\/network-policy)$/ }, (args) => ({
          path: resolve(args.resolveDir, args.path + ".ts"), sideEffects: false,
        }));
      },
    }],
  });
  const output = Object.values(result.metafile.outputs)[0];
  for (const dependency of output.imports) {
    if (!isBuiltin(dependency.path)) throw new Error(`Unbundled dependency: ${dependency.path}`);
  }
  return result.outputFiles[0].text + "\n" + await licenses(output.inputs) + "\n";
}
