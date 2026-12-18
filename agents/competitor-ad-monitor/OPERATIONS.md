# Running Competitor Ad Monitor

Use the [shared setup](../../deployment/GETTING_STARTED.md). Configure a lead model and DISCOVERY_BASE_URL for the private Discovery service. The monitor requires Melon Data for ad checks. Its public web researcher uses the shared research provider settings. Check server access before entering a private strategy brief.

## Access and scheduling

- Use local dashboard chat for one-off checks. For Slack, create a dedicated app from [the manifest](slack-manifest.json), install it and invite the bot to the allowed channels.
- Set ADWATCH_SLACK_TEAM, ADWATCH_SLACK_BOT_TOKEN, ADWATCH_SLACK_SIGNING_SECRET and ADWATCH_SLACK_CHANNELS (comma-separated IDs). Set ADWATCH_SLACK_NOTIFY_CHANNEL to one allowed channel. A sole channel is selected by default.
- For local Socket Mode set ADWATCH_SLACK_APP_TOKEN before starting the development backend on port 3211. It starts the Slack bridge automatically. Avoid running a second listener. For HTTP events disable Socket Mode and route signed Slack events to the backend at `/eve/v1/slack/adwatch`. The default Compose backend is internal.
- Everyone with access to the allowed channels and the local dashboard operator can read and edit the same focus, watches and timing. Use one trusted audience per installation. DMs are disabled. Keep the team ID stable. A dashboard-only installation uses a separate local scope until a Slack team is configured.
- The built Eve host checks for due work each minute. Development mode has no automatic clock. Configure one daily cron with an IANA timezone (default Europe/Berlin). Ask for status after editing. A disabled or missing destination prevents scheduled checks. Manual checks do not start a schedule.

## Collection and recovery

Set up to 16 watches total. A watch is one network plus one verified page or phrase. Add companies and phrases together. Discovery verifies companies before saving. Existing watches stay in place unless explicitly removed. If verification fails during a replacement, the old list stays intact. For additions alone, successful watches are saved and unresolved companies can be added later. Check returned names and sources, especially for subsidiaries. One-step undo restores the prior list. The first successful sample per scope establishes a baseline.

A check runs serially with 5–8 seconds between starts. First searches precede continuations. Allow one keyword sample or up to three responses per advertiser, with one retry for transient failures per request, subject to 32 total attempts. Discovery may perform additional upstream requests. Resolution uses the same pacing separately. Long checks can take minutes.

Keep the installation database private. The SQL table adwatch_data stores settings, a legacy focus snapshot and migration marker, progress, change evidence, run history and pending Slack handoffs. History has no automatic expiry. Removing a watch preserves prior evidence. Back up the database and monitor growth. Manual checks and retries always start on page one. A restarted scheduled occurrence can resume a checkpoint up to 15 minutes old. A partial failure keeps the observations and marks the watch for retry without advancing its last usable baseline. A deliberately capped sample remains usable. Check the coverage reason and retry the affected watch after the provider recovers.

A healthy quiet check needs no model turn. Changes, new candidates or new incidents can trigger a read-only scheduled turn. Slack handoff retries reuse a stable key and saved run. Failures wait 1, 2, 4, 8 and 16 minutes between attempts, allowing newer digests through. After six failed attempts, look for a failed Slack handoff in Results → Recent checks. Ask the coordinator for a summary of the saved run ID in the intended channel to recover manually. An accepted Eve handoff does not confirm the final Slack post. Check the conversation and saved results before manually repeating a digest.

## Verification

Run from the repository root.

- `npm test -w agents/competitor-ad-monitor` runs offline checks.
- After `npm run build`, run `node deployment/tests/tracker-slack.mjs --adwatch` and repeat with `--scheduled` for the isolated signed fixture. Keep loopback port 3335 free.
- `node --env-file=.env --import tsx agents/competitor-ad-monitor/scripts/smoke.ts` runs a live US HubSpot baseline using a temporary SQLite database. It contacts Discovery and sends no Slack messages.
- After building, run `node --env-file=.env deployment/tests/tracker-slack.mjs --adwatch --live-ads` on free port 3336. This uses the configured OpenAI-compatible model and real Discovery with a temporary database and simulated Slack. It checks a baseline, a saved-evidence follow-up and a second collection. Allow several minutes. Inspect the printed replies against cited copy.
- The isolated Eve judgment cases are under `evals/`. Run `eve eval --strict` there with a configured model and an Eve-compatible decision judge. A chat-only provider can generate replies but cannot score them via `t.judge`. Inspect the saved replies in `.eve/evals/` when diagnosing failures.

## Exploratory searches and files

`ad_library` accepts a network, country and one phrase, page ID or public company identifier. A company lookup resolves the advertiser before fetching the page. A continuation uses the returned selector and cursor. Lookups share the collector lease and cooldowns. Each installation permits 30 discovery attempts in a rolling ten-minute window, including verification and retries for exploration. Daily checks use their own budget. A busy collector can defer a search. An ambiguous LinkedIn author group may need a clearer company URL.

The coordinator and ad analyst share the installation's full document collection. All approved channels and the local dashboard operator belong to that audience. Keep separate installations for different audiences. The public web researcher works in private scratch. A scheduled digest cannot delegate, use workspace tools or export data. The focus tool and local Team brief editor share a protected Markdown file outside the shell. Shell writes are immediate. Use separate drafts while collaborating. Dashboard saves detect conflicting revisions.

The analyst inherits the lead model unless overridden in `config.ts`. Its role-specific tools use the same installation, pacing and exploration allowance as the coordinator. Give it saved run IDs and document paths. A private export path works only in the session that created it. Regenerate exports when reusing scripts. In the dashboard open the relevant role under **Roles** for instructions and tool permissions. The coordinator's runtime context includes the scheduled digest brief.

For `results`, section `export` defaults to the latest check. For a comparison, use `history` to find two IDs, then supply `run` and `compareRun`. The output is a private JSONL file up to 8 MiB. Each period starts with a coverage row, including retrieval IDs, watch status and gaps. Ad rows are unique by network and ad ID within a period. The first verified-page observation takes precedence over keyword matches. The queries array retains matching watch keys. Use owner IDs for grouping because sponsored posts can display individual authors. Count missing copy separately. Older checks can supply only first-time candidates, with unknown keyword volume represented as null. New runs retain repeated keyword observations without repeating candidate alerts. Watch database growth.

## Extended verification

After building the backend, run these from the repository root. Fixtures create temporary installations with simulated Slack. Live flags use external services. Allow several minutes for paced checks and independent research.

- `node deployment/tests/tracker-slack.mjs --adwatch --analysis` exercises the signed Slack flow, fixed web and ad responses, a two-period script, dashboard conflicts and a fresh conversation after restart on port 3335.
- `node --env-file=.env deployment/tests/tracker-slack.mjs --adwatch --live-ads --analysis` asks the configured model to analyze two synthetic 500-ad periods, create a reusable script and rerun it on port 3337. Append `--direct` for the coordinator alone or `--delegate` for an explicit handoff on port 3338. Append `--spot-check` to either mode for a short lookup of the same headline across both snapshots. Discovery stays simulated. Compare the routing, elapsed times, tool counts, missing copy and source coverage. Expect Beacon at 20/250 then 100/250 and Northwind at 0/249 known-copy ads in each period.
- `node --env-file=.env deployment/tests/tracker-slack.mjs --adwatch --live-ads --discover` uses real web research and live Discovery from a public website on port 3336. Configure MELON_CRAWL_URL and the web provider. Inspect the sources and recommendation.
- `node --env-file=.env --import tsx agents/competitor-ad-monitor/scripts/volume.ts` makes two live collections across five companies and two phrases. It verifies at least 500 total ad observations, compares exported counts and checks that no schedule was created. Results depend on available public inventory.

## Team brief cutover

Stop older writers and back up both the installation database and the persistent documents directory before upgrading. Keep workers on the same document storage, including when using PostgreSQL. First access through Documents or focus imports that audience's SQL focus under the existing lease. The import checks the text before marking the row migrated. A different existing draft and a nonempty legacy brief block import. Preserve both, reconcile them offline and retry. A cleared or missing file after migration never reloads old SQL text.

Check the same brief through focus and the local dashboard. The old row retains the cutover text and revision for rollback. To roll back, stop writers, copy any newer Markdown changes into the backed-up focus record, restore it without the migration marker and restart the old release. Preserve the Markdown copy before trying the upgrade again. The watchlist, schedule and run evidence remain in SQL.

The skill is resolved per session. In Bash the coordinator uses `/workspace/skills/adwatch__analyze/scripts/analyze.sh` and the analyst uses `/workspace/skills/analyze/scripts/analyze.sh`. Pass an export path and optional quoted literal phrase. Save large JSON summaries in private scratch and select relevant groups with jq. The optional phrase uses ASCII case folding. An unknown denominator yields a null share.

For the cross-thread judgment check run `node --env-file=.env deployment/tests/tracker-slack.mjs --adwatch --live-ads --analysis --strategy`. It restarts with Discovery disabled and uses a synthetic brief, decision and ad history.
