# Ad destination audit operations

[Checks and example report](README.md) · [Installation and model access](https://github.com/Patrick3131/melon-agents/blob/main/deployment/GETTING_STARTED.md) · Offline setup in the installed package’s `GETTING_STARTED.md`

## Test with a model

Run `./node_modules/.bin/ad-destination-audit --example` to evaluate synthetic pages. Live checks and retries can incur model, ad and page charges.

## Audit live ads

Configure a model in your shell or dashboard. Choose a provider.

- **Melon Data** uses `DISCOVERY_BASE_URL`, `MELON_CRAWL_URL` and optional `CRAWL4AI_API_TOKEN`.
- **Monid** requires `TOOL_PROVIDER=monid` and `MONID_API_KEY`. Each keyword lookup samples up to ten active Meta ads. Only matching domains and subdomains qualify. Coverage is partial.

Run one audit per country. The country filters ad discovery. A storefront may still localize by the page visitor’s location. Replace `example.com`, check `coverage` and retry failed reviews as needed.

```sh
echo '{"domains":["example.com"],"country":"DE"}' > domains.json
./node_modules/.bin/ad-destination-audit domains.json > report.json
./node_modules/.bin/ad-destination-audit --retry report.json > retry.json
```

## MCP

Run `export AUDIT_MCP_TOKEN="$(openssl rand -hex 32)"` before startup. Request an audit of `example.invalid`. The preview shows up to 25 findings. Keep full reports in `.ad-destination-audit/audit-evidence/` private.

## Execution

Dashboard, CLI and MCP share the lead. Run one backend process per workspace. After restart, the dashboard resumes from committed findings and may repeat unfinished checks. Live CLI runs use a temporary loopback Eve server.

### Capabilities

| Tool | What it does |
| --- | --- |
| `discover_ads` | Finds ads and card URLs (lead only). |
| `inspect_pages` | Records redirects, status and content in batches. |
| `shopify_product` | Checks the advertised variant. |
| `get_evidence` | Retrieves copy, findings and observations. |
| `delegate` | Assigns a question and targets (lead only). |
| `submit_findings` | Saves evidence and verdicts per ad or card. |
| `submit_assessment` | Returns verdict counts after checking every target. |

Both roles can use configured `inspect_page`, `crawl` and `crawl_read` tools. Open **Execution** for participants and model usage.

### Shopify variant checks

HTTP 200 can hide a sold-out size. On verified Shopify pages, the agent queries the localized [Ajax Product API](https://shopify.dev/docs/api/ajax/reference/product) at `/products/<handle>.js` without credentials. It compares the exact `?variant=` ID and `available` flag with the selection and purchase button.

Shopify returns up to 250 variants. Missing IDs, conflicts and lookup errors leave availability **unknown**. A failed lookup alone cannot prove a broken link. Retry with `refresh: true`. Other stores use standard page checks.
