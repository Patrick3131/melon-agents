import { installations } from "./installation";
import type { Agent } from "@melon/agent-contract";

export function makeCatalog(agents: Agent[]) {
  const mounts = new Set<string>();
  const map = new Map<string, Agent>();
  for (const agent of agents) {
    const { id } = agent.definition;
    if (!/^[a-z]+(?:-[a-z0-9]+)*$/.test(id) || map.has(id))
      throw new Error("Invalid or duplicate agent ID: " + id);
    const mount = agent.eve?.mount;
    if (mount && mounts.has(mount)) throw new Error("Duplicate Eve mount: " + mount);
    if (mount) mounts.add(mount);
    map.set(id, agent);
  }
  return map;
}
export const catalog = makeCatalog(installations.map(entry => entry.agent));

export function recordedAgent(id: string, version: string) {
  const agent = catalog.get(id);
  return agent?.definition.version === version ? agent : agent?.previousVersion?.(version);
}
