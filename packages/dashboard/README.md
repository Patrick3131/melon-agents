# Melon dashboard
Shared Next.js workbench and Eve conversation UI. A host imports the client workbench from `@melon/dashboard/workbench`, supplies its optional result-view registry, imports `@melon/dashboard/styles.css`, and mounts the handlers from `@melon/dashboard/proxy` at /api/[...path]. The workbench expects the Melon catalog/run API.
For an Eve service, mount SessionChat from `@melon/dashboard/chat` at / and /s/[sessionId], import `@melon/dashboard/styles.css` and `@melon/dashboard/chat.css`, and mount sessionProxy from `@melon/dashboard/session-proxy` at /eve/v1/[...path]. Configure the upstream origin and optional token server-side. The supplied proxy is for trusted operator hosts. Authenticate operators before exposing it on a shared network.
Build a distributable dependency with npm pack ./packages/dashboard from the repo root. Package @melon/agent-contract alongside it until both packages are published. Use transpilePackages in Next.js for the TypeScript entries.

Use the workbench at /agents and /runs. For native Eve sessions, createEveRuns accepts an authenticated Eve client, a session discovery function, and the root agent display name. Return a revision that changes with the session stream so repeated polls can reuse the projection. The adapter exposes each retained coordinator or specialist turn as a run. Configure newRunHref and sessionBase to connect the workbench to the host's conversation UI.

Pass recipient with a name and optional description. For multiple recipients, supply their names and chat hrefs and mount each with its own Eve baseUrl, sessionBase and newSessionHref. Key the chat by recipient and session. Messages are sent verbatim. Chat uses the same workspace header as Runs and Agents. Replies and text run results render GitHub-flavored Markdown. The processing label uses the [Beautiful UI Shimmer](https://www.beautifului.dev/r/shimmer.json), with its MIT license under components/ui.

## Agent results

Register optional views in the host’s client component using a Map keyed by the catalog ID. A view can load its component with `load: async () => ({ Results: (await import("my-agent/dashboard")).default })`. Keep React and styles in the browser entry point. The fallback handles text and JSON.

For Eve turns, tools can return a JSON field named `dashboardResult`. The last visible completed call supplying this field provides `data` alongside the assistant’s `message`. Enable `streamActivity` only for hosts implementing the Melon stream, summary and event-detail endpoints.
