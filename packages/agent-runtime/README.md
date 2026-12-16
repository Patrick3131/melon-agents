# Shared Eve execution

`@melon/agent-runtime` connects an agent to Eve. The [contract](../agent-contract/README.md) defines the data it exchanges. The [host interface](host.ts) describes what each installation supplies, including access rules and workspace bindings.

| Directory | Responsibility |
| --- | --- |
| [tools](tools/) | Named Eve tools and shared permission checks. Sandbox files re-export Eve tools. Web bindings reuse provider schemas. |
| [research](research/) | Web researcher role and specialist registration |
| [models](models/) | Model selection, credentials and context limits |
| [sessions](sessions/) | Delivery, task ownership and safe tool previews |
| [assessment](assessment/) | Structured submissions, delegation lifecycle, tracing and concurrent batch execution |
| [schedules](schedules/) | Timing, persistence and Slack delivery for scheduled tasks |
| [slack](slack/) | Conversation routing and channel rendering |
| [workspace](workspace/) | Document mounts, filesystem access and sandbox configuration |

Use the [public exports](package.json) from other workspaces. For example, `@melon/agent-runtime/schedule-tool` exposes the agent action and `@melon/agent-runtime/schedule-provider` provides persistence. The agent defines which tasks it supports.
