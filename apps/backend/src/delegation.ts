import type { Installation } from "@melon/agent-runtime/host";
import type { AuthResult } from "eve/channels/auth";

export type Grant = { entry: Installation; auth: AuthResult };

export async function grants(entries: Installation[], request: Request) {
  const result: Grant[] = [];
  for (const entry of entries) {
    const mount = entry.agent.eve?.mount;
    if (!entry.delegation || !mount) continue;
    const auth = await entry.delegation.authenticate(request);
    if (!auth || auth.principalType === "anonymous" || !auth.principalId) continue;
    // Eve's invocation ownership uses identity, not arbitrary attributes.
    // Bind it to this installation even when several share one verifier.
    result.push({ entry, auth: {
      ...auth, subject: JSON.stringify(["studio", entry.agent.definition.id, auth.subject ?? ""]),
      attributes: { ...auth.attributes, melonMount: mount },
    } });
  }
  return result;
}

export function skills(allowed: Grant[]) {
  return allowed.map(({ entry }) => {
    const { id, name, description } = entry.agent.definition;
    const schedule = entry.scheduleTool && entry.scheduling?.state === "ready"
      ? entry.delegation?.scheduleDescription : undefined;
    return { id, name, description: [description, schedule].filter(Boolean).join(" "), tags: [id] };
  });
}
