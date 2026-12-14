# Eve runtime and workspace boundaries

Use Eve first. Keep adapters only for gaps covered by regression tests. Remove superseded callers and exports once both hosts pass.

## Agent packages

Register server entries in [agents.config.ts](agents.config.ts) and lazy views in [agent-views.config.ts](agent-views.config.ts). Each hosted package exposes an Eve extension from `agent/`. The agent’s `host/eve/` contains its mount and application-level adapters. Shared assessment tools, instrumentation, sandbox and session delivery live in `packages/agent-runtime`.

Eve resolves mounts by path and compiles workflows inside its app. The backend build stages the generic host and selected host adapters in a temporary directory. Duplicate slots fail the build. Only server output and prepared sandbox templates are installed. Run `npm run build -w @melon/backend` or `npm run eval -w @melon/backend -- <name>` to use the assembled app.

Eve scopes tools and specialists by mount. The catalog matches inspected slots to local metadata and qualifies dynamic tools that inspection cannot enumerate. The dashboard keeps the full ID in tool details. The optional CLI and MCP package builds separately in `dist/standalone`.

Finish active audits before deploying the extension migration. In-flight workflow and child IDs change when moving to the `audit` mount. Saved reports are unchanged.

## Shared code

- Keep [workflow entry points](../apps/backend/src/execute.ts) at stable paths. Eve includes paths in workflow and step IDs. Put coordination and recovery in [runs](../apps/backend/src/runs).
- Keep document storage, permissions, tools and sandbox sync together in [workspace](../apps/backend/src/workspace).
- Share model configuration across agents. Keep assessment tools, callbacks and instrumentation in [assessment](../packages/agent-runtime/assessment).
- Group [dashboard components](../packages/dashboard/components) by feature. Hosts import the public package exports so internal moves stay local.

## Ownership and regression checks

| Eve capability | Melon responsibility | Check |
| --- | --- | --- |
| Agent definitions | Register product IDs, inputs, reports and access rules. Publish reviewed dynamic tool schemas without calling privileged resolvers. | `eve-catalog.test.ts`, dashboard role tests |
| Turns, structured output and compaction | Configure endpoints and validate evidence. | Audit assessment tests |
| Investigator sessions and cancellation | Reserve each target until evidence is accepted. Callbacks live in one backend process. After restart, resume from committed targets. | `coordination.test.ts`, `resume.test.ts` |
| Research tasks and Code Mode | Scope child handles to caller, audience, role, target and provider. Reuse a task ID for follow-ups. After retirement, start with permitted notes. Enforce exclusions and citations. | `test:eve-partner` |
| Workflows, streams and selectors | `eve-delivery` supplies retry keys missing from the JS client via HTTP. Persist client state, reports, approvals, ownership, paid calls and redacted events. | Management and resume tests |
| Slack webhook and thread context | Bridge local Socket Mode, filter history and enforce channel, editor and delivery grants. | `reviews.test.ts`, `test:eve-partner` |
| Sandbox, file tools and hooks | Reconcile working copies under `documents`. Keep SQL revisions, attribution, conflicts and audience checks. Verify write origin at the proxy. | `documents.test.ts`, proxy tests |
| Research tools | [Providers](../packages/tool-providers/README.md) normalize sources and protect credentials. Enforce approvals outside prompts. | Provider and Brand Partner tests |
| CLI and MCP | The standalone audit shares hosted execution code but has no dashboard or hosted document access. | `verify:agent`, `test:eve-audit` |

## Storage and recovery

Use one trusted customer per deployment. Restrict dashboard access to trusted operators and keep commercial records in the approval flow. JustBash runs a virtual filesystem inside the server process. Never mount secrets. Arbitrary binaries, complete shell read tracking and cloud sync are unsupported.

Confirm persistence in revision history. Interruptions can lose scratch work. Deleting a working copy preserves durable history. Before rollback, stop both services and back up the workflow volume and database together. Preserve revisions when replacing images.

## Test an installation

1. In [local development](GETTING_STARTED.md#workspace-access), confirm an approved channel cannot see a DM-only note.
2. Mention Brand Partner with a brand domain and creator link. Request a sourced note, follow up in-thread, edit the note in Workspace and reopen it in a new channel thread.
3. Check author, Markdown and source. Restore a revision and verify a new revision appears. A stale save should preserve the draft.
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
