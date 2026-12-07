# Review an API before generating MCP tools

Use `inspect` to see what agents can call, `lint` to catch local mapping problems, and `diff` to review changes before clients upgrade. All three commands read OpenAPI 3.x JSON or YAML locally. They leave the input files untouched and make no upstream calls.

With the CLI installed, try the repository’s Notes example from the checkout root.

```sh
astrail inspect examples/openapi-to-tools/openapi.json
astrail lint examples/openapi-to-tools/openapi.json --strict
```

You can also run the checkout with `node bin/astrail.mjs` in place of `astrail` after `npm ci`. Use `--help` on each command to see its options.
