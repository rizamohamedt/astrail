import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { agentHelp, clients, parseAgentArgs } from "./agent-options.mjs";
import { localServer, projectDirectory, readConfig, saveConfig } from "./agent-files.mjs";
import { planConfig, serverSnippet } from "./agent-config.mjs";

export async function manageAgent(options, cwd) {
  const { action, client, local } = options;
  const root = await projectDirectory(cwd);
  const { name, server } = await localServer(root, local, options.name);
  const { file } = clients[client];
  const path = join(root, file);
  const snippet = serverSnippet(client, name, server);
  const result = { action, client, name, file };
  if (action === "show") return { ...result, status: "snippet", snippet };

  const current = await readConfig(path);
  const remove = action === "remove";
  const { state, next } = planConfig(current?.text ?? "", client, name, snippet, remove);
  if (action === "check") return { ...result, status: state };
  if (state === "conflict") {
    throw new Error(`Existing settings in ${file} differ. Run astrail agent show and merge the entry manually.`);
  }
  if (state === (remove ? "missing" : "current")) return { ...result, status: state };
  if (options["dry-run"]) return { ...result, status: remove ? "would-remove" : "would-add", snippet };
  await saveConfig(path, current, next);
  return { ...result, status: remove ? "removed" : "added" };
}

export function formatAgent(result) {
  const { action, name, file, status, snippet } = result;
  const preview = typeof snippet === "string" ? snippet : snippet ? JSON.stringify(snippet, null, 2) + "\n" : "";
  if (action === "show") return preview;
  const messages = {
    added: "Added", removed: "Removed", current: "Already configured",
    missing: "Missing", conflict: "Configuration differs",
    "would-add": "Would add", "would-remove": "Would remove",
  };
  let output = `${messages[status]} · ${name} · ${file}\n`;
  if (snippet) output += preview;
  if (status === "conflict") output += "Run astrail agent show with the same options and compare the entry manually.\n";
  if (status === "missing" && action === "check") output += "Run astrail agent setup with the same options.\n";
  return output;
}

export async function runAgent(args) {
  const options = parseAgentArgs(args);
  if (options.help) return process.stdout.write(agentHelp);
  const result = await manageAgent(options, process.cwd());
  process.stdout.write(options.json ? JSON.stringify(result, null, 2) + "\n" : stripVTControlCharacters(formatAgent(result)));
  if (result.action === "check" && result.status !== "current") process.exitCode = 1;
}
