import entries from "../../../deployment/agents.config";
import type { Agent } from "@melon/agent-contract";

export function makeCatalog(agents: Agent[]) {
  const map = new Map<string, Agent>();
  for (const agent of agents) {
    const { id } = agent.definition;
    if (!/^[a-z]+(?:-[a-z0-9]+)*$/.test(id) || map.has(id))
      throw new Error("Invalid or duplicate agent ID: " + id);
    map.set(id, agent);
  }
  return map;
}
export const catalog = makeCatalog(entries);
