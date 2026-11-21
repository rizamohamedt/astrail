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
