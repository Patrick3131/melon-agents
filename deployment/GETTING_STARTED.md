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

Let runs finish before upgrades. Stop with `docker compose down` and retain the volume. Optional `WORKFLOW_POSTGRES_URL` requires table creation privileges. Rebuild after switching storage. Histories stay separate.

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

## Brand Partnerships cutover

Finish active work, pause writes and check dashboard and Slack membership. Start a new chat or thread after switching versions. Old sessions with changed access stop before running tools. Keep their history and scratch files under the existing retention rules. Do not copy previous documents into the shared folder or reset Eve sessions.

Verify a fresh folder with only the starter guides, then test a shared edit from a second chat. If verification fails, stop writes and roll back before cleanup. With services stopped, remove only confirmed old Brand Partner folders derived via `directoryFor` from the previous run or conversation IDs and verified Slack research audience. Skip unknown directories and symlinks. Preserve the `agency` audience, roster imports, reports and other agents. If legacy SQL tables exist, delete only rows with `agent = 'brand-partner'` from `melon_document_reads` and `melon_documents` before using the importer below. Skip the importer if no other agents need it.

## Upgrade from SQL document history

Skip this section for fresh installs. Finish active turns, preserve any unsaved drafts and stop both services. Back up the workflow directory, sandbox sessions and database together. Keep the old image for rollback. Use the same storage settings as before. From `deployment/` with the new checkout, run the following before starting the new backend.

```sh
docker compose build
docker compose run --rm --no-deps backend node --import tsx scripts/import-documents.ts
docker compose run --rm --no-deps backend node --import tsx scripts/import-documents.ts --apply
docker compose up -d
```

For local development run the same two Node commands from `apps/backend/`. The first previews the count. The second copies and verifies the latest file at every path, including conflict drafts. Equal files are safe to retry. Resolve any differing destination before proceeding. The old SQL tables remain intact. Never reimport after editing the new files, since deleted files would reappear. Check the count, then reopen a known note and test an isolated conversation. For rollback, stop writes, preserve newer files separately and restore the old image, volume and database together.


See the [runtime guide](https://github.com/Patrick3131/melon-agents/blob/main/deployment/EVE_RUNTIME.md) for rollback and verification.
