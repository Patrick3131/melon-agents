# Ad destination audit

Enter an advertiser’s domain to check active Meta ads. Choose a country with a two-letter code such as `DE` or `GB`. The default is `US`. See which ads and carousel cards share a problem so you can prioritize fixes.

**[Read the full Melon Labs case study · How we found 13 ads pointing to one missing product page](https://melonlabs.ai/agents/ad-destination-audit)**

![A shirt ad leads to three different purchase outcomes.](assets/ad-destination-audit.webp)

## What it checks

| Check | What the agent looks for |
| --- | --- |
| Carousel cards | The destination of each card, including redirects. |
| Broken links | Repeated 404 or 410 responses on separate visits. |
| Product match | Unexpected redirects, such as a product link opening the homepage. |
| Availability | Whether shoppers can buy the selected size and color. |
| Price | Differences between ad and storefront prices. |
| Discounts | Exclusions or smaller discounts in the store’s terms. |
| Eligibility and dates | Whether the promotion is still running and who qualifies. |

A shirt page can load even when the advertised size is sold out. For Shopify links with `?variant=`, the agent compares the exact variant’s public stock data with the selected option and buy button. If those signals conflict, availability stays **unknown**.

## How it works

The lead follows each distinct URL and compares the page with every ad that uses it. It can ask an Eve investigator to look deeper, for example by checking exclusions in a store’s sale terms. Both work from the same saved evidence.

![Audit workflow with optional investigation and shared evidence.](assets/audit-flow.png)

## Example report

Fictional examples. Review evidence before pausing an ad.

| Ad | Verdict | What the shopper sees |
| --- | --- | --- |
| Retired collection | Confirmed broken | Two fresh visits returned HTTP 410 Gone. |
| Spring collection | Healthy | The advertised Trail bag is available for $28. |
| Members preview | Unverified | Sign-in is required to see the offer. |

[Example input](examples/input.json) · [Saved JSON report](examples/output.json)

## Try it locally

[Install from source](../../deployment/GETTING_STARTED.md#install-one-agent) with `AGENT=ad-destination-audit`. Print the saved report offline without API keys.

```sh
./node_modules/.bin/ad-destination-audit --demo
```

Live audits require model access and Melon Data or Monid. Coverage depends on the provider. Check `coverage` for gaps before drawing conclusions. See [setup, live commands and retries](OPERATIONS.md).

We can also [schedule recurring audits](https://melonlabs.ai/services/automation) and send your team the affected ads and supporting evidence.

## One agent or a complete system.

Start with one agent or let us build a complete system around your business. We design, integrate, host and maintain AI agents that work together across your existing tools.

[Discuss your workflow](https://calendar.app.google/KDBwRWdc9KdxNMEr5) · [Explore our AI development services](https://melonlabs.ai/services/ai-agents)
