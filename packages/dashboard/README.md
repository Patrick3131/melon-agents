# Melon dashboard

Shared Next.js workbench and Eve chat for Melon Agents. Follow the [design reference](../../DESIGN.md) and [runtime guide](../../deployment/EVE_RUNTIME.md).

## Mount the dashboard

Import `@melon/dashboard/styles.css`. Add `@melon/dashboard/chat.css` for conversations. Include `@melon/dashboard` and `@melon/agent-contract` in Next.js `transpilePackages`. Run `node packages/dashboard/scripts/verify.mjs` to test the packed dashboard in an isolated Next.js app. To update a local consumer that already uses both packages from its vendor directory, bump changed package versions and run `node packages/dashboard/scripts/install.mjs <consumer-path>` from the repository root. This verifies both archive digests and updates the consumer lockfile.

| Surface | Component | Server route |
| --- | --- | --- |
| Full dashboard | Mount `Workbench` from `@melon/dashboard/workbench` once in the persistent layout. Pass the first two path segments as `section` and `selected`. | Use the packed host for its socket-aware API routes, including catalog, conversations, activity and collections. |
| Chats | `SessionChat` from `@melon/dashboard/chat` at `/chat` and `/s/[sessionId]` | Mount `sessionProxy` from `@melon/dashboard/session-proxy` at `/eve/v1/[...path]`. |

The dashboard opens All chats & runs at `/activity`. Filter by `?type=chats` or `?type=runs`. Each expandable team has its own `/activity?team=<group>`, `/workspace?team=<group>` (files and tables) and `/schedules?team=<group>`. Independent agents use `?agent=<id>`. Link directly to `/agents/<id>`, `/chat/<id>`, `/s/<session>#turn-<id>` or `/runs/<id>`. Only an explicitly shared collection joins resources across agents. A group selects the UI context. The backend still authorizes each operation.

Set `MELON_DASHBOARD_ORIGIN` on the backend to the trusted operator origin for exact-turn `dashboardUrl` links in MCP responses. An unresolved turn or unavailable origin omits the link. External conversations continue through the originating client. For a dashboard-only chat, set `conversations.dashboardChat` to `true`. Supply `conversations.recordLink` to link a completed local action to a record in one of the agent’s published resources.

The host serves a single operator per origin. Finder uses `/api/catalog?summary=1` and loads `?agent=<id>` on demand. Only pinned destinations (including file names) and theme persist across sessions. Draft text, expanded folders and sidebar preferences stay in the tab. General search also queries the authorized activity and file readers. All agents and New chat search the published directory locally. When no direct match exists, task suggestions show the matching words and open the agent without requesting a specialist or skill. Separate operators need isolated sessions and origins. Provide an optional `dashboardTitle` alongside `agentViews` for installation branding.

The workbench stays mounted while navigating. Its tab-local query client reuses recent reads for 10 seconds and retains inactive results in memory for two minutes. Transcripts recheck access on reopen, with live updates from Eve. Sending work refreshes the relevant history, and completion invalidates shared files, results and schedules. The Next.js host reuses its data-free route shell for one minute. API responses remain outside the browser HTTP cache.

Keep credentials server-side. Authenticate operators before sharing the dashboard. Key each chat by recipient and session. Provide the recipient name, optional description and per-coordinator `baseUrl`, `sessionBase` and `newSessionHref`. Set `newRunHref` and `sessionBase` on Workbench to link to chat.

## Inspect an agent

Open a member’s name for its profile or expand the adjacent chevron for delegated specialists. **Overview** shows the selected role’s purpose, model, thinking, context window when known, named resources and published integrations. An inherited setting names its source. Missing runtime information stays unknown.

**Tools**, **Skills** and **Runtime** share a filterable list and a detail pane. The filter and reading position belong to the selected role and panel. On narrow screens use the return link above the detail. A fragment such as `#role/<role>/tools/<catalog-key>` opens one item. Encode both IDs. A removed item shows an unavailable message.

**Connections** in the team sidebar compares member configurations without contacting any services. A dash means the integration is unlisted for that member. Open a member to check dashboard actions. **Refresh tools** clears the previous actions before rechecking the operator’s access. Other sessions show only configuration. Incoming channels and connections used for actions have separate rows.

## Add an agent

Define the product in `agents/<id>/definition.ts` and register its installation in [agents.config.ts](../../deployment/agents.config.ts). Each hosted agent exports an Eve extension. Match `eve.mount` to the filename under `host/eve/agent/extensions/` and use local names for tools and specialists. See the [audit definition](../../agents/ad-destination-audit/definition.ts) and [mount](../../agents/ad-destination-audit/host/eve/agent/extensions/audit.ts).

Use `projectEve` from `@melon/agent-contract/eve` for registered products and `sessionDefinitions` for authorized session views. Reuse Eve's static tools, roles, skills and model information. Never invoke privileged resolvers while building a public catalog.

| Field | Publish |
| --- | --- |
| `eve.lead`, `eve.subagents` | Stable role IDs, labels, scopes and approved instructions |
| `eve.publicSystemPaths` | Reviewed paths only. Their full contents become public. |
| `eve.dynamicTools[slug]` | The resolver's public descriptions and Zod schemas |
| `roleIds` | Roles that use each tool. Omit for a parent-only listing. |
| `entryPoints`, `agentIds` | Launch channels and links to independently registered agents |

The runtime enforces permissions. Role selection only changes the catalog view. Encode IDs in links such as `/agents/<id>#role/<role>/tools`.

## Publish scripts and checks

Use `meta.behaviors` in the agent definition for product logic that affects what an agent can do, what changes or where results go. See the [monitor registry](../../agents/competitor-ad-monitor/system.ts). This is read-only documentation. The dashboard never executes a descriptor or reads a source path.

```ts
import type { AgentBehavior } from "@melon/agent-contract";

export const behaviors: AgentBehavior[] = [{
  id: "export", kind: "script", name: "Build an analysis dataset",
  trigger: "When an analyst exports saved results",
  description: "Groups ads by platform and ID and writes a private JSON Lines file.",
  source: "agent/lib/dataset.ts",
  roleIds: ["coordinator", "ad_analyst"], tools: ["results"],
}];
```

- Import the list into `definition.ts` and pass it as `meta: { behaviors, ... }`. Keep IDs stable for links like `/agents/<id>#how-it-works/export`.
- Use `script`, `check`, `hook`, `automation`, `integration`, `storage` or `handoff`. Describe the trigger, input, consequence and any limits or exceptions. Skip generic runtime primitives.
- Link local tool names before the mount prefix, affected role IDs and other behavior IDs via `related`. The dashboard shows links in both directions. Omit roles for a system-wide action. Relationships do not prescribe an execution order.
- Use package-relative source labels. To show a script's contents, set `skill` to an existing public bundle name and `source` to its file key. Use `instructions` for reviewed static guidance. Never publish credentials, session data or private workspace files.
- Keep this list current when behavior changes. New scripts and checks require registration. Open **Runtime → Execution** for declared phases, concurrency and runtime schedules. Open the team’s **Schedules** for configured tasks.

## Chats

Set `meta.conversation` with a text input `field` and `placeholder` for a conversational product. Mount Workbench at `/chat/<agent>` and `/s/<conversation>`. The host must bind each follow-up to the same authorized Eve session. `ChatSurface` shares layout, history and composer placement with native `SessionChat`. Restricted hosts provide validated content and keep the raw stream server-side.

## Agent results

Text and JSON render automatically. Register a lazy `AgentView` in [agent-views.config.ts](../../deployment/agent-views.config.ts) for custom results or labels. Keep styles and React components in the agent's browser entry point. The last visible completed tool call with `dashboardResult` supplies `data` alongside the assistant's `message`.

## Read a run

`createEveRuns` takes an authenticated client, a session discovery function and a root display name. Return a revision that changes with the stream. Each retained turn becomes a run.

**Execution** groups calls and usage by actor. **Activity** shows individual events and failures. Use stable event IDs, `parent` for grouping, `data.actor` for assignment and `actor-end` for completion. Keep committed outputs separate. Enable `streamActivity` only with stream, summary and event-detail endpoints.

## Recover interrupted work

When `canResume` is true, send the last `workflowId` to `POST /api/runs/:id/resume`. A single replacement workflow can claim the attempt. Committed results stay on the run. Unfinished calls may repeat with fresh context.

## Workspace browser

Use `groups` to organize agents into teams. Team membership is navigation metadata and grants no access. Each team expands independently to show its members, five recent chats and links to Chats & runs, Files & tables and Schedules. Before any activity, the feed offers up to three agents with their purpose and a direct way to start. New chat shows all available recipients and lets operators choose by task. New schedule opens an empty draft with a timing example for agents that support scheduling. The URL identifies the current member, file, sheet, record or transcript. Local pins reopen published destinations. Independent agents appear beneath the teams and in All agents.

See [workspace access](../../deployment/GETTING_STARTED.md#workspace-access) for file scope, editing and history. Documents cannot grant approvals or replace evidence.

The processing label uses [Beautiful UI Shimmer](https://www.beautifului.dev/r/shimmer.json) under its [MIT license](components/ui/beautiful-ui.LICENSE).

## Role access

Publish safe display text in `meta.access`. Each row has a resource, an actor (the stable role ID), actions, scope and status. Use an empty string for unused details. The member profile shows the selected role’s declared rows by exact actor ID. An optional `resourceId` links a row to a published folder or table on that agent. Missing combinations are unspecified. Workspace tools can also operate on private scratch files, so the dashboard never infers permissions from tool names.

These declarations describe configured access. Session authorization stays in the host. Keep private paths, credentials and document contents out of the public catalog.

### Compact chat

Use the `@melon/dashboard/compact-chat` export or pack `packages/dashboard/compact` as `@melon/chat-ui` for a React app without the dashboard. Mount one client ChatHost keyed by the authenticated operator. Pages register eligible destinations with useChatPage(workspace, destinations). Supply the authorized same-origin endpoint, assignment revision, name, agent, scope, role and optional removable reference per destination. The server validates access on every read and write. An optional same-origin handoff uses only the saved ID and scope ID. On entry, match the destination and check membership before opening the transcript.

The host keeps pending turns and drafts in memory. A 202 with a valid conversation ID confirms acceptance. Return a JSON error of denied on definitive access loss or not_dispatched only with positive proof the provider never received the turn. Unknown outcomes require manual history review. Dashboard and compact threads share inline tool rows with a status and optional display summary. Raw tool payloads stay out of chat. The compact renderer supports Markdown tables, bare links, host-supplied link labels and copying replies.

While a turn runs, follow-ups wait locally in the open conversation. Select an item to steer now or remove it before dispatch. Idle dispatch uses Eve queue mode. Keep the chat open until delivery. A compact draft pauses while its panel is closed. No pending message is stored on the server before dispatch. Supported chat bridges must forward the optional turnPolicy and preserve the original idempotency key.

## Shared results and workspace schedules

A result provider can publish an optional audience and one item per row in the same order. Give each item a stable ID, title and chronological contributions. For each contribution, call the dashboard resolver with its agent and session. Include the returned `conversationId` and `readOnly` alongside the exact `turnId`. If access is denied, omit all three fields. CSV contains the display columns only.

With recipients configured, **Ask about this** opens a draft for the last contributor. The operator can change agents, start a new linked chat, continue a writable dashboard conversation or remove the reference. External and scheduled sources open for inspection only. The question and selection stay together in tab storage. The dashboard re-reads the collection before sending. Only the typed message and optional collection name and item ID go to the recipient. The receiving agent needs read access to that collection.

An installation can register a workspace schedule adapter and audience alongside an owner reminder adapter. Scope them separately. Dashboard mutations use the selected collection, name and immutable schedule ID. A run can link a contributing turn to its exact result. Runtime clocks stay in **Runtime → Execution**.

Profile counts cover registered tools and published skills for each role. Connected actions appear separately since access varies by session.

Use the installation’s `integrations` callback for public channel and service descriptors, and `connections` for operator-only live discovery. Supply display-safe service names, operation descriptions, inputs and role IDs. The workbench keeps these out of the public catalog. The connection authenticates again at execution.

For a managed MCP account, open the member’s **Connections** view and select **Connect**. The browser returns to that member after consent. **Reconnect** renews the same account. **Disconnect** removes it across eligible members. Independent service identities remain separate. Use **Refresh tools** to see newly published operations. Select an action to review its inputs and effects.
