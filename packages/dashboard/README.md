# Melon dashboard
Shared Next.js workbench and Eve conversation UI. A host imports the client workbench from `@melon/dashboard/workbench`, supplies its optional result-view registry, imports `@melon/dashboard/styles.css`, and mounts the handlers from `@melon/dashboard/proxy` at /api/[...path]. The workbench expects the Melon catalog/run API.
For an Eve service, mount SessionChat from `@melon/dashboard/chat` at / and /s/[sessionId], import `@melon/dashboard/styles.css` and `@melon/dashboard/chat.css`, and mount sessionProxy from `@melon/dashboard/session-proxy` at /eve/v1/[...path]. Configure the upstream origin and optional token server-side. The supplied proxy is for trusted operator hosts. Authenticate operators before exposing it on a shared network.
Build a distributable dependency with npm pack ./packages/dashboard from the repo root. Package @melon/agent-contract alongside it until both packages are published. Use transpilePackages in Next.js for the TypeScript entries.

Use the workbench at /agents and /runs. For native Eve sessions, createEveRuns accepts an authenticated Eve client, a session discovery function, and the root agent display name. Return a revision that changes with the session stream so repeated polls can reuse the projection. The adapter exposes each retained coordinator or specialist turn as a run. Configure newRunHref and sessionBase to connect the workbench to the host's conversation UI.

Pass recipient with a name and optional description. For multiple recipients, supply their names and chat hrefs and mount each with its own Eve baseUrl, sessionBase and newSessionHref. Key the chat by recipient and session. Messages are sent verbatim. Chat uses the same workspace header as Runs and Agents. Replies and text run results render GitHub-flavored Markdown. The processing label uses the [Beautiful UI Shimmer](https://www.beautifului.dev/r/shimmer.json), with its MIT license under components/ui.

## Agent results

Register optional views in the host’s client component using a Map keyed by the catalog ID. A view can load its component with `load: async () => ({ Results: (await import("my-agent/dashboard")).default })`. Keep React and styles in the browser entry point. The fallback handles text and JSON.

For Eve turns, tools can return a JSON field named `dashboardResult`. The last visible completed call supplying this field provides `data` alongside the assistant’s `message`. Enable `streamActivity` only for hosts implementing the Melon stream, summary and event-detail endpoints.

## Add an agent

Register its definition in `deployment/agents.config.ts`. Supply a stable ID, version, input and output schemas, example and execution function. The workbench reads the public catalog and run API. It can render plain text and structured results without a custom component. Existing workflows can still publish fixed steps. Set `delegation` to describe a capability, and `publicInstructions` only for guidance suitable for the operator. Keep secrets and private prompts server-side.

Register a lazy `AgentView` in `deployment/agent-views.config.ts` only if you need custom results or item labels. Put those components and styles inside the agent package. If the view cannot load, the workbench can still display generic results. The shared execution view requires no view registration.

## Describe roles and entry points

Selecting an agent in the catalog shows its roles underneath it. Select a role for its scope, base instructions and tools. On mobile the same roles appear in the picker. The parent owns launch options, the full tool catalog and schemas. **New run** uses the parent definition. Role selection never creates a new catalog entry or starts work.

Use `/agents/<id>#overview` for the parent of a role, `#entry-points` for launch options and `#tools` for the complete catalog. A role has its own links, such as `/agents/minutes#role/translator/instructions` and `/agents/minutes#role/translator/tools`. Encode each ID with `encodeURIComponent`. Switching between roles while browsing tools keeps that tab open when available.

- Use `roles` to describe who can take part, when each role starts and what it can access. Publish only safe base instructions. Use `agentIds` for links to separately registered agents. Actual assignments appear under **Execution** on each run.
- Use `entryPoints` to explain how callers start work. If a channel invokes an internal tool, describe it under that channel. Keep it out of `capabilities` unless the agent can also invoke it.
- Include `roleIds` on static and provider tools. A missing list leaves the tool visible on the parent’s **Tools** tab without assigning it to anyone. The runtime must enforce access independently of the catalog.

For example, a meeting assistant can publish this metadata.

```ts
{
  entryPoints: [{ channel: "Inbox", description: "Send a meeting transcript." }],
  roles: [
    { id: "editor", kind: "lead", name: "Editor", activation: "Every meeting",
      description: "Writes the minutes and approves revisions." },
    { id: "translator", kind: "delegate", name: "Translator", activation: "On request",
      description: "Translates selected paragraphs.", scope: "Only the assigned paragraphs." }
  ],
  capabilities: [
    { name: "read_notes", description: "Read assigned notes.", roleIds: ["editor", "translator"] },
    { name: "publish", description: "Publish approved minutes.", roleIds: ["editor"] }
  ]
}
```

## Read a run

- **Overview** shows the result, run status and reported progress. A percentage measures known work items. Inspect the agent's report for the scope of its input.
- **Execution** shows the agents and model sessions that participated. Expand the tool count to see calls grouped by name. Select a tool to open its calls in **Activity**. Each agent shows its own token usage. The run total includes all sessions and cached input.
- **Activity** shows individual requests, tool calls and saved outputs. Live views share the same event stream and can fall back to polling. **Inspect failure** opens the recorded error.
- **Decided by rules** filters Activity to items with an explicit automatic decision. A single item may involve several tool calls. The filter opens the recorded reason when available.

Use stable event IDs within a run. Group events under the actor or task ID in `parent`. Attach an `ExecutionActor` in `data.actor` at the start of an assignment. Its `parentId` identifies the assigning actor. Use `actor-end` to record completion. Keep actor events separate from committed top-level item outputs. A repeated attempt is still the same task. Independent model sessions in older runs stay separate unless the record identifies a parent.

## Recover interrupted work

Coordinated agents save inventory and completed results. After a worker restart, the replacement worker can restore those records. If repeated interruptions exhaust the workflow step’s retries, a new step can continue the same run when the previous step saved additional results. Cancellation, recorded errors and repeated loss without progress stop that recovery loop.

For a failed or cancelled run, the API can expose `canResume`. **Resume** sends `POST /api/runs/:id/resume` with the last `workflowId`. A new workflow can claim that attempt only once. The run URL, inventory, results and activity stay together. The model starts with fresh context and may repeat unfinished calls. Choose **Start over** to collect fresh inputs and reassess everything.
