# Run a Melon agent

Choose an agent from the [catalog](https://github.com/Patrick3131/melon-agents#available-agents). Install it for the CLI or MCP, or [start the dashboard](#dashboard) with Docker Compose.

## Setup prompt for Claude or Codex

Replace the brackets and paste this into a coding assistant with terminal access.

```text
Help me run a Melon agent for [agent name or task].
Repository https://github.com/Patrick3131/melon-agents

Read deployment/GETTING_STARTED.md and the selected agent's README. If I described
a task, recommend a matching agent or explain what's missing.
Ask whether I want CLI, MCP or dashboard access. Check requirements
and install only what's needed for that mode. Use the checkout if the
package hasn't been published. Try the offline demo first if available.
Help me set credentials locally without exposing them in chat or Git.
Ask before using paid APIs, auditing live data or deploying anything.
Verify the example and explain how to run it with my data and stop it.
```

## Install one agent

Use Node.js 24.22.1 or later, npm 11 and a POSIX shell. Replace `your-agent-id` with the ID from the agent README.

```sh
AGENT=your-agent-id
```

**From source** — Clone the repository if needed. Build the package from the repository root and install it in a temporary project.

```sh
git clone https://github.com/Patrick3131/melon-agents.git
cd melon-agents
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

In the installation directory, run `./node_modules/.bin/"$AGENT" --help`. Where supported, `--demo` prints a saved example offline. Running `--example` uses a model and may incur charges.

For model calls, export `AI_GATEWAY_API_KEY` or set all three OpenAI-compatible variables in the same shell.

```sh
export OPENAI_COMPATIBLE_BASE_URL="https://your-provider.example/v1"
export OPENAI_COMPATIBLE_MODEL="your-tool-calling-model"
export OPENAI_COMPATIBLE_API_KEY="your-local-key"
```

Follow the agent README for live inputs and additional credentials.

## Connect an MCP client

For agents offering `serve`, set the token variable listed in the agent README. Generate a private value with `openssl rand -hex 32`. Give your client the same value through its secret settings.

Run `./node_modules/.bin/"$AGENT" serve` in the installed project. Keep the terminal open. Configure Streamable HTTP at `http://127.0.0.1:3000/eve/v1/mcp` with bearer authentication. Verify that [Eve's tools](https://eve.dev/docs/channels/mcp) include `agent_start` and `agent_get`. Stop with Ctrl+C.

A 401 usually means the tokens differ. If port 3000 is busy, set `PORT` before starting and update the client URL. Keep the single-user server local. Anyone with its token can use your provider accounts.

## Dashboard

From the repository root, create a private `deployment/.env` from [the example](https://github.com/Patrick3131/melon-agents/blob/main/deployment/.env.example) and set your model credentials.

```sh
cd deployment
docker compose up --build
```

If you already use a root `.env`, run `docker compose --env-file ../.env up --build` from `deployment/` instead. Open [localhost:3000](http://localhost:3000) and choose **New run → Load example → Start run**.

Check **Overview** for results, **Execution** for agents and **Activity** for individual calls. Require authentication before sharing the dashboard.

If a run stops, choose **Resume** when available to continue from saved results in the same run. **Start over** launches a fresh run. Both can incur provider charges.

Stop with `docker compose down`. Let active runs finish before upgrading. Keep the named volume to preserve local run history.

**PostgreSQL** is optional. Set `WORKFLOW_POSTGRES_URL` to an existing reachable database with permission to create tables. Run `docker compose up --build` after adding or removing the URL. Each storage mode keeps its own history. Switching does not migrate data.

For development, use a root `.env`, run `npm ci` and `npm run dev`, then open [localhost:3210](http://localhost:3210).

## Hosting on Vercel

See [Eve's Vercel deployment guide](https://eve.dev/docs/guides/deployment/vercel). We verify agents locally. Before deploying, check [persistent storage](https://vercel.com/docs/vercel-blob/private-storage) for local files and [function duration limits](https://vercel.com/docs/functions/configuring-functions/duration) for long steps.
