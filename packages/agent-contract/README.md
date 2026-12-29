# Agent definitions and shared data

`@melon/agent-contract` is the interface shared by agent authors, the backend and the dashboard. Import `defineAgent` to validate an agent's schemas and example. Import types such as `Definition`, `Run` or `ResultTable` when consuming its data.

| Source | Responsibility |
| --- | --- |
| [agent](src/agent.ts) | Agent definition helper, tool interface, work host and run context |
| [team](src/team.ts) | Compose role instructions first, then the team mission and lead objectives. Render TEAM.md on demand from the installed members and available resources. |
| [catalog](src/catalog.ts) | Public identity, roles, capabilities, entry points and schema types |
| [runs](src/runs.ts), [conversations](src/conversations.ts), [results](src/results.ts) | Run history, chat state, tables and agent status |
| [inspection](src/inspection.ts), [errors](src/errors.ts), [redaction](src/redaction.ts) | Usage metrics, safe diagnostics and removal of secrets |

Use `@melon/agent-contract/eve` to translate Eve metadata into the catalog and `@melon/agent-contract/eve-events` to derive visible activity and status. Keep session execution, concurrency and scheduling in the [runtime](../agent-runtime/README.md).

### Team instructions

Call `teamContext(team, lead, specialists)` with the checked team, selected lead and optional map of mounted specialist IDs to role definitions. Use its `catalog` on the lead, `systemInstructions` and `specialists` in Eve, and `files` with the runtime’s read-only `roleDocuments`. The installation decides membership, routes and access. Use `roleContext(role)` for a standalone agent.

The workspace shows `agent.md` and `good.md` together for the lead and in `subagents/<id>/` for specialists. Worked cases load on demand. The system prompt and public roster omit their contents.

### Tool discovery

Publish `deferred: true` on a deferred tool's catalog descriptor when the installed Eve inspector omits this field. Conditional availability describes caller access independently. The dashboard groups deferred tools separately. Internal schedule transports stay static for authenticated channel calls and the host removes them from model requests.
