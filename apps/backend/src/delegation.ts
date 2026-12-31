import { createHash } from "node:crypto";
import { resolveSessionAuth, type Installation } from "@melon/agent-runtime/host";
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
    const admitted = await resolveSessionAuth(entry, {
      ...auth, attributes: { ...auth.attributes, melonMount: mount },
    }, request.signal);
    if (!admitted) continue;
    const subject = ["studio", entry.agent.definition.id, admitted.subject ?? ""];
    // Eve reads delegated task history by identity before any tool can recheck it.
    // Scope that identity to server-added context, never transport metadata.
    const scope = Object.entries(admitted.attributes).filter(([key, value]) =>
      key !== "melonMount" && value !== auth.attributes?.[key]);
    if (scope.length) subject.push(createHash("sha256").update(JSON.stringify(scope.sort())).digest("hex"));
    result.push({ entry, auth: { ...admitted, subject: JSON.stringify(subject) } });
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
