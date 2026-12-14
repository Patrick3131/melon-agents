# Brand Partner operations

[Setup and examples](README.md) · [Workspace access](../../deployment/GETTING_STARTED.md#workspace-access)

## Eve extension

The [partner mount](host/eve/agent/extensions/partner.ts) connects this package to the host’s workspace, permissions and storage. Eve discovers the [coordinator tools](agent/tools) and [researchers](agent/subagents) under the `partner__` namespace. Add specialist behavior here. This package owns Slack delivery and roster permissions. The host supplies storage and workspace services.

Finish active research before upgrading from unprefixed tool names. Start a fresh task if an old task ID no longer resolves.

## Run locally

1. Follow [dashboard setup](../../deployment/GETTING_STARTED.md#dashboard) and configure [research providers](../../packages/tool-providers/README.md#research-specialists). Use a private root `.env`. Brand Partner runs in the shared backend.
2. Install the [Slack manifest](slack-manifest.json). Set `SLACK_BOT_TOKEN`, an app-level `SLACK_APP_TOKEN` with `connections:write`, and a random local `SLACK_SIGNING_SECRET` shared by the Socket Mode bridge and Eve.
3. Set `PARTNER_SLACK_TEAM` to the workspace ID. Use comma-separated member IDs for `PARTNER_SLACK_USERS` and `PARTNER_SLACK_EDITORS`. For channels, invite the app and add internal channel IDs to `PARTNER_SLACK_CHANNELS`. Leave blank for DMs only.
4. Map member or channel IDs to roster names in `PARTNER_ROSTERS`, for example `{"U12345678":["main"]}`. Run `npm ci` and `npm run dev`. Restart after configuration changes.

## Slack delivery

Use one connection per app. The development backend starts Socket Mode on port 3211. For a separately started local backend, run `npm run slack`. Remove `SLACK_APP_TOKEN` and restart to pause delivery. Revoke tokens or uninstall to disconnect.

For direct HTTPS webhooks, disable Socket Mode, use Slack's actual signing secret and route events and interactions to `/eve/v1/slack`. Keep the dashboard and other Eve routes private.

The manifest grants mentions, replies and DM history. Eve loads up to 20 authorized human messages since the previous reply when available. Review [Slack thread permissions](https://docs.slack.dev/reference/methods/conversations.replies/) before adding `channels:history` or `groups:history`. Reinstall after scope changes. Channels never inherit editor privileges.

Mention the app on every channel follow-up. Include exact quotes when history is unavailable. The same speaker can continue a specialist task. A new speaker gets a separate researcher.

## Roster storage

Use one backend writer. Back up the entire persistent directory securely. The default roster root is `apps/backend/.eve/.workflow-data/partner-workspace/TEAM_ID/`.

**Shared profile** — Save JSON front matter and Markdown notes in `creators/ivy.md`.

```md
---
{"id":"ivy","name":"Ivy","rosters":["main"]}
---
Travel diaries, natural light and lightweight equipment.
```

Optional fields include `profile`, `aliases`, `formats`, `categories`, `markets`, `proof` and `archived`. Saves check revisions and replace files atomically. Archive before removal. Stop the writer before restoring a reviewed backup from history.

**Exclusions** — A `policies/ivy.json` file can contain `{"excluded":["conflict.example"],"holds":[]}`. Missing policy means unconfirmed. Invalid policy puts the creator on hold. Each roster request investigates up to three eligible profiles and skips blocked candidates.

**Commercial records** — Managers can maintain `private/ivy.json`. Only editors in DMs with access to all of Ivy's rosters can read it. Omit unused fields.

```json
{
  "insights":{"source":"Creator export","asOf":"2026-10-01","consentUntil":"2026-12-31","notes":"Reviewed reach by format"},
  "rates":{"source":"Manager","asOf":"2026-10-01","approvedUntil":"2026-12-31","notes":"Quote usage separately."},
  "relationships":[{"domain":"example.com","owner":"Alex","asOf":"2026-10-01","source":"CRM","notes":"Check before pitching."}]
}
```

The reader filters expired approvals and relationships by domain, and flags insights older than 90 days. Deleting the file stops future reads. Manage Slack messages, Eve history and backups separately.

## Research and testing

The default sample region is US. Verify audience geography separately. Each specialist has its own citation IDs. The server checks citations and reuses creator evidence for up to 30 days and other evidence for one hour. Expiry limits reuse without deleting records.

After building, run these optional model-backed checks from `apps/backend`. Slack traffic uses signed local fixtures. Model calls may incur charges.

```sh
node --env-file=../../.env ../../agents/brand-partner/scripts/test-partner-slack.mjs
npm run eval -- partnership clarification meeting --timeout 180000
```
