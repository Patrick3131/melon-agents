import type { AgentRole, Definition } from "./catalog.ts";

type Member = Pick<Definition, "name" | "description">;
export type TeamSpecialist = Pick<AgentRole, "name" | "description"> & { systemInstructions: string };

/** Use the same public role summary in agent instructions and the dashboard roster. */
export function specialistSummary(role: Member) {
  return role.description.split(/(?<=\.)\s/, 1)[0];
}

/** Describe colleagues without sharing their instructions or deriving any grants. */
export function teamContext<K extends string>({ name, members, lead, roles, guidance = [] }: {
  name: string;
  members: readonly Member[];
  lead: string;
  roles: Record<K, TeamSpecialist>;
  guidance?: readonly string[];
}) {
  const ids = Object.keys(roles) as K[];
  const brief = [
    "Team — " + name,
    ...members.map(member => member.name + " — " + member.description),
    ...(ids.length ? ["Specialists working with " + lead] : []),
    ...ids.map(id => roles[id].name + " — " + specialistSummary(roles[id])),
    ...guidance,
  ].join("\n");
  const specialists = { ...roles };
  for (const id of ids) {
    const role = roles[id];
    specialists[id] = { ...role, systemInstructions: role.systemInstructions + "\n\n" + brief };
  }
  return { brief, specialists };
}

type RoleDocument = Member & { instructions: string };
type TeamDocument = {
  name: string;
  instructions: string;
  members: readonly (Member & { id: string })[];
};

/** Pass only an authorized team and role. Keep assignments and live state outside this prefix. */
export function roleContext(role: RoleDocument, team?: TeamDocument, principles = "") {
  const files: Record<string, string> = {
    "agent.md": "# " + role.name + "\n\n" + role.description + "\n\n" + role.instructions,
  };
  if (team) {
    files["team.md"] = "# " + team.name + "\n\n" + team.instructions;
    files["directory.md"] = teamContext({
      name: team.name,
      members: [...team.members].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      lead: role.name,
      roles: {},
    }).brief;
  }
  return {
    systemInstructions: [principles, files["team.md"], files["directory.md"], role.instructions]
      .filter(Boolean).join("\n\n"),
    files,
  };
}
