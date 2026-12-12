## Connect a project to a coding agent

From the project root, generate a server and preview the entry for one client. Review `server.cjs` and `astrail.json` before letting the client launch the server.

```sh
npx astrail generate openapi.json
npx astrail agent setup --client cursor --local astrail-mcp --dry-run
npx astrail agent setup --client cursor --local astrail-mcp
```

Open the project in your client and review its prompts. The client needs `node` on its path. Setup writes configuration only. It never starts the server or grants approval for operations.
