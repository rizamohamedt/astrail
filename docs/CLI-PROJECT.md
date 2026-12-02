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
