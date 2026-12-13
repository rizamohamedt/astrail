# Astrail CLI

Generate a local MCP server from an OpenAPI 3.x file. You can inspect the tools, try a call, and connect an MCP client without setting up the dashboard.

## Install

Use Node.js 22.18 or newer. With your own OpenAPI 3.x file, run the standalone CLI directly.

```sh
npx astrail-cli generate openapi.json
```

For repeat use, install the package in your project. Try the included Notes example without making any API requests.

```sh
npm install --save-dev astrail-cli
npx astrail --version
npx astrail generate node_modules/astrail-cli/openapi.json --dry-run
```

The package is `astrail-cli` and its executable is `astrail`. An unrelated project owns the npm package named `astrail`. Use the shorter `npx astrail` command only after installing this CLI locally or running `npm ci` in the Astrail source checkout.

To build a standalone package from source, run `npm run pack:cli` after `npm ci`. Install the resulting `.tgz` from `.tmp/` using `npm install --save-dev <path-to-tarball>`.

## Try the whole workflow offline

Start in an empty project with `astrail-cli` installed as a development dependency. The starter spec and the example test suite use the same tool names.

```sh
npx astrail init
npx astrail inspect openapi.json
npx astrail lint openapi.json --strict
npx astrail generate openapi.json
npx astrail doctor --local astrail-mcp
npx astrail test node_modules/astrail-cli/contracts.json
```

Use `npx astrail help COMMAND` for command-specific help. For example, `npx astrail help diff` explains how to fail a build when the generated tool interface changes.

## Generate and connect

```sh
npx astrail generate openapi.json --dry-run
npx astrail generate openapi.json
npx astrail tools list --local astrail-mcp
```

No spec upload, model call or upstream request occurs during generation. The sample Notes API uses a fictional host. Use your own spec or a local API to test real calls.

| Output | Purpose |
| --- | --- |
| `astrail-mcp/astrail.json` | Review the operation map, server URLs, schemas and policies here. |
| `astrail-mcp/server.cjs` | A standalone Node.js MCP server. Keep it next to the manifest. It communicates over standard input and output. |
| `astrail-mcp/mcp.json` | Copy its `mcpServers` entry into a compatible client. The server path is absolute. Regenerate it after moving the directory. |

For a client with a command field, use `node` and pass the absolute path to `server.cjs` as its single argument. The client launches the process and sends MCP requests. Starting the server in a terminal leaves it waiting for input.

### Options

| Option | Behavior |
| --- | --- |
| `-o, --out DIR` | Choose an output directory. The default is `astrail-mcp`. |
| `--mode auto` | Generate a tool per operation through 30 enabled operations. Above that, expose a searchable catalog. |
| `--mode static` | Always expose one tool per operation. |
| `--mode dynamic` | Expose `list_api_endpoints`, `get_api_endpoint_schema` and `invoke_api_endpoint`. Use the returned `next_offset` as `offset` to page through the catalog. |
| `--dry-run` | Preview names and policies without writing to disk. |
| `--check` | Compare the three local files with the expected output without writing. Exit 1 for missing or outdated files. |
| `--force` | Replace changed generated files in an existing Astrail directory. Back up manual edits first. Unrelated files are preserved. |
| `--json` | Write a JSON result to stdout. Input and generation errors go to stderr as JSON with exit code 2. |

Repeated generation with the same inputs and CLI build leaves matching files alone. Choose only one of `--dry-run`, `--check` and `--force`. For stdin, supply a dash in place of the file.

```sh
npx astrail generate - --dry-run --json < api.yaml
npx astrail generate api.yaml -o ./tickets --mode dynamic
npx astrail call list_api_endpoints --local ./tickets --query ticket --limit 5
npx astrail generate api.yaml -o ./tickets --mode dynamic --check
```

### Calling tools

```sh
npx astrail status --local astrail-mcp
npx astrail tools search --local astrail-mcp --query notes
npx astrail call notes_create_note --local astrail-mcp --help
```

To try a read against your own Notes API, point the server at its base URL.

```sh
ASTRAIL_API_BASE_URL=http://127.0.0.1:3000 npx astrail call notes_list_notes --local astrail-mcp
```

Use `call TOOL --help` for a tool's fields. Camel case and underscores become hyphenated flags. For example, `pageSize` becomes `--page-size 5`. Give booleans an explicit `true` or `false`. Pass arrays and objects as JSON. Alternatively, supply all fields together with `--args '{"pageSize":5}'`. Use this form for names that collide with CLI options. A failed tool result with `isError: true` remains on stdout and sets exit code 1.

### Preview a tool call

```sh
npx astrail tools example notes_create_note --local astrail-mcp > input.json
npx astrail call notes_create_note --local astrail-mcp --input-file input.json --dry-run
```

`tools example` prints a starter object for required arguments. Add `--all` to include optional fields. Edit these placeholders to match your data. The generator uses declared constants and enum members where available. Complex patterns, unions and relationships between fields can still require manual edits.

Supply one input source per call. Choose typed fields, inline JSON via `--args` or `--input`, a file via `--input-file PATH`, or standard input via `--input-file -`. File and standard input accept a UTF-8 JSON object up to 4 MiB. Use the whole object for fields named `input`, `input_file` or `dry_run`.

Local previews check arguments against the generated schema and report the mapped operation, policy and authentication requirement. A blocked operation can still be previewed. Hosted previews use tool discovery to check the advertised input schema. Neither preview invokes a tool. Remove `--dry-run` only when ready to make a real call.

### Test tool contracts

Write a JSON suite to check what agents can call after each change to your spec.

```json
{
  "cases": [
    {
      "name": "creating a note needs approval",
      "tool": "notes_create_note",
      "arguments": { "title": "First draft" },
      "expect": { "method": "POST", "path": "/notes", "policy": "approval" }
    },
    {
      "name": "a title is required",
      "tool": "notes_create_note",
      "expect": { "valid": false }
    }
  ]
}
```

```sh
npx astrail test contracts.json --local astrail-mcp
npx astrail test contracts.json --filter note --fail-fast --json
npx astrail test contracts.json --junit > results.xml
```

Each case needs a unique name, a tool and at least one expectation. Cases expect valid arguments by default. A negative case with `"valid": false` succeeds only on an argument validation error. A missing tool always fails. Other assertions include `kind` (`operation` or `catalog`), `endpoint`, `requiresAuth`, `method`, `path` and `policy`. In dynamic mode use `invoke_api_endpoint` with `endpoint_id` and `arguments` inside the case arguments.

The runner reads the manifest without launching the server or calling the API. It returns 0 for a passing suite, 1 for failed assertions and 2 for invalid input. Use `-` in place of the file to pipe a JSON suite to stdin.

### Local runtime limits

- Use a single OpenAPI 3.x document. The local server handles GET, POST, PUT, PATCH and DELETE with path, query and JSON body arguments. Bundle external references first. Unsupported body formats and disabled operations are skipped with a warning. Custom cookie and header arguments are unsupported.
- Check the server URLs before calling tools. `ASTRAIL_API_BASE_URL` overrides the spec for every operation. Use it for relative or templated server URLs. The server uses a 15-second request deadline and a 4 MiB response limit.
- Reads default to allowed, writes to approval, and deletes to blocked. The `x-astrail-policy` extension can specify `allow`, `approval` or `block`. A blocked operation never runs. The local runtime also requires explicit operator approval for every non-GET request, including those marked `allow`.
- To preapprove specific operations, set `ASTRAIL_APPROVED_TOOLS` to a comma-separated list of exact endpoint tool names in the server process environment. Restart the process to apply changes. Approval lasts for that process. In dynamic mode use the endpoint ID, never the name of the catalog tool.
- Authenticated operations require a configured Astrail deployment. The standalone server does not use hosted credentials, handle OAuth or provide the hosted approval inbox.

## Hosted endpoints

```sh
export ASTRAIL_MCP_ENDPOINT='https://YOUR_HOST/api/mcp/YOUR_SERVER_ID'
export ASTRAIL_API_KEY='YOUR_API_KEY'
npx astrail status
npx astrail tools list
npx astrail tools describe TOOL_NAME
npx astrail call TOOL_NAME --help
npx astrail call TOOL_NAME --args '{"name":"example"}'
```

Tool discovery follows each page of the catalog. Lists and searches show compact rows in a terminal. Pipe the output or use `tools list --json` for the full schemas. Local commands with `--local DIR` ignore the saved endpoint and reject hosted options.

`login --endpoint URL --api-key KEY --workspace NAME` saves a plaintext API key in `$XDG_CONFIG_HOME/astrail/config.json` or `~/.config/astrail/config.json` with file mode 0600 on systems that support Unix permissions. Environment variables and flags override saved values. `workspace use NAME` changes only the stored label.

## Hosted stdio bridge

Run `npx astrail mcp` to relay one JSON-RPC message per line to an Astrail endpoint. The bridge preserves request IDs and upstream error codes, accepts JSON or SSE responses, and reuses the initialization session and negotiated protocol version. It processes requests sequentially with a 30-second deadline. For concurrent calls, server-initiated requests, independent GET event streams or automatic reconnection, use a full MCP client.

## Tests

From a source checkout, `npm run test:cli` builds the package, verifies generation, installs a packed tarball offline and calls generated servers through an MCP client against a local HTTP fixture. `npm run smoke:cli` covers the hosted CLI with a separate local fixture.
