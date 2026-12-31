# Eve runtime and workspace boundaries

Use Eve first. Keep adapters only for gaps covered by regression tests. Remove superseded callers and exports once both hosts pass.

## Tool files

| Owner | Location |
| --- | --- |
| Agent coordinator | `agents/<id>/agent/tools/` |
| Specialist | `agents/<id>/agent/subagents/<role>/tools/` |
| Standalone entry point | `agents/<id>/standalone/tools/` |
| Host registration | `apps/backend/agent/tools/` |
| Reusable Eve behavior | `packages/agent-runtime/` |
| Shared provider integrations | `packages/tool-providers/` |

Follow [Eve’s tool discovery convention](https://eve.dev/docs/tools). Name each file after its tool. The `melon/one-tool-per-file` lint rule counts both `defineTool()` and `defineWorkflowTool()`. A session-dependent tool can export `defineDynamic()` in the same file. A dynamic provider can supply a set of tools from one factory.

Keep business logic and helpers in `lib/`. When multiple agents need the same tool, import its public package export from each role that needs it. The [boundary tests](tests/boundaries.test.ts) check registration locations and reject imports between agents.

The dashboard shows shared root tools and the selected mount's own tools. Each installation registers its dashboard scheduler transports through `scheduleTool` and `workspaceSchedules.adapter`. The catalog omits those transports for every agent. Keep the agent-facing schedule tool in the role's tool list.

When an installation provides connected tools, use **Tools → Refresh tools** to discover current grants. **MCP only** limits the list to service actions. An empty list describes this dashboard connection. Other callers can have different permissions.

## Shared chat views

The dashboard reads a scoped directory from `/api/catalog?summary=1`. Pass the operator headers from the trusted dashboard adapter to see permitted file and data registrations. Choose a name for the full profile. Activity groups authorized chats and runs and can open a specific turn. The workspace API checks every read and write.

Register views as `resources` on the installation. Keep readers with the agent or its installation. Select a view through `results=1&resource=<id>` on the conversations endpoint. Apply filtering and sorting before paging. CSV export uses every authorized matching row. Folder mounts expose only their approved metadata. Session messages, activity and scratch files stay separate.

A local operator can send follow-ups to an authorized thread through Eve’s attached session. The server derives the mount and original destination from the indexed conversation. The operator’s message enters the session and the reply is delivered to the original thread. Opting into `conversations.dashboardChat` enables fresh dashboard-only sessions using the workbench channel’s `from` address. These use the same agent tools and shared data. No Slack identity is fabricated. See the signed tracker baseline fixture for both directions and retry behavior.

## Agent packages

Register server entries in [agents.config.ts](agents.config.ts). The shared views work by default. Only register a lazy view in [agent-views.config.ts](agent-views.config.ts) for custom rendering. Each hosted package exposes an Eve extension from `agent/`. The agent’s `host/eve/` contains its mount and application-level adapters. Shared assessment tools, instrumentation, sandbox and session delivery live in `packages/agent-runtime`.

Eve resolves mounts by path and compiles workflows inside its app. The backend build stages the generic host and selected host adapters in a temporary directory. Duplicate slots fail the build. Only server output and prepared sandbox templates are installed. Eve 1.30 embeds the temporary build directory in sandbox metadata. [The build](../apps/backend/scripts/stage.ts) resolves the recorded app roots from the server’s working directory at startup. Start the server from the backend directory beside the installed templates. On Eve upgrades, verify the output format with a relocated fixture and remove the adjustment once Eve handles relocation. Run `npm run build -w @melon/backend` or `npm run eval -w @melon/backend -- <name>` to use the assembled app.

Eve scopes tools and specialists by mount. The catalog matches inspected slots to local metadata and qualifies dynamic tools that inspection cannot enumerate. The dashboard keeps the full ID in tool details. The optional CLI and MCP package builds separately in `dist/standalone`.

Eve uses the mount path in workflow and child IDs.

## Shared code

- Keep [workflow entry points](../apps/backend/src/execute.ts) at stable paths. Eve includes paths in workflow and step IDs. Put coordination and recovery in [runs](../apps/backend/src/runs).
- Keep document storage, permissions, tools and the session guard together in [workspace](../apps/backend/src/workspace).
- Share provider setup and model resolution across agents. Keep assessment tools, callbacks and instrumentation in [assessment](../packages/agent-runtime/assessment).
- Group [dashboard components](../packages/dashboard/components) by feature. Hosts import the public package exports so internal moves stay local.

## Ownership and regression checks

| Eve capability | Melon responsibility | Check |
| --- | --- | --- |
| Agent definitions | Register product IDs, inputs, reports and access rules. Publish reviewed dynamic tool schemas without calling privileged resolvers. | `eve-catalog.test.ts`, dashboard role tests |
| Turns, structured output and compaction | Configure endpoints and validate evidence. | Audit assessment tests |
| Investigator sessions and cancellation | Reserve each target until evidence is accepted. Callbacks live in one backend process. After restart, resume from committed targets. | `coordination.test.ts`, `resume.test.ts` |
| Declared researchers and tasks | Continue with Eve’s task ID. Resolve instructions and tools from the same turn scope using [dynamic capabilities](https://eve.dev/docs/guides/dynamic-capabilities). Read evidence from recorded provider calls. | `test:eve-partner`, `test:eve-conversation` |
| Dashboard cancellation | Melon owns run status outside Eve. Check it once at a time and use Eve cancellation for the affected turn or dedicated assessment session. | `run-cancellation.test.ts`, audit fixture |
| Workflows, streams and selectors | Use Eve’s client with `operationId` for creation and `idempotencyKey` for sends. Resume accepted deliveries by ID. Persist client state, reports, approvals, ownership, paid calls and redacted events. | Management and resume tests |
| Channel inspection | Index human root sessions on `delivery.consumed` and scheduled results from Eve delivery receipts. Recheck access, then project a read-only snapshot with `sessions.attach` and `conversationOf`. | `conversations.test.ts`, signed Slack fixture |
| Slack webhook and thread context | Use shared `agentSlack` for every installation. Match the explicit mount before exposing a conversation, tool or workspace. Bridge local Socket Mode, filter history and enforce team, user and channel access. A mention starts a thread. For ordinary replies from authorized users in permitted channels, use Eve’s `isSubscribed()`, deferred status and Slack-only `no_reply`. | `reviews.test.ts`, `tracker-slack.mjs`, `test:eve-partner` |
| Sandbox, file tools and hooks | Mount only the authorized directory at `/workspace/documents`. Verify write origin at the proxy. | `documents.test.ts`, proxy tests |
| Research tools | [Providers](../packages/tool-providers/README.md) normalize sources and protect credentials. Enforce approvals outside prompts. | Provider and Brand Partner tests |
| CLI and MCP | The standalone audit shares hosted execution code but has no dashboard or hosted document access. | `verify:agent`, `test:eve-audit` |

Set model IDs at the top of each agent’s root `config.ts` (see [Tracker](../agents/linkedin-competitor-tracker/config.ts)). Leave `lead` undefined for the deployment default. Each undefined subagent inherits the lead. Use local Eve names such as `post_analyst`. Keep the model IDs on the configured provider. Use the endpoint’s native IDs for OpenAI-compatible deployments and provider-prefixed IDs for Gateway. The deployment context window applies only to its matching model. Rebuild after edits. The dashboard shows the configured selection, while execution details show reported usage.

Hosted sessions identify the installation through the trusted `melonMount` auth attribute. Set it for every entry point, including scheduled and internal sessions. Keep provider credentials in the shared runtime config and agent-specific environment reads in the agent’s root config.

Configure dynamic Eve subagents with a model ID. Register the configured OpenAI-compatible IDs with the AI SDK default provider and leave other models on their existing provider. The model adapter sends a hashed routing ID only to opencode.ai. Each specialist disables the conflicting defaults with Eve's `disableTool()`. The signed Slack fixture checks the actual tool lists and exercises the configured endpoint.

## Slack progress

Eve’s default task titles can include private assignments. The shared `defineSlackRenderer` uses Eve’s call events, thread and authenticated Slack handle to post a single progress message and edit it with `chat.update`. Only display names registered by the installation appear in progress. The renderer keeps the message timestamp in Eve’s per-turn channel state. It uses ordinary Eve reply delivery if posting or editing fails or the answer exceeds Slack’s Markdown limit. No second client, token, queue or polling loop is involved.

The progress message reflects specialist calls visible to the coordinator. Individual browser actions, prompts and intermediate findings stay out of Slack. Scheduled reports and short answers skip these messages. Run `deployment/tests/tracker-slack.mjs` with and without `--baseline` for the successful edit and refused edit cases.

## Shared web researcher

Opt in through `@melon/web-researcher/subagent`. Call `webResearcher` once with the extension's session authorization function. Bind its agent and tool resolvers under `agent/subagents/web_researcher/` alongside the shared instructions, sandbox, task owner hook and native tool exports. Use `webRole` and `webCapabilities()` alongside the sandbox tools and workflow in the product definition. The [tracker registration](../agents/linkedin-competitor-tracker/agent/subagents/web_researcher) illustrates these Eve discovery files. Keep product guidance such as ICP selection in the coordinator.

Eve owns the task ID, scratch files and history. Continue a related idle task with its `taskId` for the same speaker. Start fresh for a different speaker or an expired task. The signed tracker fixture exercises a web answer through Code Mode, reads the saved file on a follow-up and saves a confirmed focus through the coordinator.

## One-time and recurring work

Each scheduling-enabled installation exposes one [schedule tool](../packages/agent-runtime/tools/schedule.ts) with its own supported targets. The shared tool uses Eve timing shapes for a local time, delay or recurring cron. The [runtime](../packages/agent-runtime/schedules/timing.ts) manages timing and delivery retries for predefined work. The agent supplies the operation, data store, permissions and notification rules.

The tracker registers the [shared clock](../apps/backend/src/scheduled-tools.ts) through Eve’s [fixed schedule](https://eve.dev/docs/schedules) at one-minute intervals. The shared watchlist keeps its existing SQL cadence and deterministic collector. A saved occurrence ID lets Slack delivery retry without buying the same data again.

Saved-results reports use Eve’s [dynamic schedules](https://eve.dev/docs/dynamic-schedules) with the scoped client and [shared Slack authorization](../packages/agent-runtime/schedules/slack.ts). Generated management tools are disabled to keep a single conversational entry point. The [internal adapter](../packages/agent-runtime/tools/schedule-adapter.ts) accepts only authenticated dashboard and clock operations. The self-hosted development provider has no background clock. The shared SQL provider stores Eve’s opaque payloads by target, collection and namespace. A conditional update claims each occurrence. A failed dispatch can retry after five minutes with the same execution ID. Dispatch records handoff to Eve, not completion of the Slack reply.

Schedule History resolves each occurrence through the installation’s conversation index. A delivery receipt records acceptance. Inspect the Eve turn for processing and the channel for actual delivery. Silent checks need no session. The Scheduled group contains read-only results. If Eve reuses an existing human conversation, its original access rules still apply. The index stores references only. The transcript stays in Eve.

The SQL provider implements Eve’s `getPayload` so a scoped schedule lookup can return editable input. Eve verifies the envelope and projects the input. Lists and mutation receipts omit the payload.

`target.deliver` requires a compiled agent, so the fixed clock delegates delivery to an Eve session. The clock checks for due reports through a scoped list. Only when due, an authenticated loopback request invokes a registered tool in a compiled Eve session. Its scoped list supplies a fresh delivery target even after a cold restart. The clock identity cannot edit schedules. Local operator controls use the same scoped client with a separate identity and can change timing without replacing creator or payload. See [the provider](../packages/agent-runtime/schedules/provider.ts) and [the backend adapter](../apps/backend/src/scheduled-tools.ts). Verify this boundary with the tracker’s restart and revocation fixtures.

## Large tool results

An installation can register one `sharedWorkspace`. Melon resolves its audience after checking the caller and run ownership. Eve still isolates sessions and scratch files. The default shared directory is `/workspace/documents`. Installations can also grant selected knowledge folders. The dashboard accepts only the registered view for these installations. Other agents keep run or conversation folders.

Eve’s `offloadContent()` saves large tool returns in the session sandbox. Keep only selected findings in shared documents. Strip sensitive fields before returning from `execute` because Code Mode sees the structured output directly.

Use `offloadContent({ fallback: "summary" })` for large web results when the sandbox cannot store them. Check our [access and redaction rules](../packages/agent-runtime/tests/web-access.test.ts) and the signed Slack fixture.

## Conversation activity

Delegate through native subagent tools and reuse the idle `taskId` for follow-ups. Eve supports dynamic Code Mode. Scope each workflow to the roles and tools authorized for that session. A child invoked inside a workflow ends with that call. Only active and idle tasks can receive follow-ups.

Eve resolves retention per agent. Static agents set `experimental.workflow` to the shared `sessionHistory`. Since [#7861](https://github.com/vercel/eve/issues/7861), Eve also rejects this field at compile time on dynamic researchers. Keep their session and turn checks in the resolver. The local workbench uses [Eve’s trace policy](https://eve.dev/docs/observability/otel) to keep their session streams under the world’s default retention. It has no trace exporter. Review content capture before adding any destination. Outside local mode Eve’s audience policy applies to dynamic agents.

The trusted local dashboard reads an authorized root session when Activity opens. It checks the parent of each linked specialist before projecting assignments, findings and tool previews. Only the first 32 direct specialists are inspected. Ordinary tools show their supplied JSON inputs through the shared inspector, including while running. Credentials and private fields are masked recursively. Shell, workspace and restricted tools expose limited metadata. An installation can override a preview for a sensitive tool. Returning a preview suppresses the generic fallback. Hosts can reuse existing Eve session observations with the same inspector.

Use [Eve selectors](https://eve.dev/docs/concepts/session-views-and-selectors) for live activity, failures and calls by turn. The [React hook](https://eve.dev/docs/guides/frontend/use-eve-agent) owns the session store. Remount it when the session or endpoint changes. Gate Stop and Steer with `activeTurn`, since a busy store can have background work alone.

Use Eve’s session total once. It includes reported child usage and cache reads already count toward input. For role shares, sum the visible model requests from `runs(view)` per session. These can differ from the root total. Never add the two totals. The context indicator compares the last measured input with the configured window for a matching model. Compaction can change the next request.

## Storage and recovery

Eve’s [JustBash filesystem hook](https://eve.dev/docs/sandbox/just-bash) creates a shell without caller identity. The [mount adapter](../packages/agent-runtime/workspace/document-mount.ts) resolves its filesystem inside each authorized file tool call. Without that context it denies access. The [resolver](../apps/backend/src/workspace/tools.ts) checks grants before and after the operation, including Code Mode. The turn hook stops a session when its audience or write permission changes. Existing session copies remain hidden under the mount.

The dashboard uses the same ReadWriteFs root. Symlinks are disabled there. One backend serializes individual operations per directory so dashboard saves can check a content hash. Separate shell commands do not form a transaction. A later shell write can replace an earlier edit. Read before editing and use targeted changes. Keep writes inside this backend and never share the volume across replicas.

Use one trusted customer per deployment. Restrict dashboard access to trusted operators and keep confidential terms out of shared notes. JustBash runs a virtual filesystem inside the server process. Never mount secrets. Arbitrary binaries, complete shell read tracking and cloud sync are unsupported.

Back up the workflow volume and database together.

## Test an installation

1. In [local development](GETTING_STARTED.md#workspace-access), save a team note from a DM and verify it in an approved channel. Keep DM transcripts and personal files out of shared notes. The local operator can inspect DMs only in a single-user setup.
2. Mention Brand Partner with a brand domain and creator link. Request a sourced note, follow up in-thread, edit the note in Workspace and reopen it in a new channel thread.
3. Check Markdown and source. Find the edit with recursive grep from a new authorized session. A stale save should preserve the draft.
4. Open **Files** on a dashboard run. Restart with the same volume and verify persistence. Access through another agent must fail.

Use [focused checks](../TESTING.md) while developing. For installation verification, run from the repository root. Slack tests simulate signed events on loopback. Audit checks cover hosted and standalone tools.

```sh
npm run check
npm run test:eve-conversation
npm run test:eve-workspace
npm run test:eve-partner
npm run test:eve-audit
npm run verify:agent -- ad-destination-audit
```

### Optional knowledge folders

For an authorized live view, return `kind: "on-demand"`, fixed relative `paths`, a stable assignment `scope` and a request-local `read(path)` from the source’s `open(caller)`. Verify permission during every open. Only an exact dashboard or agent `read_file` request invokes the loader. The explorer and workspace guide expose names. Shell and search have no body to scan. A read failure leaves the chat usable. Never copy a live view into a snapshot.

Use `teamWorkspace: { id, files }` with the checked team definition. Return the same stable ID from the access resolver as its audience, or supply an existing `audience` when upgrading. The host mounts the team at `/workspace/` and scopes managed tables to the same ID. Optional `agreements` and `context` seed AGENTS.md and CONTEXT.md once. The team owns subsequent changes. Use `/tmp` for scratch.

The host automatically shows `TEAM.md` and `Agents/<member>/` at the workspace root in both the dashboard and the sandbox. The roster comes from the team definition and installed members. Each member publishes its role instructions and examples through `files`, including `subagents/<role>/`. These read-only views are shared by members and their participating specialists. Keep private data out of published files. Optional `lessons.md` files retain their role ownership.

Register connected sources in `knowledge` and map them into the tree with `connected`. Set `lessons: true` to give each participating role its own notes. For project-bound notes, supply lesson owner and verification callbacks. The local catalog derives file descriptions from the registered roles, mounts and document writers. Keep business access descriptions in the installation. Session and source checks still decide access on every operation.

Specialists inherit the authorised workspace. Bind the registered local role with workspaceBindings inside its own Eve sandbox. Use `workspace: "none"` on an isolated specialist to exclude its entire branch. Keep business permissions separate. Edit the team guide with ordinary file tools. The host provides it and the caller’s role notes as user context. For a protected role document, Eve edits a private copy and the host checks the writer, size and original revision before saving. Shell access stays read-only on these mounts.

The optional `access` result field `binding` is reserved for an assignment verified against the original session on every call. Include its revision. An unchanged binding tolerates layout changes, while general write grants stay pinned. A changing file body does not change the assignment.

[Registration and permissions](../packages/host/README.md#workspace-folders) extend the same per-call binding used by Documents. Eve supplies the [JustBash filesystem hook](https://eve.dev/docs/sandbox/just-bash). The hook alone has no caller identity. The existing adapter binds the authorized sources under a second MountableFs at `/workspace/knowledge`. OverlayFs enforces reader access and ReadWriteFs persists editor changes. Both block symlink traversal. The installation resolves each source on the server. Source identity, paths and write capability are checked before and after each tool. The dashboard reuses the same collection roots and revision checks. Tests in `deployment/tests/documents.test.ts` exercise mixed grants, a reused shell, hidden sources, dashboard reads, stale drafts and rejected moves.

## Ad monitor delivery

Use the native Eve schedule handler for the installation clock and `to(slack).send` with a stable occurrence key for digest delivery. The host checks for due work and commits deterministic observations before requesting a model turn. Quiet checks start no conversation. Keep the pending record until Eve accepts the handoff so restart recovery can reuse saved evidence. Eve owns the resulting session, thread and reply. A separate dynamic prompt schedule would bypass the collection and quiet-check decision. See the [clock tests](../agents/competitor-ad-monitor/tests/monitor.test.ts).

## Shared services and independent work

Use [mcpService](../packages/agent-runtime/sessions/mcp-service.ts) for stateless Streamable HTTP services. The installation supplies the resource URL, an external grant file, the operation list, operator setup instructions and a session-to-caller mapping. The runtime binds one unexpired grant to the resource, mount, authenticator and principal. A job, review or consultation needs its own identity. The runtime rechecks the grant when Eve requests a token. Dashboard discovery only lists permitted actions under the dashboard grant. Optionally register named caller contexts for grant status. A configured job or consultation has a matching local grant. No remote check or account disclosure occurs for those contexts. A missing grant, failed discovery and a successful connection with no permitted actions are separate states.

For independent jobs, [workspaceJobs](../packages/agent-runtime/tools/workspace-jobs.ts) publishes the scheduling action. [registerWorkspaceJobs](../apps/backend/src/scheduled-tools.ts) binds the schedule, clock and dashboard adapter to one mount. Register its definition, clock and tool as the three static Eve entry points. The installation supplies session access, task guidance and timezone. Jobs can start a fresh session or resume a dashboard chat for the same agent.

Pass the same `canContinueSchedule(sessionId, query, signal)` to `registerWorkspaceJobs` and the installation’s `conversations` registration to exclude private or otherwise ineligible chats. Workspace jobs check before storing a continuation and again before dispatch. A rejected continuation leaves the original conversation untouched. A new job can still start an independent session.

For a peer conversation, the caller authorizes the operation and projects the question into the context it can share. [callPeer](../packages/agent-runtime/sessions/peer-client.ts) routes the message to a local Eve A2A endpoint. A returned result reference binds to the destination and calling session. Follow-ups with that reference retain the task context even when another question has occupied the same lane. New questions start independently.

## Delegated conversations

Opt in per installation with `delegation: { authenticate, scheduleDescription }`. Return null for credentials this installation does not accept. Use a stable principal and authorize it in the agent's resolvers. The optional schedule description appears only with a ready scheduler and registered schedule tool. Discovery filters installations per request and binds Eve identity to the installation so agents can share a verifier.

Use Eve A2A to continue a conversation after an MCP task completes. The host exposes Eve A2A at `/eve/v1/studio/a2a/:agent` with an authenticated card under `/card`. For MCP clients, `src/conversation-mcp.ts` maps just send, read and cancel to Eve A2A in process. Eve owns the session, task, steering and cancellation. The owner dashboard indexes new conversations for inspection.

## Scheduled conversations

Eve dynamic schedule sends start independent sessions, including sends into existing Slack threads. Keep that path for fresh work. Index the receipt by agent and occurrence, then resolve each delivery’s turn through Eve events. Keep scheduled owner DMs read-only until a verified thread binding arrives.

For installations that opt in, prepare the conversation reference from the authorized caller at creation. Eve’s server session reader cannot send a turn. The internal signed request in `apps/backend/src/scheduled-wake.ts` binds a short-lived request to the exact occurrence and message, then uses the workbench channel’s writable `attachSession`. Reject changed audiences, active turns, pending interactions and expired sessions. Queue with a separate service principal, restricted grants and a stable delivery key. The installation must enforce unattended restrictions even when Eve clears the schedule marker. Verify in backend history tests and Studio’s signed DM and dashboard fixtures.

### Tool compatibility

- Eve 1.30 offers `eve__search` when the resolved catalog has additional tools or connections. Its Code Mode tool also recommends `search()` in every description and JS field. The host and specialists use [workflowTool](../packages/agent-runtime/tools/workflow.ts). Eve regenerates its descriptions at registration, so [the model middleware](../packages/agent-runtime/models/model.ts) also aligns these two fields with the resolved catalog. Eve still controls authorization, durable execution and cancellation.
- Just Bash 3.6.4 rejects ripgrep’s `--context` flag and ignores `-C` in JSON mode. [The grep adapter](../packages/agent-runtime/tools/sandbox/grep.ts) gets matches through Eve and reads nearby lines under the same sandbox grant. Recheck [the installed sandbox test](../packages/agent-runtime/tests/grep.test.ts) on upgrades.

## Managed MCP accounts

For stateless HTTP MCP services, register `managedMcpService` from `@melon/agent-runtime/mcp-service`. The installation exports its `catalog(mount, roleIds, contexts)` as `connections`. A dynamic resolver returns `connect(caller)`. Derive caller, role, delegation and session on the server. Use the same assignment rules for the dashboard inventory and live calls. The service resolver returns a bearer credential with an absolute expiry in milliseconds and a stable, opaque non-secret key that changes with authority. Include trusted scope in the credential. Never put secrets in discovery metadata. The server remains responsible for authorization at invocation.

The workbench uses an installation identity, so interactive Eve user sign-in is unavailable. Use the dashboard's fixed callback at `/api/connections/<service-id>/callback` for pre-registered OAuth public clients. Configure the exact HTTPS resource, issuer, callback, client ID and scopes. This adapter expects protected-resource and authorization-server metadata, PKCE S256, JWT access tokens with subject, audience and client ID, refresh tokens and a revocation endpoint. Only an authorized installation owner may resolve `linked()`. Before enrollment it returns null. After a disconnect or revoked refresh grant it refuses further access. Jobs and other service identities use their own resolver. Disconnect clears local credentials first. If remote revocation fails, revoke access at the provider.

Set a persistent absolute SQLite path outside workspaces, accessible to all workers on one host. Use a protected, stable 32-byte encryption key encoded in base64. Keep the installation identifier and client ID stable across restarts. Disconnect before switching accounts or rotating keys. Keep provider metadata and endpoints under the configured issuer's control. The provider checks signed access tokens. The adapter checks account binding and scopes on the issuer's token response.

Eve performs deferred search and invocation. The host reads the filtered inventory for the dashboard and the dynamic tool filter. Setting the optional operation ID callback injects an application-owned ID into every tool on that connection. Each endpoint must accept the argument, including read operations. Keep side effects and replay receipts on the provider. Run the tests under `packages/agent-runtime/tests/managed-mcp.test.ts` before updating the contract.
