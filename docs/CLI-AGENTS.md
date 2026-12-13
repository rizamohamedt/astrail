## Connect a project to a coding agent

From the project root, generate a server and preview the entry for one client. Review `server.cjs` and `astrail.json` before letting the client launch the server.

```sh
npx astrail generate openapi.json
npx astrail agent setup --client cursor --local astrail-mcp --dry-run
npx astrail agent setup --client cursor --local astrail-mcp
```

Open the project in your client and review its prompts. The client needs `node` on its path. Setup writes configuration only. It never starts the server or grants approval for operations.

### Choose the client

| `--client` | Project file | Server collection |
| --- | --- | --- |
| [`claude`](https://code.claude.com/docs/en/mcp) | `.mcp.json` | `mcpServers` |
| [`copilot`](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | `.mcp.json` | `mcpServers` |
| [`cursor`](https://cursor.com/docs/context/mcp) | `.cursor/mcp.json` | `mcpServers` |
| [`vscode`](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | `.vscode/mcp.json` | `servers` |
| [`codex`](https://developers.openai.com/codex/mcp/) | `.codex/config.toml` | `mcp_servers` |

For Copilot in VS Code, choose `copilot` for the portable format. The `vscode` option targets the legacy editor-managed format. Claude Code and Copilot share the same entry, so removing it affects both. Codex loads project settings in trusted projects.

### Name the server

Astrail converts the API title into an ID such as `notes-api`. Use `--name notes-dev` to choose a different ID and repeat it for later checks or removal.

Run the command in your project directory with the generated server inside it. Astrail skips global configuration and refuses linked paths, the filesystem root and your home directory as a project root. The server argument is an absolute path on this machine. Check the path before sharing a configuration or moving the project.

### Merge settings by hand

```sh
npx astrail agent show --client codex --local astrail-mcp
```

`show` prints a copyable JSON or TOML snippet without reading an existing client file. Use it for JSON with comments or trailing commas, a name conflict, or a Codex project with existing settings. Setup preserves unrelated entries in strict JSON files. Automated Codex edits require an empty file or an exact match for the single generated table.

### Verify a registration

```sh
npx astrail agent check --client cursor --local astrail-mcp --json
```

The check compares the expected entry with the selected file. It tests configuration only. Exit code `0` means `current`, `1` means `missing` or `conflict` and `2` indicates an input or file error. All four actions support `--json`. A successful command writes one result to stdout. Input and file errors go to stderr.

### Remove a registration

```sh
npx astrail agent remove --client cursor --local astrail-mcp --dry-run
npx astrail agent remove --client cursor --local astrail-mcp
```

Remove the entry before deleting the generated server. Astrail compares the entire entry and refuses to remove a changed command, path or extra setting. An absent entry needs no action. The client file stays in place, even if it becomes empty.

## Shell completion

Use the command for your current shell with `astrail` on your path. These scripts suggest commands, flags and common values without contacting a server or editing your startup files.

```bash
source <(astrail completion bash)
```

In Zsh, initialize completion if your shell has not already done so.

```zsh
autoload -Uz compinit && compinit -D
source <(astrail completion zsh)
```

In Fish, pipe the script into `source`.

```fish
astrail completion fish | source
```
