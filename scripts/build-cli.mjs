import { chmod, copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bundle, root } from "./cli-bundle.mjs";

const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const release = join(root, ".tmp", "cli");
const { version, engines, license, bin } = pkg;
const manifest = {
  name: "astrail-cli",
  version, engines, license, bin,
  description: "Generate a standalone MCP server from an OpenAPI file and call Astrail tools from a terminal.",
  homepage: "https://www.astrail.dev/",
  repository: { type: "git", url: "git+https://github.com/rizamohamedt/astrail.git" },
  files: ["bin", "LICENSE", "NOTICE", "README.md", "openapi.json", "contracts.json"],
  keywords: ["openapi", "mcp", "cli", "ai-agents"],
};

const guides = await Promise.all(["CLI", "CLI-PROJECT", "CLI-INSPECT", "CLI-AGENTS"].map(
  name => readFile(join(root, "docs", name + ".md"), "utf8"),
));
const [compiler, server, operations] = await Promise.all([bundle("compiler.ts"), bundle("server.mjs"), bundle("operations.mjs")]);
await rm(release, { recursive: true, force: true });
await mkdir(join(release, "bin/lib"), { recursive: true });
await mkdir(join(release, "bin/runtime"));
const copy = (from, to = from) => copyFile(join(root, from), join(release, to));
for (const file of await readdir(join(root, "bin/lib"))) {
  if (file.endsWith(".mjs")) await copy("bin/lib/" + file);
}
await Promise.all([
  copy("bin/astrail.mjs"), copy("LICENSE"), copy("NOTICE"),
  writeFile(join(release, "README.md"), guides.join("\n")),
  copy("examples/openapi-to-tools/openapi.json", "openapi.json"),
  copy("examples/openapi-to-tools/contracts.json", "contracts.json"),
  writeFile(join(release, "package.json"), JSON.stringify(manifest, null, 2) + "\n"),
  writeFile(join(release, "bin/runtime/compiler.cjs"), compiler),
  writeFile(join(release, "bin/runtime/server.cjs"), server),
  writeFile(join(release, "bin/runtime/operations.cjs"), operations),
]);
await chmod(join(release, bin.astrail), 0o755);
console.log(`Built ${manifest.name}@${version} in .tmp/cli`);
