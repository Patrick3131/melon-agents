# Run a Melon agent

Start with the **Ad destination audit**. You can try it offline, run it from a terminal, or let Claude or Codex call it over MCP. The standalone package runs without the Melon dashboard.

[Copy a setup prompt](#setup-prompt-for-claude-or-codex) · [Install](#install-one-agent) · [Connect an MCP client](#connect-an-mcp-client) · [Host on Vercel](#hosting-on-vercel)

## Setup prompt for Claude or Codex

Open the Melon Agents checkout or a project with the package installed. Paste this into a coding assistant with terminal access. Change the mode to `CLI` if you only want a command-line setup.

```text
Set up the Melon ad destination audit in this project.
Package: @melon/ad-destination-audit
Mode: local MCP
Test domain: example.invalid

Read GETTING_STARTED.md and the agent's docs/standalone.md in the checkout
or installed package. Check Node and npm versions. Prefer the installed
package, otherwise build and pack it from the checkout into a fresh local
project. If neither is available, ask me for the source or a trusted tarball.

Run --demo first and confirm the output is valid JSON. Check which model
settings are present by name only. Never print secrets or ask me to paste
keys into chat. Tell me where to set any missing values locally.

For MCP, use a free loopback port and a private AUDIT_MCP_TOKEN shared
with my client. Configure only this project's client if supported.
Preserve existing settings and keep secrets and reports out of Git.
Verify that the authenticated client lists agent_start and agent_get.

Ask before making a paid model call. If approved, run the synthetic
example through the selected mode and check the three findings.
Don't audit live sites, deploy, publish or change global settings.
Tell me what passed, what remains, and how to start and stop the agent.
```

## Install one agent

Use Node.js 24.22.1 or later and npm 11. If you already installed the package, skip to the offline check.

**From a checkout, including before publication**, run these commands from the repository root in a POSIX shell. They build the package and install it in a fresh directory outside the workspace.

```sh
npm ci
npm run build -w @melon/ad-destination-audit
project=$(mktemp -d)
archive=$(npm pack ./agents/ad-destination-audit/dist --silent --pack-destination "$project")
cd "$project"
npm init -y
npm install "./$archive"
```

**After npm publication**, run `npm install @melon/ad-destination-audit` in your own project instead.

**Offline check** — run `npx ad-destination-audit --demo`. You should see a saved JSON report. This checks installation without credentials or network calls to providers.

## Run an audit

Set `AI_GATEWAY_API_KEY` in the shell that will run the agent, or use the [OpenAI-compatible settings](agents/ad-destination-audit/docs/standalone.md#run-the-example). The following example makes billable model calls using three synthetic pages. It needs no ad library or crawler credentials.

```sh
npx ad-destination-audit --example > report.json
```

Check the findings for a working catalog, a retired page and a restricted page. For real ads, [configure discovery and page access](agents/ad-destination-audit/docs/standalone.md#audit-live-ads) and supply advertiser domains in a JSON file.

## Connect an MCP client

From the installed project, keep the model settings in your shell and generate a private token once. Start the server in the foreground.

```sh
export AUDIT_MCP_TOKEN="$(openssl rand -hex 32)"
npx ad-destination-audit serve
```

Add a **Streamable HTTP** server to your client at `http://127.0.0.1:3000/eve/v1/mcp`. Use the same token for bearer authentication. A client launched from a different shell needs its own copy of the value. Generating a second token will cause a 401. If port 3000 is busy, set `PORT` before starting and update the URL.

Ask your client to **list the available tools**. Expect [Eve’s native MCP tools](https://eve.dev/docs/channels/mcp) including `agent_start` and `agent_get`. To test a real model call, ask **Run the synthetic audit for example.invalid and summarize all three findings.** Stop the server with Ctrl+C. See [report locations and access](agents/ad-destination-audit/docs/standalone.md#serve-over-mcp).

Prefer a visual run history? The repository README covers running the dashboard with npm or Docker Compose. Standalone runs have separate storage.

## Hosting on Vercel

Melon agents are built with Eve. Follow [Eve’s official Vercel deployment guide](https://eve.dev/docs/guides/deployment/vercel) for hosting and configuration.

We’ve verified the standalone audit locally. Vercel deployment is untested. Before deploying, review [persistent storage for reports](https://vercel.com/docs/vercel-blob/private-storage) and [function duration limits](https://vercel.com/docs/functions/configuring-functions/duration) for long audits.
