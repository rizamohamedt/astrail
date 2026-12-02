## Start and check a local project

With `astrail-cli` installed in your project, run these commands from an empty directory in the project.

```sh
npx astrail init
npx astrail generate openapi.json
npx astrail doctor --local astrail-mcp
```

The starter describes a Notes API on `http://127.0.0.1:3000`. You can inspect the generated tools without running that API. Before making a real call, update the server URL and routes to match a running service and regenerate the project.

### Choose a starter file

```sh
npx astrail init specs/notes.yaml --json
npx astrail generate specs/notes.yaml --dry-run
```

`init` creates missing parent directories. It writes JSON by default to `openapi.json` and accepts `.json`, `.yaml` or `.yml` for a custom path. Existing files stay untouched. The JSON receipt includes `file`, `format` and a `next` array of arguments for a preview.

### Diagnose a local server

```sh
npx astrail doctor
npx astrail doctor --local astrail-mcp --strict --json
```

`doctor` checks the Node runtime, tool mappings, endpoint policies, server URLs and approval settings. It verifies that `server.cjs` exists and has content and that `mcp.json` points to the correct absolute path. All checks run offline. No server starts and no endpoint receives a request.

Without `--local`, the command looks for `./astrail-mcp` and checks the syntax of `ASTRAIL_MCP_ENDPOINT` if set. It skips a missing default directory. Use `--local DIR` to require a specific project and ignore hosted settings. Reports omit URL values, credentials and file contents.

### Act on a diagnostic

| Check | Action |
| --- | --- |
| `client` | If you moved the project, back up manual edits, rerun generation with the original options and `--force`, then update your MCP client. |
| `base` | Supply a plain HTTP or HTTPS URL in `ASTRAIL_API_BASE_URL` for relative or templated server URLs. The override applies to every operation. |
| `approvals` | Review the endpoint names in `ASTRAIL_APPROVED_TOOLS`. A blocked operation stays blocked. |
| `auth` | Use a hosted deployment for operations that require credentials. |
| `parameters` | Review header and cookie inputs. Local calls support path, query and JSON body arguments. |

The JSON report contains `ok`, `strict` and `checks`. Each check has an `id`, `status` and `detail`. A failed check exits 1. Warnings also exit 1 with `--strict`. Invalid command arguments exit 2.

### Export the operation reference

```sh
npx astrail export --local astrail-mcp --format markdown -o docs/notes.md
npx astrail export --local astrail-mcp --format csv -o reports/operations.csv
npx astrail export --local astrail-mcp --format json
```

Each export reads `astrail.json`. Markdown includes argument tables, access policies and authentication requirements. CSV gives one row per operation. JSON includes the exposed tools and the full list of endpoint schemas. Exports omit server URL fields and internal routing annotations. Review your own descriptions, schema examples and defaults before sharing them.

### Export function declarations

```sh
npx astrail export --local astrail-mcp --format openai -o tools.json
```

| Format | Output |
| --- | --- |
| `openai` | A Chat Completions tool array with nested `function` definitions |
| `anthropic` | A Messages tool array with `input_schema` on each definition |
| `gemini` | A tool array with `functionDeclarations` using `parametersJsonSchema` |

These formats describe the tools the generated server exposes. In dynamic mode this means three catalog tools. For an individual function per operation, generate with `--mode static` first. Your application still needs to handle tool calls. Check the provider’s supported schema features before sending a large or complex specification.

### Send exports to files or pipelines

Omit `--out` or pass `-o -` to write to stdout. For a file, `--out` creates missing parent directories and refuses to replace an existing destination.

With `--json`, file writes return a receipt on stdout. Markdown and CSV sent to stdout become a JSON object with `format` and `content`. JSON catalogs and function arrays retain their original shape. Command errors go to stderr and exit 2.
