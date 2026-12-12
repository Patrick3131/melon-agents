# Melon Agents

Run self-hosted agents from the dashboard or install a single agent in your own project.

| Agent | Input | Result |
| --- | --- | --- |
| [Ad destination audit](agents/ad-destination-audit/README.md) | Advertiser domains | Broken landing pages, offer mismatches and evidence for each ad |

[**Get started**](GETTING_STARTED.md) · [Copy a Claude or Codex setup prompt](GETTING_STARTED.md#setup-prompt-for-claude-or-codex) · [Local MCP](GETTING_STARTED.md#connect-an-mcp-client) · [Vercel hosting requirements](GETTING_STARTED.md#hosting-on-vercel)

## Run locally with npm

Set up a [model](#llm-provider) in a local `.env` file. Copy [.env.example](.env.example) if you need a starting point. After installing dependencies with `npm ci`, start both services.

```sh
npm run dev
```

The backend watcher builds the workflow bundle before starting Eve and rebuilds it after source changes. Open [the local dashboard](http://localhost:3210) and choose **New run → Load example → Start run**. Press Ctrl+C to stop both services.

## Self-host with Docker Compose

Configure a model in the root `.env` and run `docker compose up --build` from the repository root. Open the dashboard, choose **New run → Load example → Start run**, and inspect Results and Activity. The example gives the model local page observations. For live audits, enter one or more advertiser domains. [Local dashboard](http://localhost:3000) · [Agent guide](agents/ad-destination-audit/README.md)

The default deployment binds the dashboard to loopback and assumes one trusted operator. The backend is reachable on the internal Compose network. Place authenticated access in front of the dashboard before sharing it. To change the host port, set `DASHBOARD_PORT` in your shell or copy the commented settings from [.env.example](.env.example).

## Audit advertiser domains

Open **New run → Ad destination audit**, enter one or more advertiser domains and start the run. The audit follows ad-library pagination and groups active ads by destination URL. It compares each advertised offer with the landing page and returns structured findings with its evidence.

Choose each provider independently in the root `.env`, then recreate the backend.

| What the audit needs | Setting | Providers |
| --- | --- | --- |
| Ads and their exact click URLs | `AD_LIBRARY_PROVIDER` | `melon-data` uses the published SDK and `DISCOVERY_BASE_URL`. `adyntel` calls Adyntel's MCP server with `ADYNTEL_EMAIL` and `ADYNTEL_API_KEY`. |
| A fresh browser observation of a destination | `WEB_TOOLS_PROVIDER` | `melon-data` uses the Melon crawl tools and `CRAWL4AI_BASE_URL` with an optional `CRAWL4AI_API_TOKEN`. `firecrawl` uses the Firecrawl MCP scrape tool with `FIRECRAWL_API_KEY`. |

Both settings default to `melon-data`. The Melon providers require access to your own service endpoints. If you have no access to those services, configure Adyntel and Firecrawl. [Provider setup](packages/tool-providers/README.md) · [Audit inputs and evidence](agents/ad-destination-audit/README.md) · [Environment example](.env.example)

## LLM provider

The audit needs a tool-calling model. Supply `AI_GATEWAY_API_KEY` for the default Vercel AI Gateway model, or set `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_MODEL`, and `OPENAI_COMPATIBLE_API_KEY` in the root `.env`. The example settings show OpenCode Go. Restart the backend to apply changes.

## Storage

A single Eve process uses its local Workflow World and the volume mounted at `.eve/.workflow-data`. The run index lives on the same volume. Use `docker compose down` to stop and `docker compose up -d` to resume. Preserve the volume across replacements. Back up the full volume with the backend stopped.

To use existing PostgreSQL, provide `WORKFLOW_POSTGRES_URL` in your shell or local `.env`, then run:

```sh
docker compose -f compose.yaml -f compose.postgres.yaml up --build
```

Use a database hostname reachable from the backend container and a role allowed to bootstrap the Workflow schema and create tables. The optional build selects the Postgres World. Its entrypoint bootstraps the pinned adapter before serving. The database stores both the durable workflow and its workbench index. Back it up using your PostgreSQL backup process. Selecting another world starts a separate history. Restore a backup into the same mode to recover its runs.

## Develop

Run `npx turbo run lint typecheck test` at the root. Use `--filter=@melon/ad-destination-audit` for focused checks. Tests run without provider credentials. Keep local credentials, audit reports and screenshot evidence out of pull requests.

## Standalone npm agent

The ad destination audit also runs from its own npm package. Its CLI takes a JSON file of advertiser domains or runs a bundled example. The package includes an Eve agent root, the audit tool and shared Melon runtime code. See the [standalone install and local tarball instructions](agents/ad-destination-audit/README.md#run-the-standalone-package).

## Release one agent

Build from the agent workspace with `npm run build -w @melon/ad-destination-audit`. The shared [packager](scripts/package-agent.mjs) bundles workspace dependencies, emits declarations and includes the optional dashboard. Verify the tarball in a clean project with `npm run verify:agent -- ad-destination-audit`. The release workflow checks agents changed since the selected Git ref and publishes only when explicitly requested. Bump each changed agent’s package version before publishing.

## Add an agent

1. Create an npm workspace under `agents/<id>/` with a unique package name and kebab-case agent ID. Its README should explain who uses it, how to run an example, what the output means, and which external services it needs. Keep sample inputs and expected results in `examples/` and regression tests in `tests/`. [Ad audit example](agents/ad-destination-audit)
2. Export `definition.ts` as the package entry point. Use `defineAgent` from `@melon/agent-contract` to declare metadata, input and output schemas, and an example. For a structured model response, supply `meta.instructions` and optional tools. For custom logic, supply `run`. Add `prepare` and `finish` together only for batches. Keep each operation safe to retry. For an independently installable Eve agent, put base instructions in `agent/instructions.md`, tool entries in `agent/tools/`, and shared agent logic in `agent/lib/`. Have the CLI and dashboard reuse that logic. Place Zod schemas for inputs, shared findings and results in `contracts/`, and import them wherever the agent or its workflows consume those shapes.
3. Import the shared ad-library or web capability from `@melon/tool-providers` when an agent needs external tools. Keep provider implementations in `packages/tool-providers/src/providers/<provider>/`. Keep checks specific to one agent beside that agent. [Provider layout](packages/tool-providers/README.md)
4. For a separately launchable workflow, add `workflows/<id>.ts` beside `agent/` and expose it through a package subpath. Use `node ../../scripts/package-agent.mjs` as the workspace build command, with the CLI in `bin/<id>.ts` and Eve cases in `evals/`. Register each enabled definition by its package import in [agents.config.ts](agents.config.ts). Add the workspace dependency to [the backend manifest](apps/backend/package.json), run `npm install` and rebuild. The dashboard reads the catalog over HTTP.
5. To provide a custom result view, export a browser component from your agent’s `./dashboard` subpath and register it by definition ID in [agent-views.config.ts](agent-views.config.ts). Add its package to the dashboard dependencies. The component receives the saved result and a helper for rendering nested details. Agents without a registered view use the shared JSON inspector. [Audit view example](agents/ad-destination-audit/dashboard/index.tsx)

The agent owns the workflow. Optional phase labels in the definition and task titles and descriptions from the agent help Activity explain the work. The dashboard reads events, groups model requests with their tools, and displays usage when available. It also supports runs without phases or tasks. Keep domain-specific results in the agent package.

The Eve host registers SDK tools under `apps/backend/agent/tools/` and remote MCP servers under `apps/backend/agent/connections/`. Both read the shared provider selection. [Eve agent file conventions](https://github.com/vercel/eve/blob/main/docs/reference/agent-files.md)

Run links resolve by ID. Run inputs, results and version refer to that historical execution. Definitions describe the currently enabled build. Preserve compatible agent versions for in-flight runs and finish active jobs before upgrading Eve.

An agent can call the run context's `report(key, title, data)` to attach a tool observation or model usage to its current step. Use a stable key within the item so replay preserves one activity entry. Store only operator-facing evidence.

## Reuse the dashboard
The shared [dashboard package](packages/dashboard/README.md) provides the workbench and an Eve session chat. The dashboard host imports its optional agent views from the root configuration. Separate services can install the package and supply their own connection and views.


## License

[Apache License 2.0](LICENSE). The dashboard’s Shimmer component retains its [MIT license](packages/dashboard/components/ui/beautiful-ui.LICENSE).
