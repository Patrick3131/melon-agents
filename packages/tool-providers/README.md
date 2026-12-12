# Tool providers

An agent imports the family it needs. Each family selects one provider from the backend environment. Both default to `melon-data`.

| Agent import | Setting | Implementations |
| --- | --- | --- |
| `@melon/tool-providers/ad-library` | `AD_LIBRARY_PROVIDER` | [Melon Data](src/providers/melon-data/ad-library.ts) or [Adyntel](src/providers/adyntel/connection.ts) |
| `@melon/tool-providers/web` | `WEB_TOOLS_PROVIDER` | [Melon Data](src/providers/melon-data/web.ts) or [Firecrawl](src/providers/firecrawl/web.ts) |

## What an agent gets

**Ad library.** Melon Data exports the `ad_library` tool description, schema and platform clients in its Node SDK. Adyntel publishes its tools over MCP. The agent sees the native arguments and can run a search, inspect the creative, use a returned continuation or change its search. Domain inventory follows the provider’s page or cursor continuations in code. The family keeps receipts and the original ad, card and destination for each review. [Ad-library entry point](src/ad-library/index.ts) · [Melon Data SDK](https://www.npmjs.com/package/@melonlabs/melon-data) · [Adyntel MCP](https://docs.adyntel.com/integrations/adyntel-mcp-server)

**Web.** Melon provides `crawl`, `crawl_read`, `web_search_searxng` and `web_answer` as configured. Firecrawl supplies its native search, scrape, map and crawl tools over MCP. The agent chooses what to open, read or look up next. A browser observation can include the final URL, status, rendered text and a screenshot. Melon's published SDK handles crawling and reading. For a requested screenshot, its acquisition hook captures the image in the same navigation. [Web entry point](src/web/index.ts) · [Firecrawl MCP](https://docs.firecrawl.dev/mcp-server)

The [Eve registration](src/index.ts) also exposes these providers to model sessions. The ad destination audit uses the same provider families inside its workflow. Its agent code owns the questions to investigate and the structured findings. [Audit definition](../../agents/ad-destination-audit/definition.ts)

## Research specialists

Import `providerConfig` and `melonWebTools` from `@melon/tool-providers/research-web` to mount the configured web tools in an Eve specialist. The audit excludes web search and answer tools so findings stay tied to the advertised destination.

## Configuration

| Provider | Backend settings |
| --- | --- |
| Melon Data ad library | `DISCOVERY_BASE_URL` |
| Melon Data web | `CRAWL4AI_BASE_URL` and optional `CRAWL4AI_API_TOKEN` for crawl and read. `SEARXNG_URL` for web search. `DISCOVERY_BASE_URL` for researched answers. |
| Adyntel ad library | `ADYNTEL_EMAIL` and `ADYNTEL_API_KEY` |
| Firecrawl web | `FIRECRAWL_API_KEY` |

Use complete HTTP(S) service origins. Crawl artifacts belong to the current session. A self-hosted crawler must restrict redirects and DNS resolution to public destinations. Credentials stay on the backend. [Environment example](../../deployment/.env.example)
