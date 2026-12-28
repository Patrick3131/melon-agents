# Run a Melon agent

[Start the dashboard](#dashboard) to inspect hosted agents. Ad Destination Audit also supports CLI and MCP. Brand Partnerships supports dashboard chat and [Slack](../agents/brand-partner/OPERATIONS.md).

[Competitor Ad Monitor](../agents/competitor-ad-monitor/OPERATIONS.md) checks Meta and LinkedIn ads through `DISCOVERY_BASE_URL`. Start in dashboard chat with your buyer profile and market. Configure Slack for daily delivery.

[LinkedIn Competitor Tracker](../agents/linkedin-competitor-tracker/OPERATIONS.md) runs in dashboard chat and Slack. Configure a model and `MONID_API_KEY` in the private root `.env` for live checks. For scheduled delivery, follow the Slack setup instructions. Collection can incur charges. The standalone CLI and MCP instructions below apply only to agents with a standalone package.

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

Stop with `docker compose down` and retain the volume. Optional `WORKFLOW_POSTGRES_URL` requires table creation privileges. Local and PostgreSQL histories are separate.

For development on a trusted single-user machine, use a root `.env`, run `npm ci` then `npm run dev` and open [localhost:3210](http://localhost:3210).

## Hosting on Vercel

See [Eve's Vercel deployment guide](https://eve.dev/docs/guides/deployment/vercel). We verify agents locally. Before deploying, check [persistent storage](https://vercel.com/docs/vercel-blob/private-storage) for local files and [function duration limits](https://vercel.com/docs/functions/configuring-functions/duration) for long steps.

## Workspace access

Open **Chats → Workspace** for shared notes, **Runs → Files** for current files in the run or its conversation or **Agents → Workspace** for all authorized collections. Anyone reaching the trusted dashboard can read and edit exposed documents.

When a collection opens, missing starter files are added. Edit `AGENTS.md` for suggested paths and `CONTEXT.md` for a short index of public notes and open questions. Neither file grants permissions.

**Brand Partnerships · Shared files** opens from all three locations, even before the first run. Dashboard chats, their researchers, approved Slack DMs and channels can read, edit or delete the same files. Connecting Slack later exposes existing files to approved members. Keep credentials, private messages and confidential terms out of this folder. Use a separate volume for each organization.

File access grants no additional transcript access. Slack inspection stays local and DM inspection requires a single approved user. Compose binds to loopback and keeps the backend private. Authenticate the entire dashboard before remote access. Never expose the backend.

Search opens matching folders. Toggle Markdown source with the code icon or edit with the pencil. The dashboard edits UTF-8 files up to 1 MiB. If a file changed, copy your draft before reopening it to merge the edit.

The agent uses its ordinary Eve shell, grep, glob and file tools in `/workspace/documents`. The dashboard sees the same files. Writes, renames and deletions take effect immediately. Refresh the file list to see changes. There is no revision browser or automatic undo. Other sandbox paths are scratch space.

Run one backend per installation. The existing `agent-history` volume holds the files under `documents/local/` or `documents/postgres/`, in a separate directory for each agent and audience. PostgreSQL stores workflow and app records when enabled. Back up the volume even when using PostgreSQL. Use a separate volume for each installation.
