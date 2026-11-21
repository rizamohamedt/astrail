import { clients } from "./agent-options.mjs";

const commands = {
  generate: "--out --mode --dry-run --check --force --json",
  init: "--json",
  inspect: "--mode --json",
  lint: "--strict --mode --json",
  diff: "--mode --fail-on --json",
  doctor: "--local --strict --json",
  export: "--local --format --out --json",
  test: "--local --json --fail-fast --filter --junit",
  agent: "setup show check remove --client --local --name --dry-run --json",
  completion: "bash zsh fish",
  tools: "list search describe example --local --endpoint --query --json",
  call: "--local --endpoint --args --input --input-file --dry-run",
  status: "--local --endpoint --api-key --task-token",
  connectors: "list search describe install --endpoint --query",
  resume: "--endpoint",
  mcp: "--endpoint",
  config: "--endpoint",
  login: "--endpoint --api-key --workspace",
  workspace: "list use --endpoint --api-key",
};
const choices = {
  "--client": Object.keys(clients).join(" "),
  "--mode": "auto static dynamic",
  "--fail-on": "breaking any never",
  "--format": "markdown openai anthropic gemini json csv",
};
const paths = "--out --local --input-file";
const topLevel = Object.keys(commands).join(" ") + " --version --help";

function shellCases(variable, candidates, indent, suffix = "") {
  const lines = [`${indent}case "$${variable}" in`];
  for (const [key, values] of Object.entries(candidates)) {
    lines.push(`${indent}  ${key}) candidates='${values}${suffix}' ;;`);
  }
  lines.push(indent + "esac");
  return lines.join("\n");
}

function bash() {
  return `_astrail() {
  local current="\${COMP_WORDS[COMP_CWORD]}" previous="\${COMP_WORDS[COMP_CWORD-1]}"
  local command="\${COMP_WORDS[1]}" candidates item
  COMPREPLY=()
  if (( COMP_CWORD == 1 )); then
    candidates='${topLevel}'
  else
    case "$previous" in ${paths.split(" ").join("|")}) return 0 ;; esac
${shellCases("command", commands, "    ", " --help")}
${shellCases("previous", choices, "    ")}
  fi
  while IFS= read -r item; do COMPREPLY+=("$item"); done < <(compgen -W "$candidates" -- "$current")
}
complete -o default -F _astrail astrail
`;
}

function zsh() {
  return `_astrail() {
  local command="$words[2]" previous="$words[CURRENT-1]" candidates
  if (( CURRENT == 2 )); then
    candidates='${topLevel}'
  else
    case "$previous" in ${paths.split(" ").join("|")}) _files; return ;; esac
${shellCases("command", commands, "    ", " --help")}
${shellCases("previous", choices, "    ")}
  fi
  compadd -- \${=candidates} || _files
}
compdef _astrail astrail
`;
}

function fish() {
  const lines = [
    `complete -c astrail -f -n __fish_use_subcommand -a '${Object.keys(commands).join(" ")}'`,
    "complete -c astrail -l help",
    "complete -c astrail -n __fish_use_subcommand -l version",
  ];
  for (const [command, values] of Object.entries(commands)) {
    const base = `complete -c astrail -n '__fish_seen_subcommand_from ${command}'`;
    for (const value of values.split(" ")) {
      if (!value.startsWith("--")) lines.push(`${base} -f -a ${value}`);
      else {
        const options = choices[value] ? ` -x -a '${choices[value]}'` : paths.split(" ").includes(value) ? " -r -F" : "";
        lines.push(`${base} -l ${value.slice(2)}${options}`);
      }
    }
  }
  return lines.join("\n") + "\n";
}

export function completionScript(args) {
  const [shell] = args;
  if (!args.length || ["--help", "-h"].includes(shell)) {
    return "Usage: astrail completion bash|zsh|fish\nPrint the completion script for your shell.\n";
  }
  const scripts = { bash, zsh, fish };
  if (args.length !== 1 || !Object.hasOwn(scripts, shell)) throw new Error("Choose one shell from bash, zsh or fish.");
  return scripts[shell]();
}

export function runCompletion(args) {
  process.stdout.write(completionScript(args));
}
