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
