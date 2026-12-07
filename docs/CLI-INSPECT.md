# Review an API before generating MCP tools

Use `inspect` to see what agents can call, `lint` to catch local mapping problems, and `diff` to review changes before clients upgrade. All three commands read OpenAPI 3.x JSON or YAML locally. They leave the input files untouched and make no upstream calls.

With the CLI installed, try the repository’s Notes example from the checkout root.

```sh
astrail inspect examples/openapi-to-tools/openapi.json
astrail lint examples/openapi-to-tools/openapi.json --strict
```

You can also run the checkout with `node bin/astrail.mjs` in place of `astrail` after `npm ci`. Use `--help` on each command to see its options.

## Inspect the generated tools

```sh
astrail inspect openapi.yaml --mode static
astrail inspect - --json < openapi.json
```

The report shows each route, its tool name, the local policy and any authentication requirement. Each argument lists its type, whether it is required, and where it goes in the HTTP request. For example, the generated argument `project_id` may supply the original query field `projectId`.

The JSON report contains `summary`, `tools`, `endpoints` and `warnings`. Each endpoint includes the generated `inputSchema` for nested fields, and an `arguments` list for quick lookups. Operation counts can overlap with the authentication and missing URL counts.

The default `--mode auto` uses static tools up to 30 enabled operations. Above 30, the three catalog tools expose the operations by endpoint ID. In dynamic mode the `tool` field on each endpoint gives that ID. Use `--mode static` or `--mode dynamic` to preview the corresponding generation mode.

## Lint the local contract

```sh
astrail lint openapi.yaml
astrail lint openapi.yaml --strict --json
```

Fix errors before relying on the local runtime. Examples include a duplicate operation ID, a missing required path mapping and a required header the local runtime cannot send. If every operation was disabled or skipped, lint reports an empty API.

Warnings highlight missing descriptions, unstable tool names, skipped operations and inputs that need manual review. A missing server URL is a warning because an operator can set `ASTRAIL_API_BASE_URL` at runtime. Use `--strict` to fail on warnings too. The JSON report lists each finding under `findings`, with error and warning counts in `summary`.
