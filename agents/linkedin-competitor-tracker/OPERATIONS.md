# Tracker operations

## Install LinkedIn Tracker

1. Open [Create LinkedIn Tracker](https://api.slack.com/apps?new_app=1&manifest_json=%7B%22display_information%22%3A%7B%22name%22%3A%22LinkedIn%20Tracker%22%2C%22description%22%3A%22Track%20public%20LinkedIn%20posts%20and%20discover%20new%20and%20returning%20commenters%20and%20reactors%20in%20one%20shared%20watchlist.%22%2C%22background_color%22%3A%22%2318463c%22%7D%2C%22features%22%3A%7B%22bot_user%22%3A%7B%22display_name%22%3A%22LinkedIn%20Tracker%22%2C%22always_online%22%3Afalse%7D%7D%2C%22oauth_config%22%3A%7B%22scopes%22%3A%7B%22bot%22%3A%5B%22app_mentions%3Aread%22%2C%22chat%3Awrite%22%2C%22channels%3Ahistory%22%2C%22groups%3Ahistory%22%5D%7D%7D%2C%22settings%22%3A%7B%22event_subscriptions%22%3A%7B%22bot_events%22%3A%5B%22app_mention%22%2C%22message.channels%22%2C%22message.groups%22%5D%7D%2C%22interactivity%22%3A%7B%22is_enabled%22%3Atrue%7D%2C%22socket_mode_enabled%22%3Atrue%7D%7D) and select the workspace. If Slack asks for the manifest, paste [slack-manifest.json](slack-manifest.json). Install the app. It has its own identity and credentials, separate from Brand Partner.
2. In the private root `.env`, set `TRACKER_SLACK_TEAM` to the workspace ID, `TRACKER_SLACK_BOT_TOKEN` to the bot OAuth token and `TRACKER_SLACK_SIGNING_SECRET` to the signing secret from Basic Information. For local Socket Mode, generate an app-level token with `connections:write` and set `TRACKER_SLACK_APP_TOKEN`. Never reuse another bot’s credentials. Restart after changes.
3. Configure the backend model and `MONID_API_KEY`. Start `npm run dev` for local testing. The backend opens a separate Socket Mode connection per configured app on port 3211. For production HTTPS delivery, turn Socket Mode off and point events and interactions at `/eve/v1/slack/tracker`. Brand Partner keeps `/eve/v1/slack`. Use a running Eve backend for scheduled delivery.
4. Set `TRACKER_SLACK_CHANNELS` to a comma-separated list of trusted internal channel IDs and invite the tracker to those channels. An empty list disables tracker access through Slack. All members of authorized channels can view and change the shared tracker. Only enable channels that may share the same data. The tracker ignores direct messages.
5. Set `TRACKER_SLACK_NOTIFY_CHANNEL` to one of those IDs. If exactly one channel is authorized, it is the default destination. Without a valid destination scheduled collection is disabled. Restart after configuration changes. Mention the tracker with “Who are we monitoring?” to check routing without buying LinkedIn data. Follow up in the same thread without another mention.

One-time checks and reports requested in the notification channel reply in the originating thread. This also applies when continuing that thread from the dashboard. The tracker verifies the thread again before sending. If it disappears, check History for the issue. New dashboard-only requests, recurring tasks and existing schedules keep their configured destination. Each dynamic report runs in an isolated Eve session, even when it replies in an existing thread.

## Start a conversation

Use **+** in the local Chats sidebar for a dashboard-only chat. Open an existing Slack thread in Chats to continue that thread. The agent sees your dashboard message and replies in the original Slack thread. Anyone who can read the thread can see the reply. Continue in either place.

While a specialist works, Slack shows a progress message in the thread. The answer replaces it when ready. The researcher uses Melon Data for page reads, saved pages, interaction and web answers.

## Checks and reports

Saving a profile runs an initial check and keeps the existing schedule. **Off** means there is no recurring check. **Paused** keeps the timing for later. **Active** means the tracker checks saved profiles on schedule. If setup is incomplete, the tracker shows the blocker. Ask “Check weekdays at 9 am Berlin time” to start automatic checks.

Ask “Check the watchlist once in 30 minutes” or “Check once tomorrow at 09:00 Berlin time” to collect fresh LinkedIn data later. A one-time check sends a result even when nothing changes. It can coexist with a recurring schedule, including a paused one. Ask to move or cancel the pending check separately.

Ask “Every Friday at 09:00 Berlin time, summarize new participants from the last seven days using saved results” for an independent Slack report. It works while checks are off, reports gaps in coverage and makes no Monid requests. Pausing checks leaves reports in place.

Open **Schedules** in the local dashboard for all available agents. In Chats and Agents the same tab shows only the selected agent’s tasks across its conversations. See saved accounts in **Chats → Results → Watchlist**. Only configured one-time and recurring checks have schedule rows. Use the chat icon to change automatic checks or the **…** button to pause, reschedule, resume or remove an individual report.

## Reviewing saved data

Select the tracker in the Chats sidebar. You can review saved results and shared files before opening a thread. **Watchlist** shows saved accounts, automatic check status and the last watchlist check. Edit monitoring focus in **Workspace**. **Results** shows everyone in the saved history once, with links to their profile and a source post when available. Switch to **Posts** for published dates and engagement counts. People are ordered by the last newly discovered engagement. First seen and Last seen use the tracker’s discovery time, which can differ from when someone reacted or commented. Filter either date using local calendar days. CSV exports include UTC timestamps. Search and sort across the full list. Refresh reads saved data without contacting Monid. **Chat** and **Activity** stay specific to the conversation.

## Working files

The coordinator can run Bash and use file tools. Specialists use the tools declared for their tasks. Each specialist works in its own task and can also use Code Mode. The coordinator’s scratch files belong to the conversation. Use the focus editor for shared preferences. Scheduled digests use read-only tracker data.

## Compare conversations

Try “Which posts actually discuss literature screening, and who commented on the process?” The analyst can read the stored text beyond the report excerpt and compare several posts. It explains a direct, adjacent, unrelated or unclear match to the saved focus. A recruiting post mentioning clinical evaluation gives weaker evidence about screening than a post explaining how reviewers resolve conflicting decisions.

The tracker checks each saved excerpt against the original stored text. A post edit or focus change invalidates the interpretation. New reactions alone leave it reusable. The coordinator considers each person’s own comments and headline separately. It can still report engagement if post text is unavailable.

## Optional saved-results reports

Configure the Slack team and notification channel above. For report creation from Slack, add `channels:read` for public channels or `groups:read` for private channels and reinstall the Slack app if needed. The base manifest omits these optional scopes. Invite the bot to the source and delivery channels. [Slack channel membership](https://docs.slack.dev/reference/methods/conversations.members/) is checked when creating a report and again at dispatch. Loss of membership or a changed destination disables the report. An API error prevents delivery until verification succeeds. Reports created by the local operator require local workbench mode at dispatch.

Manage reports separately from watchlist checks. Remove reports before retiring a tracker or purging its data. Run the built backend with `eve start` for automatic delivery. After building, run `node deployment/tests/tracker-slack.mjs --report` from the repository root to verify cold restart and dashboard controls, then repeat with `--revoked` to verify access loss. Both use simulated Slack.

## Web research

The coordinator can delegate public website questions to an Eve task. The researcher has Bash, file tools, glob, grep and Code Mode in a task sandbox. For Melon Data use `WEB_TOOLS_PROVIDER=melon-data` and leave the global `TOOL_PROVIDER` unset. Set `DISCOVERY_BASE_URL` for `web_answer` and `MELON_CRAWL_URL` for `crawl`, `crawl_read` and `crawl_interact`. Configure `CRAWL4AI_API_TOKEN` if required. Restart after configuration changes.

The full interaction adapter supports clicks and JavaScript through the crawler’s `/execute_js` endpoint. Use an isolated crawler with public-only outbound access and no signed-in accounts. The agent receives instructions to avoid external changes. Browser interaction is not technically read-only. Scratch files and saved pages belong to the researcher task. Only the coordinator writes the shared focus.

## Suggest a focus from a website

Share your public website URL and ask “Read our website and suggest a monitoring focus.” The coordinator can ask the shared Web Researcher to check public pages, cite its sources and separate company claims from suggested targeting. Follow up in the same thread to refine the proposal. For example, “Which roles would you prioritize for clinical evaluation?” The researcher can reuse its previous task and working files.

Say “Save that focus” to apply the proposal. This updates the shared brief. It leaves the watchlist and schedule unchanged. Scheduled digests use saved observations and never launch web research.

## Monitoring focus

Tell the coordinator who matters in a sentence or two. All authorized connections share one optional `monitoring-focus.md` file. Edit it in the agent’s Workspace tab or from a Slack conversation in Chats. The brief informs the coordinator’s highlights and the post analyst’s interpretation. Everyone stays available, including participants whose roles are unknown.

The tracker ranks people before paging through results. It considers participation across accounts, previous observations, number of posts and comment evidence. Someone who both comments and reacts appears in both breakdowns and counts once toward the total. These signals do not establish purchase intent.

## Installation workspace

All connections to this installation use one SQL scope and one agent workspace. The dashboard and Slack coordinator edit the same `monitoring-focus.md`. A stale revision must be reopened before saving. Changing the focus invalidates cached interpretations. Clearing the watchlist keeps the focus. A full purge resets the focus and removes shared tracking history.

Conversations stay separate by thread. A new transport must authenticate callers and authorize access in the host before connecting to the installation. Never accept a data scope from a message. Deploy separate storage for unrelated clients. Repointing the Slack connection does not change or erase the installation's data.

Back up the documents volume and SQL together. Before upgrading a deployment with historical per-channel data, review which records can be shared. Legacy channel files and rows remain isolated and inactive. They are never automatically merged into the shared installation.

Checks stay manual until scheduled. An Eve schedule wakes once a minute to inspect the shared schedule in SQL. Only a due check triggers collection. Times default to Europe/Berlin. Pause recurring checks and cancel the pending one-time check before removing the bot. Interactive replies stay in their originating threads. Editing the schedule in another channel does not redirect scheduled notifications.

## Limits and failure handling

- Ten profiles maximum. Any authorized channel member can trigger paid calls. There are no tracker spending caps or approvals. One pending one-time check and one recurring cadence can coexist per installation. Matching times share one collection.
- One list page per profile, up to 20 personal or 50 company posts, and up to 100 participants per interaction type. The call counter tracks attempted Monid runs including screening. It excludes polling and reused results.
- A fresh zero count skips the corresponding participant lookup. Complete, matching counts can be reused for 48 hours during the three-day refresh window. Missing counts and partial results require another lookup. A participant swap at the same count can be missed if the post ages out before reconciliation.
- After a pause, unseen posts since onboarding are eligible for a first read within the last 90 days and available feed page. More activity can be missed. Never infer that a person has stopped engaging from absence. Dates refer to first observation when no provider timestamp exists.
- Failed reads produce coverage warnings. An uncertain request is not immediately replayed. A later refresh can incur new charges. Scheduled delivery retries a pending digest on the next firing using the same Eve idempotency key. A crashed refresh lock expires after one hour. After downtime one overdue check runs, then the next future occurrence is scheduled.
- The host SQL store persists scoped tracker records, including names, professional headlines, source links, event excerpts, analyses and summaries. Previews stay out of watchlist history and repeat counts. Pause recurring checks and cancel pending one-time checks to stop collection. Records remain until purged. Purging deletes the installation's tracker records including its watchlist. Slack messages, Eve session history, provider logs and backups have separate retention policies.
- The digest has read-only access. Cached interpretations are written by the specialist during interactive channel sessions. Other sessions can use saved results without editing them.

## Replay the example week

From the repository root with dependencies installed, run the [seven-day fixture](tests/monitor.test.ts). It uses the tracker’s collector and Results tables with an in-memory database and fictional LinkedIn responses. No API credentials, model or Slack connection are needed.

```sh
node --import tsx --test --test-name-pattern='modeled week' agents/linkedin-competitor-tracker/tests/monitor.test.ts
```

The first check reuses five feed reads from screening. The fixture checks the daily counts, including a quiet Thursday, a person who both comments and reacts, and six people who appear across accounts. To estimate data cost, multiply each count by the corresponding Monid price for your account.

| Request | First check | Six more checks | USD per call on 16 Dec 2026 |
| --- | ---: | ---: | ---: |
| Ploid profile or company feed | 5 | 30 | 0.003 |
| AnyAPI Fetchin reactions | 5 | 13 | 0.0025 |
| AnyAPI Fetchin comments | 3 | 8 | 0.00228 |
| Estimated data cost | $0.03434 | $0.14074 | |

These rates came from Monid’s endpoint inspection for the configured routes. Actual costs depend on the account, number of active posts and which counts change. The replay itself makes no paid calls.

## Local verification

From the repository root, run these checks with Node 24 and the workspace dependencies installed. The fixture uses port 3335 and synthetic credentials. Run each mode sequentially.

```sh
npm run build -- --filter=@melon/backend --filter=@melon/dashboard-host
npm test -w @melon/linkedin-competitor-tracker -w @melon/installation
npm run test:eve-tracker
node deployment/tests/tracker-slack.mjs --once
```

The recurring and one-time fixtures advance an isolated server clock to the Berlin firing time. Each intercepts Monid requests locally and sends Slack traffic to a loopback simulator. These checks do not certify live data availability, licensing, pricing or the quality of a configured model's judgments.

## Live Monid check

From the repository root, supply a profile or company URL to test post metadata. Supply a specific active post URL to test both reactions and comments. Each URL triggers billable requests. This command uses the production adapters and prints counts without saving participants or changing Slack settings.

```sh
node --env-file=.env --import tsx agents/linkedin-competitor-tracker/scripts/monid-smoke.ts --live https://www.linkedin.com/company/team-nb
```

A missing participant sample or a failed lookup returns a nonzero exit code. Check the coverage warnings before interpreting the sample.

## Slack thread replies

Use the shared Slack adapter. Enable both `message.channels` and `message.groups` under bot events and grant `channels:history` and `groups:history` alongside `app_mention` and `app_mentions:read`. Reinstall the app after changing scopes. Slack can deliver messages from channels the app joins. Restrict membership to trusted channels. Only authorized human replies in configured threads with active Eve sessions qualify for follow-up. Eve defers visible status and can end a side conversation turn silently with `no_reply`. Start a new conversation with a mention.
