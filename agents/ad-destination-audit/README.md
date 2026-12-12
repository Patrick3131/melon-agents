# Ad Destination Audit

Run a landing page audit on your ads with this self-hosted agent. Find broken landing pages and check whether each ad leads to the product, price, or discount it promises. If a carousel card advertises a shirt at 50% off, the audit checks what a shopper actually sees after clicking that card.

[Read the pilot findings on Melon Labs](https://melonlabs.ai/agents/ad-destination-audit)

![A carousel card advertising a striped shirt points to a product page marked 404.](assets/ad-destination-audit.webp)

## How it works

![Advertiser domains go through ad discovery, destination checks and reporting. AI can help resolve an advertiser and compare offers.](assets/audit-flow.png)

1. **Discover ads.** For a domain, the audit requests active US Meta ads from the configured provider and follows each page of results. It groups ads and carousel cards by exact URL within that domain, keeping variants separate.
2. **Check destinations.** Up to three reviews run in parallel. Each worker can inspect one page ahead and reuse identical page evidence within the run. The first inspection records the destination, HTTP status, title and page text. Two fresh checks must agree on HTTP 404 or 410 at the exact URL with successful navigation and a matching missing-page title for an automatic broken verdict. Detected challenges, restricted access, rate limits and persistent loading errors are unverified. For other pages the model compares offers and may request more evidence.
3. **Build the report.** Code groups findings by advertiser and links each verdict to the ads and cards it affects. A review can be healthy, confirmed broken or unverified. A failed review has no verdict.

### Did discovery find every ad?

**A finished run can have partial inventory.** For domain runs, check **Discovery details** in the dashboard or `coverage` in the JSON report. Inventory completeness describes what the provider returned. Check `gaps` for ads without a reviewable link or a known active status.

- A temporary page failure allows up to two retries at the same cursor, after one and two seconds or the longer provider delay. The audit stops retrying if the provider forbids it or asks for more than ten seconds. Repeated cursors or exhausted retries leave earlier links available for review with partial coverage.
- When Melon Data reports an ambiguous domain, the model can confirm a unique candidate whose normalized name matches the first domain label and whose ads link to the submitted domain. It receives only the domain and provider candidates. A tie, unknown ID or abstention leaves the domain unresolved. A name match alone cannot prove ownership.
- Missing setup or rejected credentials can stop the run. Check the [provider settings](docs/standalone.md) before trying again.

The model can recheck an ad during a review. It does not automatically recover missing inventory or switch providers. The CLI’s `--retry` option retries failed reviews only.

## Run the standalone package

[Install and run the agent](../../GETTING_STARTED.md#install-one-agent) · [Copy a Claude or Codex setup prompt](../../GETTING_STARTED.md#setup-prompt-for-claude-or-codex) · [Connect via MCP](../../GETTING_STARTED.md#connect-an-mcp-client) · [Vercel hosting requirements](../../GETTING_STARTED.md#hosting-on-vercel)

After installation, run `npx ad-destination-audit --demo` for an offline report or `npx ad-destination-audit --example` with a configured model. See the [audit guide](docs/standalone.md) for live providers, reports and retries.

## License

Apache-2.0. See the LICENSE file in the repository or installed package.

## Run with the dashboard

The agent runs on Vercel’s Eve in the Melon Agents dashboard. Configure a tool-calling model in the repository’s root `.env`, then run the following command from the repository root. [Model configuration](../../README.md#llm-provider) · [Self-hosting guide](../../README.md#self-host-with-docker-compose)

```sh
docker compose up --build
```

Open [the local dashboard](http://localhost:3000), choose **New run → Ad destination audit → Load example**, then **Start run**. The reserved domain `example.invalid` uses three synthetic ads and landing pages so you can inspect the findings before connecting live data. [Example input](examples/input.json) · [Example observations](examples/expected.md)

### Check live ads

Enter one or more **Advertiser domains**, separated by commas or new lines. Use a domain such as `example.com` without a protocol or path. The equivalent JSON input is `{"domains":["example.com"]}`. Live audits need an ad-library provider and a web provider. [Provider setup](../../packages/tool-providers/README.md)

To adapt the agent, start with the [definition](definition.ts), [investigation prompts](agent/lib/prompt.ts), and [finding contract](contracts/finding.ts).

## Develop and package

Run `npx eve eval` from this folder with model credentials to check the example and the missing-input case. Model assessments default to 12 steps, a soft budget of 150,000 uncached input plus output tokens checked between requests and a 240-second model timeout. Override them with `MELON_MAX_STEPS`, `MELON_MAX_TOKENS` and `MELON_TIMEOUT_MS`. If the provider omits cache usage, all input counts. The last request is reserved for a verdict and can exceed the soft budget. Exhaustion without a verdict is reported as unverified. Technical failures remain separate.

In Activity, open a destination to follow checks in time order. Each model step is one request. The indented tools are the calls it requested, and their results can inform the next step. A standalone inspection or verification can run entirely in code. The same read can reuse an earlier observation within one review. A deliberate verification recheck bypasses reuse.

Expand the token count for cache and usage details. To display estimated USD costs, set `MELON_MODEL_PRICING` to a JSON object keyed by the exact reported model ID. Each entry must include `input`, `cached` and `output` rates per million tokens. Cache writes count at the input rate. Estimates exclude external tools.

The Eve root lives in `agent/`. Its `run_audit` tool and the CLI call the same runner. The dashboard imports `definition.ts` and executes its steps through the durable Melon backend.

From the monorepo root:

```sh
npm install
npm test -w @melon/ad-destination-audit
npm run build -w @melon/ad-destination-audit
npm pack ./agents/ad-destination-audit/dist
```

Install the resulting tarball in a fresh directory to try the package before publication. The build bundles the shared Melon code and emits a public npm manifest, executable, and discoverable Eve project under `dist/`. Use that directory as the npm publish target.

## Work with Melon Labs

We can host the audit, adapt it to your client accounts, or build an agent for a different part of your review. [Talk through your workflow with Melon Labs](https://melonlabs.ai/agents/ad-destination-audit#audit-custom)
