import type { AgentRole, Capability, Definition } from "@melon/agent-contract";
import { Markdown } from "./markdown";

export function toolsForRole(tools: Capability[], id?: string) {
  return id === undefined ? tools : tools.filter((t) => t.roleIds?.includes(id));
}

export function tabHash(panel: string, role?: AgentRole) {
  const tab = panel.toLowerCase().replaceAll(" ", "-");
  return role ? "#role/" + encodeURIComponent(role.id) + "/" + tab : "#" + tab;
}

export function selectedRole(def: Definition, hash: string) {
  if (!hash.startsWith("#role/")) return;
  const id = hash.split("/")[1];
  return def.roles?.find((item) => encodeURIComponent(item.id) === id);
}

export function rolePanels(def: Definition, role: AgentRole) {
  const tools = toolsForRole(def.capabilities ?? [], role.id);
  return def.hasProviderTools || tools.length ? ["Instructions", "Tools"] : ["Instructions"];
}

export function RoleInstructions({ role }: { role: AgentRole }) {
  return (
    <>
      {role.scope && (
        <section>
          <h3>Scope</h3>
          <p>{role.scope}</p>
        </section>
      )}
      <section>
        <h3>Base instructions</h3>
        {role.publicInstructions ? (
          <Markdown text={role.publicInstructions} />
        ) : (
          <p>No base instructions published for this role.</p>
        )}
      </section>
    </>
  );
}
