import { attachGuides } from "./workspace/guide-source";
import { install } from "./registry.mjs";

// Resolve storage only when an agent requests it, after the host selects its environment.
export const installations = attachGuides(install(async (statement, args) => {
  const { sql } = await import("./store");
  return sql(statement, args);
}));
