# Run a Melon agent

Choose an agent from the [catalog](https://github.com/Patrick3131/melon-agents#available-agents). Its README lists its ID, commands, inputs and required services. Use the CLI or MCP for one agent, or [start the dashboard](#dashboard) from a checkout.

## Setup prompt for Claude or Codex

Paste this into a coding assistant with terminal access. Replace the bracketed text with an agent name or a task.

```text
Help me run a Melon agent for [agent name or task].
Repository https://github.com/Patrick3131/melon-agents

Read GETTING_STARTED.md and the selected agent's README. If I described
a task, recommend a matching agent or explain what's missing.
Ask whether I want CLI, MCP or dashboard access. Check requirements
and install only what's needed for that mode. Use the checkout if the
package hasn't been published. Try the offline demo first if available.
Help me set credentials locally without exposing them in chat or Git.
Ask before using paid APIs, auditing live data or deploying anything.
Verify the example and explain how to run it with my data and stop it.
```

## Install one agent

Use Node.js 24.22.1 or later and npm 11. In a POSIX shell, replace `your-agent-id` with the ID from the agent README.

```sh
AGENT=your-agent-id
```

**From source** (works before publication), start at the repository root. This installs the built package in a fresh directory outside the checkout.

```sh
npm ci
npm run build -w "@melon/$AGENT"
project=$(mktemp -d)
archive=$(npm pack "./agents/$AGENT/dist" --silent --pack-destination "$project")
cd "$project"
npm init -y
npm install "./$archive"
```

**For a published package**, run `npm install "@melon/$AGENT"` in your own project instead.

## CLI and model access

Run `npx "$AGENT" --help` for supported commands. Where available, `--demo` prints a saved example offline. The `--example` command runs the agent and may incur provider charges.

For model calls, export `AI_GATEWAY_API_KEY` or set all three OpenAI-compatible variables in the same shell.

```sh
export OPENAI_COMPATIBLE_BASE_URL="https://your-provider.example/v1"
export OPENAI_COMPATIBLE_MODEL="your-tool-calling-model"
export OPENAI_COMPATIBLE_API_KEY="your-local-key"
```

Follow the agent README for live inputs and additional credentials.

## Connect an MCP client

For agents offering `serve`, set the token variable listed in the agent README. Generate a private value with `openssl rand -hex 32`. Give your client the same value through its secret settings.

Run `npx "$AGENT" serve` in the installed project. Keep the terminal open. Configure Streamable HTTP at `http://127.0.0.1:3000/eve/v1/mcp` with bearer authentication. Verify that [Eve's tools](https://eve.dev/docs/channels/mcp) include `agent_start` and `agent_get`. Stop with Ctrl+C.

A 401 usually means the tokens differ. If port 3000 is busy, set `PORT` before starting and update the client URL. Keep the single-user server local. Anyone with its token can use your provider accounts.

## Dashboard

From the repository root, copy missing settings from [.env.example](https://github.com/Patrick3131/melon-agents/blob/main/.env.example) into a private `.env`. Run `docker compose up --build` and open [localhost:3000](http://localhost:3000). Choose **New run → Load example → Start run**.

Stop with `docker compose down`. Preserve the data volume for run history. The dashboard has separate history from standalone agents. Require authentication before sharing it.

For external PostgreSQL, set `WORKFLOW_POSTGRES_URL` to a database reachable from the backend with permission to create tables. Run `docker compose -f compose.yaml -f compose.postgres.yaml up --build`. This starts a separate history. Back up the database or the stopped local volume before switching storage.

For development, run `npm ci` and `npm run dev` from the root, then open [localhost:3210](http://localhost:3210).

## Hosting on Vercel

See [Eve's Vercel deployment guide](https://eve.dev/docs/guides/deployment/vercel). We verify agents locally. Before deploying, check [persistent storage](https://vercel.com/docs/vercel-blob/private-storage) for local files and [function duration limits](https://vercel.com/docs/functions/configuring-functions/duration) for long steps.
