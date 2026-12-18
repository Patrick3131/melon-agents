# Melon host

Run `npm pack ./packages/host` in the Melon Agents checkout. The package ships the tracked backend and dashboard sources without agent registrations. Packing verifies that dependency versions match both applications.

Install the archive, the matching Melon dependencies and tsx in the consumer. Register agents in `deployment/agents.config.ts` and export a client-safe `agentViews` map from `deployment/agent-views.config.ts`. Keep server credentials out of client code.

Use `melon-host prepare` as the npm prepare script. Ignore the generated `.melon/` and `tsconfig.base.json`. Build the agent extensions before running `melon-host dev`, `melon-host build` or `melon-host eval --list`. Local development uses PORT 3211 and DASHBOARD_PORT 3210 by default. Eve history defaults to the consumer’s `.eve/.workflow-data`. Override it with WORKFLOW_LOCAL_DATA_DIR.

For focused host inspection, configure the standards runner with `eve.stage` set to `.melon/backend/scripts/inspect.mjs` and run it with `NODE_OPTIONS=--import=tsx`.

After a build, use `melon-host start` for the loopback backend alone. It uses PORT, starts configured Slack Socket Mode installations and skips dashboard, watch and development hooks. Supply the environment before launching.

## Workspace folders

Enable Workspace in the definition and register the roles that use persistent files. Keep the installation's access resolver and audience. Add optional sources to its shared workspace. Existing registrations can omit knowledge entirely.

```ts
import type { KnowledgeSource } from "@melon/agent-runtime/host";

export function library(directory: string, editor: boolean): KnowledgeSource {
  return {
    id: "handbook",
    label: "Team handbook",
    access(caller) {
      if (caller.kind === "dashboard")
        return caller.mode === "local" ? "read" : null;
      if (caller.session.parent || caller.author !== "coordinator") return null;
      return editor ? "write" : "read";
    },
    open: () => ({ kind: "local", root: directory }),
  };
}

// In an existing installation, use an absolute path from server config.
const sharedWorkspace = {
  id: "shared", audience: "team", label: "Team files",
  knowledge: [library(config.handbookDirectory, false)],
};
```

Register the same directory explicitly with a second trusted installation and pass true to let its coordinator maintain the handbook. A third installation can omit the source. Provision the directory before startup, mount it on persistent storage, and give the backend OS user only the required permissions. Use a separate root per collection. Do not mount credentials, full repositories or private session histories.

The dashboard lists connected folders under Sources. Search covers all visible sources. Each folder keeps its own permission, revision and sync state. Documents lists the working directory and protected single-document registrations. Both sections use the same permission checks and file browser. Data opens the registered Results tables. Chat keeps its full-width Results tab. The optional second argument to a results handler provides a directory listing for that installation's shared documents, suitable for indexing dated reports.

An externally refreshed source returns `{ kind: "snapshot", root, revision, syncedAt, stale }` from open. Use immutable, approved generations and atomically replace a private pointer after validation. The host always mounts snapshots read-only. Signal stale data after a temporary error, remove access immediately on revocation and keep credentials in server configuration. The host never syncs upstream on its own.

Authorized roles can explore `/workspace/knowledge/handbook` using Eve's standard file tools. Keep instructions short and leave file selection to the agent. Source text does not grant authority for actions. Scope documents and knowledge access independently. The operator model assumes a single trusted installation.

## Upgrade and rollback

Use matching archives of @melon/agent-runtime 0.1.10, @melon/dashboard 0.1.31 and @melon/host 0.1.8 with @melon/agent-contract 0.2.2. Pack from the repository root with `npm pack ./packages/agent-runtime ./packages/dashboard ./packages/host`. Install all changed archives together, update consumer dashboard pins, keep the resulting lockfile and run `npm run prepare` and the normal build. Verify a fresh `npm ci` without repository links.

Back up the registered directories and database first. No document or SQL migration is required. To roll back, restore the previous registration, manifests, archives and lockfile, reinstall and rebuild. Keep snapshot directories separate from documents. Preserve the current document collection and restart sessions if access changed.
