# Run a Melon agent

[Start the dashboard](#dashboard) for all hosted agents. Ad Destination Audit also supports CLI and MCP.

## Setup prompt for Claude or Codex

```text
Help me run [agent or task] from https://github.com/Patrick3131/melon-agents.
Read deployment/GETTING_STARTED.md and the matching README. Confirm the
agent and mode (CLI, MCP or dashboard). Install only required dependencies.
Use source if unpublished. Keep secrets out of chat and Git. Try an offline
demo first. Ask before paid calls, live audits or deployment. Verify the
example and show me how to use my data and stop the service.
```

## Install one agent

Use Node.js 24.22.1+, npm 11+ and a POSIX shell. Substitute the agent ID. Skip cloning if already in the repository.

```sh
AGENT=ad-destination-audit
git clone https://github.com/Patrick3131/melon-agents.git
cd melon-agents
npm ci
npm run build -w "@melon/$AGENT"
project=$(mktemp -d)
archive=$(npm pack "./agents/$AGENT/dist/standalone" --silent --pack-destination "$project")
cd "$project"
npm init -y
npm install "./$archive"
```

For published agents, install with `npm install "@melon/$AGENT"` instead.

## CLI and model access

Run `./node_modules/.bin/"$AGENT" --help` in the installation directory. Where available, `--demo` runs offline and `--example` uses a potentially billable model.

Export `AI_GATEWAY_API_KEY` or configure all three variables below.

```sh
export OPENAI_COMPATIBLE_BASE_URL="https://your-provider.example/v1"
export OPENAI_COMPATIBLE_MODEL="your-tool-calling-model"
export OPENAI_COMPATIBLE_API_KEY="your-local-key"
```

Check the agent README for additional credentials. For DeepSeek V4.1 Flash on OpenCode Go set `OPENAI_COMPATIBLE_CONTEXT_WINDOW=256000`. Each coordinator and specialist, including the audit investigator, gets its own window. Use a value supported by your endpoint. Compatible endpoints default to 64,000 when unset. Gateway models use Eve’s own metadata. Eve handles compaction.

## Connect an MCP client

For agents supporting `serve`, generate a token with `openssl rand -hex 32`. Set the agent README's token variable and the client's bearer secret to this value. Keep the server local. Token holders can use your provider accounts.

Run `./node_modules/.bin/"$AGENT" serve`. Connect via Streamable HTTP at `http://127.0.0.1:3000/eve/v1/mcp`. Verify [Eve tools](https://eve.dev/docs/channels/mcp) `agent_start` and `agent_get`. Check tokens on 401. For port conflicts change `PORT` and the client URL. Stop with Ctrl+C.

## Dashboard

Copy [deployment/.env.example](https://github.com/Patrick3131/melon-agents/blob/main/deployment/.env.example) to private `deployment/.env` and add credentials.

```sh
cd deployment
docker compose up --build
```

With a root `.env`, use `docker compose --env-file ../.env up --build` instead. Open [localhost:3000](http://localhost:3000). Choose **Chats** for Brand Partnerships or **New run → Load example → Start run** for an audit.

Check **Overview** for results, **Execution** for agents and **Activity** for calls. **Resume** keeps saved results. **Start over** creates a run. Both may incur charges.

Let runs finish before upgrades. Stop with `docker compose down` and retain the volume. Optional `WORKFLOW_POSTGRES_URL` requires table creation privileges. Rebuild after switching storage. Histories stay separate.

For development on a trusted single-user machine, use a root `.env`, run `npm ci` then `npm run dev` and open [localhost:3210](http://localhost:3210).

## Hosting on Vercel

See [Eve's Vercel deployment guide](https://eve.dev/docs/guides/deployment/vercel). We verify agents locally. Before deploying, check [persistent storage](https://vercel.com/docs/vercel-blob/private-storage) for local files and [function duration limits](https://vercel.com/docs/functions/configuring-functions/duration) for long steps.

## Workspace access

Open **Chats → Workspace** for shared notes, **Runs → Files** for one turn’s activity or **Agents → Workspace** for all authorized collections. Anyone reaching the trusted dashboard can read and edit exposed documents.

When a collection opens, missing starter files are added if space permits. Edit `AGENTS.md` for suggested paths and `CONTEXT.md` for a short index of public notes and open questions. Neither file grants permissions.

- **Development** shows one **Shared Slack files** collection on a trusted local machine with one approved Slack member. DMs and approved channels can read and write the same team notes.
- **Compose** exposes dashboard chats and runs only, binds to loopback and keeps the backend private. Authenticate the entire dashboard before remote access. Never expose the backend. Other deployments require trusted workbench mode for document access.

Search opens matching folders. Toggle Markdown source with the code icon or edit with the pencil. Select the version number to compare or restore an earlier revision. Direct reads appear when content matches a revision. Shell reads can go unrecorded. On conflicts, preserve your draft and merge against the latest version. Agent conflicts go under `conflicts/`.

Limit each collection to 250 files and 8 MiB total, with up to 1 MiB per UTF-8 file.

See the [runtime guide](https://github.com/Patrick3131/melon-agents/blob/main/deployment/EVE_RUNTIME.md) for rollback and verification.
