# Ad destination audit

Find active US Meta ads that send shoppers to missing products, sold-out items or offers that differ from the ad. Give the agent advertiser domains and get a report linking each finding to the affected ads and carousel cards.

![A striped shirt advertised in a carousel leads to a missing page.](assets/ad-destination-audit.webp)

## Example report

These three synthetic pages illustrate how the audit distinguishes an inaccessible page from a confirmed problem.

| Destination | Verdict | Evidence |
| --- | --- | --- |
| Spring collection | Healthy | The advertised Trail bag is available for $28. |
| Retired collection | Confirmed broken | Two fresh checks returned HTTP 410. |
| Members preview | Unverified | The page requires sign-in. |

[Example input](examples/input.json) · [Full JSON report](examples/output.json)

## Quick start

[Install the agent](../../deployment/GETTING_STARTED.md#install-one-agent) using `AGENT=ad-destination-audit`. Use the source instructions until the package is published. For Claude or Codex, paste the [setup prompt](../../deployment/GETTING_STARTED.md#setup-prompt-for-claude-or-codex) with `ad-destination-audit` as the agent name.

```sh
npx ad-destination-audit --demo
```

The demo is offline. With [model access](../../deployment/GETTING_STARTED.md#cli-and-model-access), run `npx ad-destination-audit --example` to assess the synthetic pages.

For [MCP](../../deployment/GETTING_STARTED.md#connect-an-mcp-client), run `export AUDIT_MCP_TOKEN="$(openssl rand -hex 32)"` and run `npx ad-destination-audit serve`. Ask your assistant to audit `example.invalid`. The model sees up to 25 findings. Full reports stay in `.ad-destination-audit/audit-evidence/<run-id>/report.json`. Keep that directory private.

## Audit live ads

Configure one provider per row in your shell or the [dashboard](../../deployment/GETTING_STARTED.md#dashboard) environment.

| Service | Melon Data (default, requires service access) | Alternative |
| --- | --- | --- |
| Ad discovery | `DISCOVERY_BASE_URL` | `AD_LIBRARY_PROVIDER=adyntel`, `ADYNTEL_EMAIL`, `ADYNTEL_API_KEY` |
| Page checks | `CRAWL4AI_BASE_URL`, optional `CRAWL4AI_API_TOKEN` | `WEB_TOOLS_PROVIDER=firecrawl`, `FIRECRAWL_API_KEY` |

Save `{"domains":["example.com"]}` in `domains.json`, replacing the domain with your advertiser's.

```sh
npx ad-destination-audit domains.json > report.json
```

## How to read the results

The [audit workflow](assets/audit-flow.png) groups identical destination URLs, checks up to three in parallel and compares advertised offers with page evidence. A bot challenge leaves the page unverified. A failed review has no verdict.

Check `coverage` and `gaps` for incomplete discovery, even on a finished run. Use `npx ad-destination-audit --retry report.json > retry.json` to retry failed reviews only.

**Managing multiple client accounts?** [Talk to Melon Labs](https://melonlabs.ai/services/automation) about scheduled audits and delivering findings to your team.
