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

## Split model providers

For a local text coordinator, set the lead ID to `codex/<model>` and sign in to the Codex CLI with ChatGPT. Set `MELON_CODEX_CLI` to select the binary and `MELON_CODEX_EFFORT` to change the default medium effort. Each step runs in an ephemeral, read-only directory. The CLI proposes a response or function call. Eve retains tool authorization, validation and execution. Text arrives when the step finishes.

Give each delegate an explicit compatible model ID. Use the existing OpenAI-compatible settings or point `MELON_MODEL_ENV` at a local file containing them. `OPENAI_COMPATIBLE_REASONING_EFFORT` applies to OpenCode requests. Never commit model credentials.
