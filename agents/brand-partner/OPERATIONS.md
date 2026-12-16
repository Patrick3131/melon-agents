# Brand Partner operations

[Setup and examples](README.md) · [Workspace access](../../deployment/GETTING_STARTED.md#workspace-access)

## Eve extension

The [partner mount](host/eve/agent/extensions/partner.ts) connects this package to the host’s workspace, permissions and storage. Eve discovers the [coordinator tools](agent/tools) and [researchers](agent/subagents) under the `partner__` namespace. Add specialist behavior here. This package owns Slack delivery and roster permissions. The host supplies storage and workspace services.

The coordinator sends a public question directly to a creator, brand or contact researcher. Eve keeps each task available for follow-ups. A cancelled or expired task needs a new call. Researchers choose their own tools. Web Answer can be used directly, with search or crawl available for extra detail.

## Run locally

1. Follow [dashboard setup](../../deployment/GETTING_STARTED.md#dashboard) and configure [research providers](../../packages/tool-providers/README.md#research-specialists). Use a private root `.env`. Brand Partner runs in the shared backend.
2. Install the [Slack manifest](slack-manifest.json). Set `SLACK_BOT_TOKEN`, an app-level `SLACK_APP_TOKEN` with `connections:write`, and a random local `SLACK_SIGNING_SECRET` shared by the Socket Mode bridge and Eve.
3. Set `PARTNER_SLACK_TEAM` to the workspace ID. List approved member IDs in `PARTNER_SLACK_USERS`, separated by commas. For channels, invite the app and add internal channel IDs to `PARTNER_SLACK_CHANNELS`. Leave blank for DMs only.
4. Run `npm ci` and `npm run dev`. Restart after configuration changes. Roster settings are optional.

## Slack delivery

Use one connection per app. The development backend starts Socket Mode on port 3211. For a separately started local backend, run `npm run slack`. Remove `SLACK_APP_TOKEN` and restart to pause delivery. Revoke tokens or uninstall to disconnect.

For direct HTTPS webhooks, disable Socket Mode, use Slack's actual signing secret and route events and interactions to `/eve/v1/slack`. Keep the dashboard and other Eve routes private.

The manifest grants mentions, replies, DM history and private-channel history (`groups:history`). Eve loads up to 20 authorized human messages since the previous reply when available. For public-channel threads, add [`channels:history`](https://docs.slack.dev/reference/methods/conversations.replies/). Reinstall the app after changing scopes.

Eve keeps one session per Slack thread. Mention the app on every channel follow-up. Include exact quotes when history is unavailable. The same speaker can continue a specialist task. A new speaker gets a separate researcher.

## Inspect Slack conversations

On a trusted local machine, open **Chats → Brand Partnerships**. The operator can inspect approved channel sessions. With exactly one approved user, their DMs are also visible. Tell users who can access that machine. Adding a second user hides DMs. Shared research notes remain available.

Open a row to read messages and inspect activity. Refresh to see new replies or continue in Slack. The index starts on the next accepted message. A new Eve session in the same thread gets a separate entry. Expired history cannot be recovered here.

## Slack research

One Slack connection has one shared research workspace. Approved users can read and write the same notes in DMs and channels, even when no channel is configured. Adding a teammate gives them access to existing notes. Use one connection per trusted team. Keep message transcripts, confidential terms and private records out of shared files.

After upgrading, start a new DM thread if the old session reports a workspace change. Legacy personal and per-channel files remain in storage and are never automatically shared. See [Workspace access](../../deployment/GETTING_STARTED.md#workspace-access) for local inspection.

### Team outreach

Use the existing `brands/<domain>.md` note. Ask the coordinator in a DM or approved channel to record a real interaction. Keep team history separate from published evidence.

```md
## Outreach

- 2026-12-10 — Sarah pitched Max. The buyer asked for a follow-up in January.
```

Team members can consult this note across creators. Drafts do not establish that outreach was sent. No separate roster is required. Existing workspace guides are preserved on upgrade. If a custom guide still limits files to public information, update it to allow team outreach before recording any.

For a future Sheets integration, map brand domain, creator, owner, date and outcome from a dedicated team workbook. Use a read-only server identity and a fixed range. Keep the sheet authoritative and report unavailable history on failure. No connector is installed by default.

## Shared roster and optional imports

In a DM or approved channel, ask the coordinator to update `documents/roster.md`. It links to creator profiles under `documents/creators/`. No editor role or approval button is needed.

Leave `PARTNER_ROSTERS` unset unless you have an existing read-only export. To allow the same list in a DM and a channel, map both IDs to its slug, for example `{"U12345678":["main"],"C12345678":["main"]}`. Only include team-visible profiles. The agent cannot edit the import or read legacy commercial records. It does not automatically merge imports into the Markdown roster.

Store imports under `apps/backend/.eve/.workflow-data/partner-workspace/TEAM_ID/` for local development.

**Shared profile** — Save JSON front matter and Markdown notes in `creators/ivy.md`.

```md
---
{"id":"ivy","name":"Ivy","rosters":["main"]}
---
Travel diaries, natural light and lightweight equipment.
```

Optional fields include `profile`, `aliases`, `formats`, `categories`, `markets`, `proof` and `archived`.

**Exclusions** — A `policies/ivy.json` file can contain `{"excluded":["conflict.example"],"holds":[]}`. Missing policy means unconfirmed. Invalid policy puts the creator on hold. Include the brand domain when checking an import. Blocked profiles are omitted and a hold prevents contact delegation for that selection.

## Research and testing

Specify a market for ad sampling. A sample shows what appeared in that search, not market share or hiring intent. The dashboard reads provider links and gaps from the linked Eve sessions. Slack uses conversational replies. Both channels share the same specialist instructions.

Researchers can save selected public evidence under `research/` and link it from creator and brand notes. Examples include dated ad and post records in JSONL, transcript passages with timestamps and page excerpts with URLs. Saving is selective. A crawl cache path or temporary Eve file is usable only in its original session while retained. The dashboard editor handles UTF-8 files up to 1 MiB. Agents can use normal file tools and shell pipelines directly in `/workspace/documents`.

For a repeatable check without external research or a live Slack post, run `npm run test:eve-partner` from the repository root. The simulator extracts a long transcript, saves a timed segment through Code Mode, then checks both from another thread.

After building, run these optional model-backed checks from `apps/backend`. Slack traffic uses signed local fixtures. Model calls may incur charges.

```sh
node --env-file=../../.env ../../agents/brand-partner/scripts/test-partner-slack.mjs
npm run eval -- signing partnership clarification meeting discovery shortlist --max-concurrency 1 --timeout 180000
```
