import type { AgentRole, Capability, Definition, FieldSchema } from "@melon/agent-contract";
import { Markdown } from "../markdown";

export function toolLabel(name: string, tools: readonly { name: string }[]) {
  const local = name.split("__").at(-1)!;
  // A combined catalog may contain the same tool from multiple mounts.
  return tools.some(tool => tool.name !== name && tool.name.split("__").at(-1) === local)
    ? name : local;
}

export function toolsForRole(tools: Capability[], id?: string) {
  if (id === undefined) return tools;
  return tools.filter((t) => t.roleIds?.includes(id)).map((tool) =>
    tool.byRole?.[id] ? { ...tool, ...tool.byRole[id] } : tool,
  );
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

export function skillsForRole(def: Definition, id?: string) {
  return (def.skillBundles ?? []).filter(skill => !id || Object.hasOwn(skill.guides, id));
}

// Only explicitly declared actor IDs belong to a role. A tool can also be scratch-only.
export function accessForRole(def: Definition, id?: string) {
  const rows = def.access ?? [];
  return id === undefined ? rows : rows.filter(row => row.actor === id);
}

export function behaviorsForRole(def: Definition, id?: string) {
  const rows = def.behaviors ?? [];
  return id === undefined ? rows : rows.filter(row => row.roleIds?.includes(id));
}

export function behaviorsForTool(def: Definition, name: string, id?: string) {
  const local = name.split("__").at(-1)!;
  // A local reference cannot distinguish two installations with the same tool.
  if ((def.capabilities ?? []).filter(t => t.name.split("__").at(-1) === local).length > 1) return [];
  return behaviorsForRole(def, id).filter(row => row.tools?.includes(local));
}

export function rolePanels(def: Definition, role: AgentRole) {
  const tools = toolsForRole(def.capabilities ?? [], role.id);
  return [
    "Instructions",
    ...(behaviorsForRole(def, role.id).length ? ["System"] : []),
    ...(accessForRole(def, role.id).length ? ["Access"] : []),
    ...(def.hasProviderTools || tools.length ? ["Tools"] : []),
    ...(skillsForRole(def, role.id).length ? ["Skills"] : []),
  ];
}

export function RoleModel({ def, role }: { def: Definition; role?: AgentRole }) {
  const model = role?.model ?? def.model;
  if (!model) return null;
  return <>{model}{role?.kind === "delegate" && !role.model && " (inherited)"}</>;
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
        <h3>{role.systemInstructions ? "System instructions" : "Base instructions"}</h3>
        {role.systemInstructions ? (
          <Markdown text={role.systemInstructions} />
        ) : role.publicInstructions ? (
          <Markdown text={role.publicInstructions} />
        ) : (
          <p>No base instructions published for this role.</p>
        )}
      </section>
      {role.runtimeContext && (
        <section>
          <h3>Added at runtime</h3>
          <p>{role.runtimeContext}</p>
        </section>
      )}
    </>
  );
}

export function ToolInputs({ schema }: { schema: FieldSchema }) {
  const fields = Object.entries((schema.properties ?? {}) as Record<string, FieldSchema>);
  if (!fields.length) return null;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return (
    <>
      <h4>Inputs</h4>
      {typeof schema.description === "string" && <p>{schema.description}</p>}
      <dl>
        {fields.map(([name, field]) => (
          <div key={name}>
            <dt>
              <code>{name}</code>
              <span>{required.has(name) ? "Required" : "Optional"}</span>
              {Array.isArray(field?.enum)
                ? <span>{field.enum.join(" / ")}</span>
                : typeof field?.type === "string" && <span>{field.type}</span>}
            </dt>
            {typeof field?.description === "string" && <dd>{field.description}</dd>}
          </div>
        ))}
      </dl>
    </>
  );
}
