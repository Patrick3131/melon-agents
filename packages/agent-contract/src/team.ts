import type { AgentRole, Definition } from "./catalog.ts";

type Member = Pick<Definition, "name" | "description">;
export type TeamSpecialist = Pick<AgentRole, "name" | "description"> & { systemInstructions: string };

/** Use the same public role summary in agent instructions and the dashboard roster. */
export function specialistSummary(role: Member) {
  return role.description.split(/(?<=\.)\s/, 1)[0];
}

const alphabetical = new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare;

export function renderTeam(name: string, agents: Definition[], workspace: NonNullable<Definition["resources"]>) {
  const members = agents.filter(a => a.groups?.includes(name));
  const lines = ["# " + name];
  const guide = members.find(member => member.teamGuides && Object.hasOwn(member.teamGuides, name))?.teamGuides?.[name];
  if (guide) lines.push("", guide);
  lines.push("", "## Members");
  for (const agent of [...members].sort((a,b) => alphabetical(a.name,b.name))) {
    const tools = new Set((agent.capabilities ?? []).map(t => t.service || t.label || t.name.replaceAll("_", " ")));
    const services = agent.behaviors?.filter(b => b.kind === "integration").map(b => b.name) ?? [];
    lines.push("", "### " + agent.name, agent.description);
    if (agent.dashboardChat || agent.conversation) lines.push("Ask directly in the dashboard.");
    else if (agent.channelOnly) lines.push("Reach via " + agent.channelOnly.channel + ".");
    for (const role of [...(agent.roles ?? [])].sort((a,b) => alphabetical(a.name,b.name))) {
      if (role.kind !== "delegate") continue;
      lines.push("- " + role.name + " via " + agent.name + " — " + specialistSummary(role));
    }
    if (tools.size) lines.push("", "Tools include " + [...tools].sort(alphabetical).slice(0, 6).join(", ") + ".");
    if (services.length) lines.push("Connections depend on the caller — " + services.sort(alphabetical).join(", ") + ".");
    const skills = [...new Set([...(agent.skills ?? []), ...(agent.skillBundles ?? []).map(s => s.name)])];
    if (skills.length) lines.push("Skills include " + skills.sort(alphabetical).slice(0, 6).join(", ") + ".");
  }
  const resources = [...workspace].sort((a,b) =>
    alphabetical(a.label ?? a.name, b.label ?? b.name));
  if (resources.length) lines.push("", "## Workspace");
  for (const r of resources) lines.push("- " + (r.label ?? r.name) + " — " + r.audience + " · " + r.actions + " · " + r.storage);
  return lines.join("\n");
}

export type RoleDocument = Member & { instructions: string; good?: string };
type TeamDocument = { name: string; instructions: string };

/** Keep the role first. The full guide and installed roster belong in the workspace. */
export function roleContext(role: RoleDocument, team?: TeamDocument, options: { principles?: string; specialist?: string; workspace?: boolean } = {}) {
  const sections = [role.instructions, options.principles];
  if (team) {
    // The standards validator requires these headings in this order.
    const goal = team.instructions.split(options.specialist ? /^#{1,2} Objectives$/m : /^#{1,2} Collaboration$/m)[0].trim();
    sections.push("# Team context — " + team.name + "\n\n" + goal);
  }
  const folder = options.specialist ? "subagents/" + options.specialist + "/" : "";
  if (options.workspace) sections.push("## Workspace\n\nWhen mounted, use /workspace/knowledge/guide/AGENTS.md for paths and access." +
    (team ? " See TEAM.md in that folder for team responsibilities and colleagues." : "") +
    (role.good ? " Worked cases are in /workspace/knowledge/instructions/" + folder + "good.md." : ""));
  const files: Record<string, string> = {
    "agent.md": "# " + role.name + "\n\n" + role.description + "\n\n" +
      role.instructions.replaceAll(/\]\(references\/good\.md(?=[#)])/g, "](good.md"),
  };
  if (role.good) files["good.md"] = role.good;
  // Keep the emitted declaration independent of the optional team parameter.
  const catalog: Pick<Definition, "groups" | "teamGuides"> = team
    ? { groups: [team.name], teamGuides: { [team.name]: team.instructions } }
    : {};
  return {
    catalog,
    systemInstructions: sections.filter(Boolean).join("\n\n"),
    files,
  };
}

/** Assemble one installed lead and its mounted specialists. The caller selects authorized roles. */
export function teamContext<K extends string = never>(
  team: TeamDocument, lead: RoleDocument, roles?: Record<K, RoleDocument>,
) {
  const context = roleContext(lead, team, { workspace: true });
  const files: Record<string, string> = { ...context.files };
  const specialists: Record<string, TeamSpecialist> = {};
  for (const [id, role] of Object.entries<RoleDocument>(roles ?? {})) {
    const child = roleContext(role, team, { specialist: id, workspace: true });
    for (const [name, content] of Object.entries(child.files)) files["subagents/" + id + "/" + name] = content;
    specialists[id] = {
      name: role.name, description: role.description, systemInstructions: child.systemInstructions,
    };
  }
  return { ...context, files, specialists: specialists as Record<K, TeamSpecialist> };
}
