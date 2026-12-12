# Ad destination audit

Enter an advertiser’s domain to find active US Meta ads pointing to missing pages, sold-out variants or mismatched offers. Review the evidence before fixing a link or pausing an ad.

![A shirt ad leads to three different purchase outcomes.](assets/ad-destination-audit.webp)

## How the agent works

The lead finds active ads, groups links that share an exact URL and checks what a shopper sees. Each finding links back to the affected ads and carousel cards.

The lead handles straightforward checks in batches. It can ask a subagent to investigate a question that needs several follow-ups. For example, if three ads promise free shipping, the subagent can check the same eligibility rules against all three destinations. It saves the evidence for each destination and returns a short summary with verdict counts. The lead can also finish the entire audit itself.

![The lead can use tools directly or delegate checks. Both roles use saved evidence to prepare the report.](assets/audit-flow.png)

### Capabilities

| Tool | What it does |
| --- | --- |
| `discover_ads` | Finds ads and preserves each card’s click URL. |
| `inspect_pages` | Checks multiple destinations and records redirects, page status and content. |
| `shopify_product` | Checks the advertised variant on a verified Shopify product page. |
| `get_evidence` | Retrieves ad copy, related findings and saved observations. |
| `delegate` | Assigns a question and selected destinations to a subagent and returns a summary with verdict counts. |
| `submit_findings` | Saves verdicts with supporting evidence for each ad or card. |
| `submit_assessment` | Summarizes the assignment once every target is accounted for. |

Only the lead can discover ads or delegate. Both roles can use configured web tools such as `inspect_page`, `crawl` and `crawl_read` for follow-up checks. Select a role in the dashboard sidebar to see its tools. Open **Execution** on a run to see who participated.

### Shopify variant checks

A shirt can be in stock in medium while the advertised small is sold out. Both links can return HTTP 200.

On a verified Shopify product page, the agent automatically reads the store’s [Ajax Product API](https://shopify.dev/docs/api/ajax/reference/product) at `/products/<handle>.js` using the storefront’s locale. For a `?variant=` link, it matches the exact variant ID and compares `available` with the selected option and purchase button. No Shopify credentials are required.

The agent can call `shopify_product` again with `refresh: true` to investigate conflicting evidence. Other stores use standard page checks.

Shopify returns at most 250 variants. A missing ID, conflicting selection or failed lookup leaves availability **unknown**. A failed product lookup alone cannot confirm a broken link.

## Example report

The offline example uses three fictional ads. Compare `landingStatus` with `offerComparisons` to distinguish a broken link from an offer mismatch.

| Ad | Verdict | What the shopper sees |
| --- | --- | --- |
| Retired collection | Confirmed broken | Two fresh visits returned HTTP 410 Gone. |
| Spring collection | Healthy | The advertised Trail bag is available for $28. |
| Members preview | Unverified | Sign-in is required to see the offer. |

[Example input](examples/input.json) · [Saved JSON report](examples/output.json)

## Try it without API keys

[Install from source](../../deployment/GETTING_STARTED.md#install-one-agent) with `AGENT=ad-destination-audit`. In the installation directory, print the saved report offline.

```sh
./node_modules/.bin/ad-destination-audit --demo
```

With [model access](../../deployment/GETTING_STARTED.md#cli-and-model-access), replace `--demo` with `--example` to evaluate the synthetic pages. Model calls can incur charges.

For [MCP](../../deployment/GETTING_STARTED.md#connect-an-mcp-client), run `export AUDIT_MCP_TOKEN="$(openssl rand -hex 32)"` before starting the server. Ask your assistant to audit `example.invalid`. The preview includes up to 25 findings. Keep the full reports in `.ad-destination-audit/audit-evidence/` private.

## Audit live ads

Configure a model and one provider per row in your shell or [dashboard environment](../../deployment/GETTING_STARTED.md#dashboard). Provider fees may apply.

| Service | Melon Data (requires access) | Alternative |
| --- | --- | --- |
| Discovery | `DISCOVERY_BASE_URL` | `AD_LIBRARY_PROVIDER=adyntel`, `ADYNTEL_EMAIL`, `ADYNTEL_API_KEY` |
| Page checks | `CRAWL4AI_BASE_URL`, optional `CRAWL4AI_API_TOKEN` | `WEB_TOOLS_PROVIDER=firecrawl`, `FIRECRAWL_API_KEY` |

Replace `example.com` with the advertiser’s domain.

```sh
echo '{"domains":["example.com"]}' > domains.json
./node_modules/.bin/ad-destination-audit domains.json > report.json
```

Check `coverage` for gaps. Retry failed reviews with `./node_modules/.bin/ad-destination-audit --retry report.json > retry.json`.

## Run scheduled audits

[Talk to Melon Labs](https://melonlabs.ai/services/automation) about checking client accounts on a schedule and sending your team the affected ads and supporting evidence.
