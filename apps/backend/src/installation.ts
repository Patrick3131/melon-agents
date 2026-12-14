import { install } from "../../../deployment/agents.config";

// Resolve storage only when an agent requests it, after the host selects its environment.
export const installations = install(async (statement, args) => {
  const { sql } = await import("./store");
  return sql(statement, args);
});
