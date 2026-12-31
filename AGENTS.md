# Working agreements

Use npm workspaces and Turbo. Group related code by feature. Add a folder when it makes ownership or navigation clearer. Avoid empty scaffolding and duplicate implementations.

## Project structure

- `agents/<id>/` owns everything specific to one agent. Adding an agent should require changes only in its package and `deployment/`.
- `deployment/agents.config.ts` selects server installations. `deployment/agent-views.config.ts` registers lazy dashboard views. Keep cross-agent integration and architecture tests in `deployment/tests/`.
- `apps/backend/` hosts Eve and the generic API. Put coordination, reviews and recovery in `src/runs/`. Put documents, permissions, file tools and sandbox sync in `src/workspace/`. Keep `src/execute.ts` stable because Eve includes file paths in workflow and step IDs.
- `apps/dashboard/` hosts the shared dashboard and consumes the public catalog and run API. For UI and UX work, read [DESIGN.md](DESIGN.md) first. Use the same components as Studio.
- `packages/dashboard/components/` groups shared UI under `agents/`, `chat/`, `runs/`, `workspace/` and `ui/`. Keep the workbench focused on composition and navigation.
- Share contracts in `packages/agent-contract/`, reusable Eve behavior in `packages/agent-runtime/` and provider integrations in `packages/tool-providers/`. Use public package exports across workspaces.

Keep both apps and the shared dashboard independent of agent IDs, packages and business rules. Expose agent-specific behavior through registration. When agents share behavior, extract it into the relevant package. Never import another agent’s internals.

## Agent structure

Every hosted agent is an Eve workspace extension. Export its mount factory at the package root and the product definition at `./definition`. Set `eve.extension.source` to `./agent` and build with `eve extension build`. Add optional parts only when used.

| Path | Responsibility |
| --- | --- |
| `README.md`, `OPERATIONS.md` | Explain use cases, checks and examples in the README. Keep setup and operations separate. |
| `config.ts` | Put lead and subagent model IDs first. Read agent-specific environment variables here and keep secrets server-side. |
| `definition.ts`, `contracts/` | Define the agent and its input and result schemas. |
| `agent/extension.ts`, `agent/instructions.ts` | Declare trusted host services and the session-scoped prompt. |
| `agent/tools/`, `agent/subagents/`, `agent/lib/` | Let Eve discover tools and specialists. Keep implementation logic in `lib/`. |
| `host/` | Own installation and access rules. Mount once at `host/eve/agent/extensions/<mount>.ts`. Keep app-level adapters such as instrumentation here. |
| `standalone/` | Optional CLI or MCP application entry points. Reuse the extension’s tools, workflows and specialists. |
| `dashboard/` | Own agent-specific presentation and report layouts. |
| `examples/input.json`, `tests/`, `evals/` | Provide a sample request, automated checks and agent evaluations. |

Match `eve.mount` to the mount filename. Use local names in catalog metadata and delegate lists. Keep Eve’s full IDs for execution and use shared dashboard labels for display. Never copy individual agent tools or specialists into the backend. Test registration, isolation and any standalone paths when changing mounts.

## Team workspaces

Keep agent-agnostic workspace logic in the shared host and runtime. Subagents inherit their parent’s workspace by default. Use `workspace: "none"` only for an isolated specialist and its descendants. Avoid role-specific workspace lists. Authorize business tools separately.

## Session access

Resolve an installation's assignment through the shared sessionContext hook for every entry point. Keep channel authentication separate from business tools. Test equivalent access for the same caller and assignment, including resumed work and revocation.

## Slack conversations

Use the shared `agentSlack` adapter for every Slack installation. Mention once to start, then follow authorized replies in Eve-subscribed threads using deferred status and native `no_reply`. Keep access rules and credentials in the installation. Do not maintain per-agent thread tracking. Test both direct mentions and unmentioned replies in the signed Slack fixture.

## Runtime and verification

- Prefer native Eve primitives. For a verified gap, document and test the smallest adapter. See [runtime boundaries](deployment/EVE_RUNTIME.md).
- Define outcomes and capabilities. Let agents choose research methods, delegation, drafts and working notes. Improve judgment through evaluations before prescribing procedures. Enforce access, approvals, external actions and evidence rules in the runtime. Validate structured results at application boundaries.
- Read production environment variables only in the owning `config.ts` or `*.config.ts`. ESLint checks application code. Tests and scripts are exempt.
- Exercise changes end to end early. Test material risks at the cheapest stable layer. Run affected workspace checks and include [boundary tests](deployment/tests/boundaries.test.ts) when moving code or changing registration.
- Before release, build both applications and verify a real run through Compose.
- Backward compatibility is optional unless explicitly requested. Once parity is verified, migrate callers and remove obsolete paths, including superseded navigation routes.

## Planning

If the local melon-brain link exists, follow `melon-brain/AGENTS.md` before using company knowledge.

Consult `melon-strategy.md` at the repository root when planning or prioritizing if it exists. Keep local plans, drafts and working notes in `docs/`. Consult relevant files there when continuing work.
