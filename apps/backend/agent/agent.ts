import { defineAgent } from "eve";
import { storage } from "../src/config";
import { installations } from "../src/installation";
import { defineDynamic } from "eve/models";
import { selectModel, configureProvider, sessionHistory } from "@melon/agent-runtime";

const byMount = new Map(installations.map(({ agent }) => [agent.eve?.mount, agent.eve?.models]));
configureProvider([...byMount.values()].flatMap(models =>
  models ? [models.lead, ...Object.values(models.subagents)] : [],
));
const transports = new Set(installations.flatMap(entry =>
  [entry.scheduleTool, entry.workspaceSchedules?.adapter].filter((name): name is string => !!name),
));
const model = defineDynamic(({ session }) => {
  const mount = session.auth.current?.attributes.melonMount;
  return selectModel(session.id, typeof mount === "string" ? byMount.get(mount)?.lead : undefined, transports);
});

export default defineAgent({
  model,
  // Expose file tools only through the authenticated workspace resolver.
  defaultTools: false,
  // Local Eve evals otherwise try to parse the native zstd binary as JavaScript.
  build: { externalDependencies: [...new Set([
    "@mongodb-js/zstd",
    // Share the scheduler parser and its time-zone library across extension mounts.
    "cron-parser",
    ...installations.flatMap(entry => entry.build?.externalDependencies ?? []),
  ])] },
  experimental: {
    workflow: {
      world: storage.postgres ? "@workflow/world-postgres" : "local",
      ...sessionHistory,
    },
  },
});
