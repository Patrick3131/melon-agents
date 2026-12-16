# Agent definitions and shared data

`@melon/agent-contract` is the interface shared by agent authors, the backend and the dashboard. Import `defineAgent` to validate an agent's schemas and example. Import types such as `Definition`, `Run` or `ResultTable` when consuming its data.

| Source | Responsibility |
| --- | --- |
| [agent](src/agent.ts) | Agent definition helper, tool interface, work host and run context |
| [catalog](src/catalog.ts) | Public identity, roles, capabilities, entry points and schema types |
| [runs](src/runs.ts), [conversations](src/conversations.ts), [results](src/results.ts) | Run history, chat state, tables and agent status |
| [inspection](src/inspection.ts), [errors](src/errors.ts), [redaction](src/redaction.ts) | Usage metrics, safe diagnostics and removal of secrets |

Use `@melon/agent-contract/eve` to translate Eve metadata into the catalog and `@melon/agent-contract/eve-events` to derive visible activity and status. Keep session execution, concurrency and scheduling in the [runtime](../agent-runtime/README.md).

The batch helper moved to `@melon/agent-runtime/pipeline` in 0.2.0.
