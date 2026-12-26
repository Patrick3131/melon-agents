import type { AgentRole, Capability, Definition, FieldSchema } from "@melon/agent-contract";
import { Markdown } from "../markdown";

// A display name may be reused by separately mounted lead and specialist
// actions. Qualify those titles with a caller, keeping the key for navigation.
export function actionLabels(tools: RoleTool[], roles: AgentRole[] = []) {
  const title = (tool: RoleTool) => {
    const label = tool.label ?? tool.name.split("__").at(-1)!.replace(/[-_]/g, " ");
    return label.replace(/^./, c => c.toUpperCase());
  };
  const labels = new Map<string, number>();
  for (const tool of tools) labels.set(title(tool), (labels.get(title(tool)) ?? 0) + 1);
  const scope = (tool: RoleTool) => roles.filter(r => tool.roleIds?.includes(r.id))
    .map(r => r.kind === "lead" ? "Lead" : r.name).join(", ");
  return (tool: RoleTool) => {
    const label = title(tool);
    if (labels.get(label) === 1) return label;
    const actors = scope(tool);
    const ambiguous = tools.some(t => t !== tool && title(t) === label && scope(t) === actors);
    return label + " · " + (actors && !ambiguous ? actors : toolKey(tool));
  };
}

// Keep the public catalog key when a role has a different runtime name.
export type RoleTool = Capability & { catalogKey?: string };
export function toolKey(tool: RoleTool) { return tool.catalogKey ?? tool.name; }

export function toolsForRole(tools: Capability[], id?: string): RoleTool[] {
  if (id === undefined) return tools;
  return tools.filter((t) => t.roleIds?.includes(id)).map((tool) =>
    tool.byRole?.[id] ? { ...tool, ...tool.byRole[id], catalogKey: tool.name } : tool,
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
  return behaviorsForRole(def, id).filter(row => row.tools?.includes(name));
}

export function registeredCounts(def: Definition, id?: string) {
  if (def.catalogNotice) return;
  const keys = new Set(toolsForRole(def.capabilities ?? [], id).filter(tool => !tool.service).map(toolKey));
  const names = new Set(skillsForRole(def, id).map(bundle => bundle.name));
  if (id === undefined) for (const name of def.skills ?? []) names.add(name);
  return { tools: keys.size, skills: names.size };
}

export function countLabel(def: Definition, id?: string) {
  const count = registeredCounts(def, id);
  return count ? count.tools + (count.tools === 1 ? " tool" : " tools") + " · " +
    count.skills + (count.skills === 1 ? " skill" : " skills") : "Catalog unavailable";
}

export function rolePanels(def: Definition, role: AgentRole) {
  const tools = toolsForRole(def.capabilities ?? [], role.id);
  return [
    "Instructions",
    ...(behaviorsForRole(def, role.id).length ? ["How it works"] : []),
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
