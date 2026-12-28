# Shared Eve execution

`@melon/agent-runtime` connects an agent to Eve. The [contract](../agent-contract/README.md) defines the data it exchanges. The [host interface](host.ts) describes what each installation supplies, including access rules and workspace bindings.

| Directory | Responsibility |
| --- | --- |
| [tools](tools/) | Named Eve tools and shared permission checks. Sandbox files re-export Eve tools. Web bindings reuse provider schemas. |
| [models](models/) | Model selection, credentials and context limits |
| [sessions](sessions/) | Delivery, task ownership and safe tool previews |
| [assessment](assessment/) | Structured submissions, delegation lifecycle, tracing and concurrent batch execution with [`pipeline`](assessment/pipeline.ts) |
| [schedules](schedules/) | Timing, persistence and Slack delivery for scheduled tasks |
| [slack](slack/) | Conversation routing and channel rendering |
| [workspace](workspace/) | Document mounts, filesystem access and sandbox configuration |

Use the [public exports](package.json) from other workspaces. For example, `@melon/agent-runtime/schedule-tool` exposes the agent action and `@melon/agent-runtime/schedule-provider` provides persistence. The agent defines which tasks it supports.

Import `pipeline` from `@melon/agent-runtime/pipeline` to process a batch with bounded concurrency and return results in input order.

## Split model providers

For a local text coordinator, set the lead ID to `codex/<model>` and sign in to the Codex CLI with ChatGPT. Set `MELON_CODEX_CLI` to select the binary and `MELON_CODEX_EFFORT` to change the default medium effort. Each step runs in an ephemeral, read-only directory. The CLI proposes a response or function call. Eve retains tool authorization, validation and execution. Text arrives when the step finishes.

Give each delegate an explicit compatible model ID. Use the existing OpenAI-compatible settings or point `MELON_MODEL_ENV` at a local file containing them. `OPENAI_COMPATIBLE_REASONING_EFFORT` applies to OpenCode requests. Never commit model credentials.

## Shared local folders

Use `openLocalFolder(root, defaults)` from `@melon/agent-runtime/document-root` inside a knowledge source’s `open()`. The installation supplies the authorized path and any initial files by filename. The runtime creates missing files and preserves edits. The installation still defines the source’s access policy.

## GitHub knowledge source

Use `@melon/agent-runtime/github-knowledge` for one-way, read-only synchronization. Register the source in a trusted installation. No Eve tool, write permission or background model turn is needed.

```ts
import { githubKnowledge } from "@melon/agent-runtime/github-knowledge";
import type { KnowledgeSource } from "@melon/agent-runtime/host";

const handbook = githubKnowledge({
  repository: "example/handbook",
  branch: "main",
  directory: () => config.privateHandbookDirectory,
});

const source: KnowledgeSource = {
  id: "handbook",
  label: "Handbook",
  access: caller => caller.kind === "dashboard"
    ? (caller.mode === "local" ? "read" : null)
    : (caller.author === "coordinator" && !caller.session.parent ? "read" : null),
  open: handbook.open,
};
```

Add the source to `sharedWorkspace.knowledge`. Use a dedicated absolute data directory outside any existing mount. Grant access only to readers trusted with the whole repository, including future files. The host checks a GitHub branch on first authorized access after 15 minutes. Call `await handbook.sync()` to check immediately. This runs on access, without an idle polling loop. Use one writer per directory. The source checks the commit before downloading one pinned archive, skips links and publishes all regular files together. For small repositories only (32 MiB compressed, 64 MiB unpacked).

Install GitHub CLI on the host. Use its local login or set `GH_TOKEN` to a dedicated repository-scoped Contents read token on the server. A temporary outage marks the last compatible snapshot stale. A denied or missing source disables the mount on refresh. To revoke access immediately, change the host grant. Keep Git mutations separate from reference data and authorize them independently.
