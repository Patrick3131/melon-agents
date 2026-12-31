import { toolsForRole, toolKey, type RoleTool } from "@melon/agent-contract";
export { toolsForRole, toolKey, type RoleTool };
import type { AgentRole, Definition, FieldSchema, ToolCatalog } from "@melon/agent-contract";
import { Markdown } from "../markdown";
import { teamLink } from "../../lib/teams";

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

// A parent dashboard connection can serve multiple callers. Only explicitly
// attributed actions belong to a selected role. Never merge them into its count.
export function connectedActions(catalog?: ToolCatalog, roleId?: string) {
  return toolsForRole(catalog?.tools ?? [], roleId).filter(tool => tool.service);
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

// Only the viewer's published single-file resource can supply the text and edit link.
export function lessonForRole(def: Definition, id = "coordinator", team = "") {
  const folder = "lessons_" + id;
  const resource = def.resources?.find(r => r.folder === folder);
  const file = resource?.singleFile;
  if (!file) return;
  const agent = def.id;
  return { agent, folder, file, href: teamLink(team, "files", { agent, view: resource.id, file }) };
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
  const skills = id === undefined ? def.skills : def.roles?.find(r => r.id === id)?.skills;
  for (const name of skills ?? []) names.add(name);
  return { tools: keys.size, skills: names.size };
}

// Only explicit delegates contribute to the "via specialists" hint. Never
// add their skills or tools to the lead's registered counts.
export function profileCounts(def: Definition, role?: AgentRole) {
  const counts = registeredCounts(def, role?.id);
  const specialists = role && role.kind !== "lead" ? [] : (def.roles ?? [])
    .filter(actor => actor.kind === "delegate")
    .map(actor => ({ actor, counts: registeredCounts(def, actor.id) }));
  const delegatedSkills = specialists.some(s => s.counts?.skills);
  return { counts, specialists, delegatedSkills };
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
        ) : !role.publicInstructions && <p>No base instructions published for this role.</p>}
        {role.publicInstructions && role.publicInstructions !== role.systemInstructions &&
          <Markdown text={role.publicInstructions} />}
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

export function ToolInputs({ schema, title = "Inputs" }: { schema: FieldSchema; title?: string }) {
  const fields = Object.entries((schema.properties ?? {}) as Record<string, FieldSchema>);
  if (!fields.length) return <><h4>{title}</h4>
    <p>{typeof schema.description === "string" ? schema.description :
      schema.type === "object" && schema.additionalProperties === false ? "No fields." :
      typeof schema.type === "string" ? schema.type : "See technical details."}</p></>;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  return (
    <>
      <h4>{title}</h4>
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
