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

## Compare two versions

```sh
astrail diff before.yaml after.json
astrail diff before.yaml - --fail-on any --json < after.yaml
```

Put the baseline first. The comparison matches HTTP method and path. Moving a route shows up as a removal and an addition. Changes to a tool name on the same route are reported separately.

| Classification | Examples |
| --- | --- |
| `breaking` | Removed tool argument, new required field, stricter bound, newly required approval or authentication |
| `compatible` | Added endpoint, new optional field, widened enum or relaxed size limit |
| `review` | Edited description, changed default, different base URL or replaced pattern |

A change in the generated interface from static to dynamic or back is breaking. Use the same explicit `--mode` for both versions when your deployment already pins a mode. Version bumps alone and changes to the order of enum values do not count.

## Locate a finding

The `location` field starts with a route such as `POST /tickets`. A suffix such as `#/properties/rows/items/properties/title` points into that endpoint’s generated `inputSchema`. This example refers to the `title` field inside an item of the `rows` array. In field names, `~1` represents a slash and `~0` represents a tilde.

Use `astrail inspect spec.yaml --json` to match a generated field to its wire name. The locations `#/mode` and `#/paths` refer to the interface mode and the full route set. Reports use the same locations for JSON and YAML inputs.

## Set a release check

```sh
astrail diff released.yaml proposed.yaml --fail-on breaking --json > changes.json
```

Read the `summary` counts and the `changes` array even when the check exits with code 1. Each change has a classification in `severity`, a stable `code`, a `location`, and an explanation. Where applicable, `before` and `after` show the values. Additions can omit `before` and removals can omit `after`.

| Exit | Meaning |
| --- | --- |
| 0 | The report passed the selected check. |
| 1 | Lint found errors or strict-mode warnings, or the diff matched the selected threshold. |
| 2 | The command could not read or compile the input, or an option was invalid. |

Diff defaults to `--fail-on breaking`. Choose `any` for every reported change or `never` for an informational report. Input errors always exit 2. With `--json`, command errors go to stderr and completed reports go to stdout.

## Understand the scope

These checks compare the inputs and routes produced by Astrail’s local compiler. They cannot establish that an upstream API is reachable, that a real agent will choose a tool, or that response data remains compatible. A compacted body may hide deeper changes. Review its original schema separately. Some invalid documents stop compilation before lint can produce per-route findings.
