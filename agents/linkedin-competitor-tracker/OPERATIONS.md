# Tracker operations

## Install LinkedIn Tracker

1. Open [Create LinkedIn Tracker](https://api.slack.com/apps?new_app=1&manifest_json=%7B%22display_information%22%3A%7B%22name%22%3A%22LinkedIn%20Tracker%22%2C%22description%22%3A%22Track%20public%20LinkedIn%20posts%20and%20discover%20new%20and%20returning%20commenters%20and%20reactors%20in%20one%20shared%20watchlist.%22%2C%22background_color%22%3A%22%2318463c%22%7D%2C%22features%22%3A%7B%22bot_user%22%3A%7B%22display_name%22%3A%22LinkedIn%20Tracker%22%2C%22always_online%22%3Afalse%7D%7D%2C%22oauth_config%22%3A%7B%22scopes%22%3A%7B%22bot%22%3A%5B%22app_mentions%3Aread%22%2C%22chat%3Awrite%22%2C%22channels%3Ahistory%22%2C%22groups%3Ahistory%22%5D%7D%7D%2C%22settings%22%3A%7B%22event_subscriptions%22%3A%7B%22bot_events%22%3A%5B%22app_mention%22%2C%22message.channels%22%2C%22message.groups%22%5D%7D%2C%22interactivity%22%3A%7B%22is_enabled%22%3Atrue%7D%2C%22socket_mode_enabled%22%3Atrue%7D%7D) and select the workspace. If Slack asks for the manifest, paste [slack-manifest.json](slack-manifest.json). Install the app. It has its own identity and credentials, separate from Brand Partner.
2. In the private root `.env`, set `TRACKER_SLACK_TEAM` to the workspace ID, `TRACKER_SLACK_BOT_TOKEN` to the bot OAuth token and `TRACKER_SLACK_SIGNING_SECRET` to the signing secret from Basic Information. For local Socket Mode, generate an app-level token with `connections:write` and set `TRACKER_SLACK_APP_TOKEN`. Never reuse another bot’s credentials. Restart after changes.
3. Configure the backend model and `MONID_API_KEY`. Start `npm run dev` for local testing. The backend opens a separate Socket Mode connection per configured app on port 3211. For production HTTPS delivery, turn Socket Mode off and point events and interactions at `/eve/v1/slack/tracker`. Brand Partner keeps `/eve/v1/slack`. Use a running Eve backend for scheduled delivery.
4. Set `TRACKER_SLACK_CHANNELS` to a comma-separated list of trusted internal channel IDs and invite the tracker to those channels. An empty list disables tracker access through Slack. All members of authorized channels can view and change the shared tracker. Only enable channels that may share the same data. The tracker ignores direct messages.
5. Set `TRACKER_SLACK_NOTIFY_CHANNEL` to one of those IDs. If exactly one channel is authorized, it is the default destination. Without a valid destination scheduled collection is disabled. Restart after configuration changes. Mention the tracker with “Who are we monitoring?” to check routing without buying LinkedIn data. Follow up in the same thread without another mention.

One-time checks and reports requested in the notification channel reply in the originating thread. This also applies when continuing that thread from the dashboard. The tracker verifies the thread again before sending. If it disappears, check History for the issue. New dashboard-only requests, recurring tasks and existing schedules keep their configured destination. Each dynamic report runs in an isolated Eve session, even when it replies in an existing thread.

## Optional saved-results reports

Configure the Slack team and notification channel above. For report creation from Slack, add `channels:read` for public channels or `groups:read` for private channels and reinstall the Slack app if needed. The base manifest omits these optional scopes. Invite the bot to the source and delivery channels. [Slack channel membership](https://docs.slack.dev/reference/methods/conversations.members/) is checked when creating a report and again at dispatch. Loss of membership or a changed destination disables the report. An API error prevents delivery until verification succeeds. Reports created by the local operator require local workbench mode at dispatch.

Manage reports separately from watchlist checks. Remove reports before retiring a tracker or purging its data. Run the built backend with `eve start` for automatic delivery. After building, run `node deployment/tests/tracker-slack.mjs --report` from the repository root to verify cold restart and dashboard controls, then repeat with `--revoked` to verify access loss. Both use simulated Slack.

## Web research

The coordinator can delegate public website questions to an Eve task. The researcher has Bash, file tools, glob, grep and Code Mode in a task sandbox. For Melon Data use `WEB_TOOLS_PROVIDER=melon-data` and leave the global `TOOL_PROVIDER` unset. Set `DISCOVERY_BASE_URL` for `web_answer` and `MELON_CRAWL_URL` for `crawl`, `crawl_read` and `crawl_interact`. Configure `CRAWL4AI_API_TOKEN` if required. Restart after configuration changes.

The full interaction adapter supports clicks and JavaScript through the crawler’s `/execute_js` endpoint. Use an isolated crawler with public-only outbound access and no signed-in accounts. The agent receives instructions to avoid external changes. Browser interaction is not technically read-only. Scratch files and saved pages belong to the researcher task. Only the coordinator writes the shared focus.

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

A missing participant sample or a failed lookup returns a nonzero exit code. The provider can return an HTTP 429 within a completed Monid job. A 429 stops further paid requests in that collection. Retry at the next check or on explicit request. Only an existing job’s read-only status poll can retry once after a short backoff.

## Slack thread replies

Use the shared Slack adapter. Enable both `message.channels` and `message.groups` under bot events and grant `channels:history` and `groups:history` alongside `app_mention` and `app_mentions:read`. Reinstall the app after changing scopes. Slack can deliver messages from channels the app joins. Restrict membership to trusted channels. Only authorized human replies in configured threads with active Eve sessions qualify for follow-up. Eve defers visible status and can end a side conversation turn silently with `no_reply`. Start a new conversation with a mention.
