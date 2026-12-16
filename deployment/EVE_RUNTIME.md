# Eve runtime and workspace boundaries

Use Eve first. Keep adapters only for gaps covered by regression tests. Remove superseded callers and exports once both hosts pass.

## Agent packages

Register server entries in [agents.config.ts](agents.config.ts) and lazy views in [agent-views.config.ts](agent-views.config.ts). Each hosted package exposes an Eve extension from `agent/`. The agent’s `host/eve/` contains its mount and application-level adapters. Shared assessment tools, instrumentation, sandbox and session delivery live in `packages/agent-runtime`.

Eve resolves mounts by path and compiles workflows inside its app. The backend build stages the generic host and selected host adapters in a temporary directory. Duplicate slots fail the build. Only server output and prepared sandbox templates are installed. Run `npm run build -w @melon/backend` or `npm run eval -w @melon/backend -- <name>` to use the assembled app.

Eve scopes tools and specialists by mount. The catalog matches inspected slots to local metadata and qualifies dynamic tools that inspection cannot enumerate. The dashboard keeps the full ID in tool details. The optional CLI and MCP package builds separately in `dist/standalone`.

Finish active audits before deploying the extension migration. In-flight workflow and child IDs change when moving to the `audit` mount. Saved reports are unchanged.

## Shared code

- Keep [workflow entry points](../apps/backend/src/execute.ts) at stable paths. Eve includes paths in workflow and step IDs. Put coordination and recovery in [runs](../apps/backend/src/runs).
- Keep document storage, permissions, tools and the session guard together in [workspace](../apps/backend/src/workspace).
- Share model configuration across agents. Keep assessment tools, callbacks and instrumentation in [assessment](../packages/agent-runtime/assessment).
- Group [dashboard components](../packages/dashboard/components) by feature. Hosts import the public package exports so internal moves stay local.

## Ownership and regression checks

| Eve capability | Melon responsibility | Check |
| --- | --- | --- |
| Agent definitions | Register product IDs, inputs, reports and access rules. Publish reviewed dynamic tool schemas without calling privileged resolvers. | `eve-catalog.test.ts`, dashboard role tests |
| Turns, structured output and compaction | Configure endpoints and validate evidence. | Audit assessment tests |
| Investigator sessions and cancellation | Reserve each target until evidence is accepted. Callbacks live in one backend process. After restart, resume from committed targets. | `coordination.test.ts`, `resume.test.ts` |
| Declared researchers and tasks | Continue with Eve’s task ID. Resolve instructions and tools from the same turn scope using [dynamic capabilities](https://eve.dev/docs/guides/dynamic-capabilities). Read evidence from recorded provider calls. | `test:eve-partner`, `test:eve-conversation` |
| Dashboard cancellation | Melon owns run status outside Eve. Check it once at a time and use Eve cancellation for the affected turn or dedicated assessment session. | `run-cancellation.test.ts`, audit fixture |
| Workflows, streams and selectors | `eve-delivery` supplies retry keys missing from the JS client via HTTP. Persist client state, reports, approvals, ownership, paid calls and redacted events. | Management and resume tests |
| Channel inspection | Index root references on `delivery.consumed` locally. Recheck access, then project a read-only snapshot with `sessions.attach` and `conversationOf`. | `conversations.test.ts`, signed Slack fixture |
| Slack webhook and thread context | Use shared `agentSlack` for every installation. Match the explicit mount before exposing a conversation, tool or workspace. Start a fresh thread when upgrading an untagged Slack session. Bridge local Socket Mode, filter history and enforce team, user and channel access. A mention starts a thread. For ordinary replies from authorized users in permitted channels, use Eve’s `isSubscribed()`, deferred status and Slack-only `no_reply`. | `reviews.test.ts`, `tracker-slack.mjs`, `test:eve-partner` |
| Sandbox, file tools and hooks | Mount only the authorized directory at `/workspace/documents`. Verify write origin at the proxy. | `documents.test.ts`, proxy tests |
| Research tools | [Providers](../packages/tool-providers/README.md) normalize sources and protect credentials. Enforce approvals outside prompts. | Provider and Brand Partner tests |
| CLI and MCP | The standalone audit shares hosted execution code but has no dashboard or hosted document access. | `verify:agent`, `test:eve-audit` |

Dynamic Eve 1.16 subagents take a model ID and cannot set `defaultTools` at runtime. Register the configured OpenAI-compatible ID with the AI SDK default provider and leave other models on their existing provider. The model adapter sends a hashed routing ID only to opencode.ai. Each specialist disables the conflicting defaults with Eve's `disableTool()`. The signed Slack fixture checks the actual tool lists and exercises the configured endpoint.

## Recurring checks

The tracker uses Eve’s [fixed schedule](https://eve.dev/docs/schedules) as a one-minute clock. It reads the shared installation schedule from SQL and only collects when due. A saved occurrence ID lets Slack delivery retry without buying the same data again. Eve’s [dynamic schedules](https://eve.dev/docs/dynamic-schedules) use a creator identity and require a provider for automatic self-hosted delivery. The built-in development provider has no background clock under `eve dev`. Keep the SQL timing adapter until those deployment requirements change.

## Large tool results

An installation can register one `sharedWorkspace`. Melon resolves its audience after checking the caller and run ownership. Eve still isolates sessions and scratch files. Only `/workspace/documents` is shared. The dashboard accepts only the registered view for these installations. Other agents keep run or conversation folders.

Eve’s `offloadContent()` saves large tool returns in the session sandbox. Keep only selected findings in shared documents. Strip sensitive fields before returning from `execute` because Code Mode sees the structured output directly.

Eve 1.13 fixed JustBash file listing. Use native `offloadContent()` and check it with the [offload test](tests/offload.test.ts) and signed Slack fixture.

## Conversation activity

Delegate through native subagent tools and reuse the idle `taskId` for follow-ups. Keep Code Mode on specialists. A child invoked inside a workflow ends with that call. Only active and idle tasks can receive follow-ups.

Eve resolves retention per agent. Static agents set `experimental.workflow` to the shared `sessionHistory`. Eve 1.11 rejects this field on dynamic researchers. The local workbench uses [Eve’s trace policy](https://eve.dev/docs/observability/otel) to keep their session streams under the world’s default retention. It has no trace exporter. Review content capture before adding any destination. Outside local mode Eve’s audience policy applies to dynamic agents.

The trusted local dashboard reads an authorized root session when Activity opens. It checks the parent of each linked specialist before projecting assignments, findings and tool previews. Only the first 32 direct specialists are inspected. Shell, workspace and restricted tools expose limited metadata. Studio uses its existing Eve observations with the same inspector.

Use [Eve selectors](https://eve.dev/docs/concepts/session-views-and-selectors) for live activity, failures and calls by turn. The [React hook](https://eve.dev/docs/guides/frontend/use-eve-agent) owns the session store. Remount it when the session or endpoint changes. Gate Stop and Steer with `activeTurn`, since a busy store can have background work alone.

Use Eve’s session total once. It includes reported child usage and cache reads already count toward input. For role shares, sum the visible model requests from `runs(view)` per session. These can differ from the root total. Never add the two totals. The context indicator compares the last measured input with the configured window for a matching model. Compaction can change the next request.

## Storage and recovery

Eve 1.16’s [JustBash filesystem hook](https://eve.dev/docs/sandbox/just-bash) creates a shell without caller identity. The [mount adapter](../packages/agent-runtime/document-mount.ts) resolves its filesystem inside each authorized file tool call. Without that context it denies access. The [resolver](../apps/backend/src/workspace/tools.ts) checks grants before and after the operation, including Code Mode. The turn hook stops a session when its audience or write permission changes. Existing session copies remain hidden under the mount.

The dashboard uses the same ReadWriteFs root. Symlinks are disabled there. One backend serializes individual operations per directory so dashboard saves can check a content hash. Separate shell commands do not form a transaction. A later shell write can replace an earlier edit. Read before editing and use targeted changes. Keep writes inside this backend and never share the volume across replicas.

Use one trusted customer per deployment. Restrict dashboard access to trusted operators and keep confidential terms out of shared notes. JustBash runs a virtual filesystem inside the server process. Never mount secrets. Arbitrary binaries, complete shell read tracking and cloud sync are unsupported.

Follow the [upgrade and recovery instructions](GETTING_STARTED.md#upgrade-from-sql-document-history) before starting on an existing installation. Back up the workflow volume and database together.

## Test an installation

1. In [local development](GETTING_STARTED.md#workspace-access), save a team note from a DM and verify it in an approved channel. Keep DM transcripts and legacy personal files out of shared notes. The local operator can inspect DMs only in a single-user setup.
2. Mention Brand Partner with a brand domain and creator link. Request a sourced note, follow up in-thread, edit the note in Workspace and reopen it in a new channel thread.
3. Check Markdown and source. Find the edit with recursive grep from a new authorized session. A stale save should preserve the draft.
4. Open **Files** on a dashboard run. Restart with the same volume and verify persistence. Access through another agent must fail.

Run from the repository root. Slack tests simulate signed events on loopback. Audit checks cover hosted and standalone tools.

```sh
npm exec -- turbo run build typecheck lint test
npm run test:eve-conversation
npm run test:eve-workspace
npm run test:eve-partner
npm run test:eve-audit
npm run verify:agent -- ad-destination-audit
```
