# Standalone audit guide

Start with the [installation guide and setup prompt](../../../GETTING_STARTED.md). It covers local packages, MCP clients and Vercel hosting requirements.

## Run the example

Set `AI_GATEWAY_API_KEY` in your shell. For an OpenAI-compatible provider, set these three variables instead:

```sh
export OPENAI_COMPATIBLE_BASE_URL="https://your-provider.example/v1"
export OPENAI_COMPATIBLE_API_KEY="your-api-key"
export OPENAI_COMPATIBLE_MODEL="your-tool-calling-model"
```

Run `npx ad-destination-audit --example`. The reserved domain `example.invalid` loads three synthetic ads. The audit uses code and your model to assess the page observations and prints a JSON report. Only model credentials are required for the example.

## Serve over MCP

Follow the [MCP setup](../../../GETTING_STARTED.md#connect-an-mcp-client). This is a local, single-user server. Anyone with the token can start audits using your provider credentials. For live domains, configure the providers below before starting the server.

[Eve's MCP channel](https://eve.dev/docs/channels/mcp) exposes `agent_start`, `agent_get`, `agent_update` and `agent_cancel`. A client can start a run with `{"message":"Audit example.invalid"}` and call `agent_get` with the returned `invocationId`, respecting `pollAfterMs`. The final response is a model summary. The model sees up to 25 findings, with problems first. The complete JSON report stays on the server under `.ad-destination-audit/audit-evidence/<run-id>/report.json`.

Stop with Ctrl+C. Eve builds the app on startup and keeps local state in `.ad-destination-audit/`. Keep that directory out of version control. These runs are separate from dashboard history. Cancelling an invocation may leave already submitted provider requests running.

## Audit live ads

Save `{"domains":["example.com"]}` in `domains.json`. Replace `example.com` with the advertiser’s domain. You can include several domains in the array. [Example input](../examples/input.json)

Connect one ad-library provider and one landing-page provider.

| Capability | Provider | Shell settings |
| --- | --- | --- |
| Landing pages | Melon (default) | `CRAWL4AI_BASE_URL` and optional `CRAWL4AI_API_TOKEN` |
| Landing pages | Firecrawl | `WEB_TOOLS_PROVIDER=firecrawl` and `FIRECRAWL_API_KEY` |
| Ad discovery | Melon (default) | `DISCOVERY_BASE_URL` |
| Ad discovery | Adyntel | `AD_LIBRARY_PROVIDER=adyntel`, `ADYNTEL_EMAIL`, and `ADYNTEL_API_KEY` |

Run the audit and save its JSON output:

```sh
npx ad-destination-audit domains.json > report.json
```

Findings are grouped by advertiser. Any captured screenshots are saved under `audit-evidence/` in the working directory.

## Retry failed reviews

Use `npx ad-destination-audit --retry report.json > retry.json` to review just the failed rows, including their original ad and card references. This produces a separate report. Use the full CLI or API report as input.
