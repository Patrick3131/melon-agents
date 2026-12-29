# Tool providers

Melon Data is the default. Configure `DISCOVERY_BASE_URL` for research, plus `MELON_CRAWL_URL` and optional `CRAWL4AI_API_TOKEN` for browser checks. Use complete HTTP(S) service origins. Self-hosted crawlers must restrict redirects and DNS resolution to public destinations.

For Eve's public page tools, pass only `urls` to `crawl` for an inline preview, link targets and a full session-local copy. `crawl_read` can reopen the exact path in a later turn. A different session needs the public URL and relevant passage. The optional DeepSeek fallback requires `DEEPSEEK_API_KEY` and an eligible single public Markdown page.

To use Monid for every workspace on this backend, set these server variables and restart. Recreate the backend container for Compose.

```dotenv
TOOL_PROVIDER=monid
MONID_API_KEY=<your Monid key>
```

Keep the [Monid key](https://app.monid.ai/access/api-keys) out of Slack and the dashboard. Unset `TOOL_PROVIDER` to select services separately with `WEB_TOOLS_PROVIDER` and `AD_LIBRARY_PROVIDER`.

## Research specialists

The [research registry](src/research/index.ts) supplies Eve and the dashboard. Brand and creator researchers use web, YouTube, social, Reddit and ads. Contact research uses public web search plus optional Hunter enrichment. The coordinator delegates public lookups to these specialists.

Melon Data forwards Pi transcript options, including text or timed segments, language and window size. For partial results pass `transcript.next_start_ms` as `start_ms` with the same options. For saved pages use `crawl_read` with the desired mode and follow the returned continuation when present.

With Melon Data and `MELON_CRAWL_URL`, all three researchers can use `crawl`, `crawl_read` and `crawl_interact` under the web source. Saved pages belong to the specialist’s Eve session. Dynamic page interaction requires the crawler’s `/execute_js` endpoint. Never replay unconfirmed actions.

Set `HUNTER_API_KEY` on the backend to enable `contact_enrichment` for the contact specialist. Hunter is the default and only enrichment provider with either web provider. Each lookup can use credits. A domain searches all departments by default. Supply optional `departments` such as `["hr","executive"]` to narrow the results. Adding a public professional name targets one person. Only published company addresses with a source and valid status are returned. Without a key, use web search for published contacts, LinkedIn profiles and official programs.

Set `CHEAP_VERIFIER_API_KEY` independently to enable `verify_email`. Each check can use credits. The tool accepts one address from the contact researcher’s web or Hunter evidence. Catch-all and unknown results remain unconfirmed. A valid mailbox cannot authenticate a sender.

| Source | Melon Data | Monid |
| --- | --- | --- |
| Web | Web Answer | Exa search with excerpts |
| YouTube | Search, channels, videos and transcripts | Search, channel profiles, videos and transcripts |
| Social | Instagram and TikTok profiles, posts and individual content | Instagram and TikTok profiles and recent posts, individual TikTok videos |
| Reddit | Pi Reddit operations | Post search |
| Ads | Meta, Google and LinkedIn | Active Meta keyword sample |
| Browser checks | Crawl4AI and saved-page reads | Fresh Firecrawl scrape through Monid |

The [Monid client](src/providers/monid/client.ts) uses the [HTTP API](https://docs.monid.ai/api/overview.html) with server-selected endpoints. Agents cannot select arbitrary vendor paths. Free social endpoints have quotas. Web, page and Meta lookups may incur charges. The client polls asynchronous runs without resubmitting the billable request. A failure never switches providers or upgrades to a paid social endpoint.

[Meta keyword searches](https://monid.ai/blog/guides/facebook-ads-library) request at most ten ads per call. Audit evidence requires a matching destination domain and a structured active ad. Coverage remains partial. An empty sample cannot establish inactivity.

[Deployment settings](../../deployment/.env.example)

## Adding Pi tools

Use [`dataToolMetadata`](src/providers/melon-data/metadata.ts) for the name, description and input schema. Pass the original SDK definition so Eve and the dashboard receive its description, promptSnippet, namespace instructions and promptGuidelines together. Pi’s browser approval instruction is specific to its host. Eve handles access separately. Adapt guidance here when the host changes permissions or returned fields. Use the SDK for execution, validation and provider guidance. Keep session, permission and evidence handling in the provider. Add the definition to the registry test.
