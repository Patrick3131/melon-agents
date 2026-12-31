import { assignmentDefaults } from "./workspace/assignments";
import { attachGuides, provisionTeam } from "./workspace/guide-source";
import { install } from "./registry.mjs";

// Resolve storage only when an agent requests it, after the host selects its environment.
const defaults = assignmentDefaults(install(async (statement, args) => {
  const { sql } = await import("./store");
  return sql(statement, args);
}).map(provisionTeam));
export const installations = attachGuides(defaults.installations);
export const assignmentHooks = defaults.hooks;
