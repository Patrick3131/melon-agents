import type { AgentInfoResult } from "eve/client";
import type { Agent } from "./agent.ts";
import type { AgentRole, Capability, Definition } from "./catalog.ts";
import agentTool from "eve/tools/agent";

const label = (name: string) =>
  name.replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase());

// Eve reports full names for installed slots, but cannot list the individual
// tools returned by a permission-dependent resolver without executing it.
export function mountedName(mount: string | undefined, name: string) {
  return mount ? mount + "__" + name : name;
}

function toolSchema(input: unknown) {
  const schema = input as {
    "~standard": { jsonSchema: { input(options: { target: "draft-2020-12" }): Record<string, unknown> } };
  };
  return schema["~standard"].jsonSchema.input({ target: "draft-2020-12" });
}

// Only application-relative logical paths are public, never compiler paths or URLs.
function source(logicalPath?: string) {
  return logicalPath && /^(?:[\w-]+\/)*[\w.-]+$/.test(logicalPath) ? { source: logicalPath } : {};
}

export function projectEve(
  def: Definition,
  options: NonNullable<Agent["eve"]>,
  info: AgentInfoResult,
  workspaceTools?: Record<
    string,
    { description?: string; inputSchema: unknown; roleIds?: readonly string[] }
  >,
  view: "profile" | "directory" = "profile",
  resolveSettings?: (child?: string) => AgentRole["settings"],
): Definition {
  // Only project public descriptors. Never serialize the raw inspection response,
  // unapproved prompts, connection URLs, resolver state or model credentials.
  const systemInstructions = view === "directory" ? undefined : info.instructions.static
    .filter(
      (entry) =>
        options.publicSystemPaths?.includes(entry.logicalPath) &&
        entry.owner.kind === "application" &&
        entry.role === "system",
    )
    .map((entry) => entry.content)
    .join("\n\n");
  const lead: AgentRole = {
    kind: "lead",
    id: "coordinator",
    name: "Coordinator",
    activation: "Every request",
    description: info.agent.description || def.description,
    ...options.lead,
    ...(resolveSettings && { settings: resolveSettings() }),
    ...(systemInstructions && { systemInstructions }),
  };
  const prefix = mountedName(options.mount, "");
  const children = info.subagents.local
    .filter(child => child.name.startsWith(prefix))
    .map(child => ({ ...child, name: child.name.slice(prefix.length) }));
  const roles: AgentRole[] = [
    lead,
    ...children.map((child) => {
      const extra = { ...options.subagents?.[child.name] };
      delete extra.tool;
      delete extra.workspace;
      return {
        kind: "delegate" as const,
        id: child.name,
        name: label(child.name),
        activation: "When delegated",
        ...extra,
        ...(resolveSettings && { settings: resolveSettings(child.name) }),
        model: options.models?.subagents[child.name] ?? extra.model,
        description: child.description || extra.description || label(child.name),
      };
    }),
  ];
  const workspace = !!workspaceTools && info.tools.dynamic.some(({ slug }) => slug === "files");
  const skills = info.skills.static.map(skill => skill.name);
  // The host still applies the directory's response allowlist. Skip schema
  // conversion and tool inspection when only the live roster is requested.
  if (view === "directory") return { ...def, roles, workspace, skills, settings: lead.settings };
  // Eve lists root tools only. Registered children bind the same workspace tools.
  const fileCallers = roles.filter((_, index) => index === 0 ||
    options.subagents?.[children[index - 1].name]?.workspace !== "none").map(role => role.id);
  const tools = new Map<string, Capability>();
  function add(tool: Capability) {
    const current = tools.get(tool.name);
    if (!current) return tools.set(tool.name, tool);
    const callers = [
      ...new Set([...(current.roleIds ?? []), ...(tool.roleIds ?? [])]),
    ];
    const variants = { ...current.byRole };
    for (const id of tool.roleIds ?? []) {
      if (!current.roleIds?.includes(id))
        variants[id] = { description: tool.description, schema: tool.schema, deferred: !!tool.deferred, ...tool.byRole?.[id] };
    }
    tools.set(tool.name, {
      ...current, roleIds: callers, byRole: variants,
      ...(tool.conditional && { conditional: true }),
      ...(tool.deferred && (!tool.roleIds || tool.roleIds.some(id => current.roleIds?.includes(id))) && { deferred: true }),
    });
  }
  for (const t of info.tools.static) {
    // Shared root tools (e.g. workflow) also apply to mounted leads.
    if (t.owner.kind !== "application" || (t.name.includes("__") && !t.name.startsWith(prefix))) continue;
    const schema = t.inputSchema;
    tools.set(t.name, {
      name: t.name,
      description: t.description,
      ...source(t.logicalPath),
      ...(t.requiresApproval && { limitations: "Requires approval." }),
      ...(t.outputSchema && typeof t.outputSchema === "object" && !Array.isArray(t.outputSchema)
        ? { outputSchema: t.outputSchema as Record<string, unknown> }
        : {}),
      roleIds: [lead.id],
      ...(schema && typeof schema === "object" && !Array.isArray(schema)
        ? { schema: schema as Record<string, unknown> }
        : {}),
    });
  }
  // Eve lists local delegates separately and adds taskId at model-call time.
  for (const child of children) {
    if (options.subagents?.[child.name]?.tool === false || tools.has(prefix + child.name)) continue;
    const description = child.description || options.subagents?.[child.name]?.description;
    if (!description) continue;
    const schema = agentTool.inputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" });
    add({
      name: prefix + child.name,
      ...source(child.logicalPath),
      description,
      roleIds: [lead.id],
      conditional: true,
      schema: {
        ...schema,
        properties: {
          ...schema.properties as object,
          taskId: { type: "string", description: "Continue an existing agent task. Omit to start a new one." },
        },
      },
    });
  }
  // The host publishes the same Code Mode definition its specialists mount.
  // Eve's info endpoint only lists static tools on the root.
  if (roles.length > 1) {
    for (const [name, tool] of Object.entries(options.specialistTools ?? {})) {
      const roleIds = roles.slice(1).map(role => role.id)
        .filter(id => !tool.roleIds || tool.roleIds.includes(id));
      if (roleIds.length) add({
        ...(tool.deferred && { deferred: true }),
        name, description: tool.description, schema: toolSchema(tool.inputSchema), roleIds,
        ...(tool.condition && { condition: tool.condition, conditional: true }),
      });
    }
  }
  // Never run an authorization-dependent resolver on behalf of a catalog visitor.
  for (const { slug, logicalPath } of info.tools.dynamic) {
    if (workspaceTools && fileCallers.length && slug === "files") {
      for (const [name, tool] of Object.entries(workspaceTools)) {
        const roleIds = fileCallers.filter(id => !tool.roleIds || tool.roleIds.includes(id));
        if (!roleIds.length) continue;
        const schema = toolSchema(tool.inputSchema);
        // A shared resolver exposes one capability. Only the extension's
        // runtime ID differs for delegates. Unrelated mounts stay distinct.
        add({
          name,
          description: tool.description ?? name,
          schema,
          roleIds,
          conditional: true,
          ...(prefix && roles.length > 1 && {
            byRole: Object.fromEntries(
              roles.slice(1).filter(role => roleIds.includes(role.id)).map(role => [role.id, { name: prefix + name }]),
            ),
          }),
        });
      }
    }
    if (!slug.startsWith(prefix)) continue;
    const local = slug.slice(prefix.length);
    for (const [name, tool] of Object.entries(
      options.dynamicTools?.[local] ?? {},
    )) {
      add({
        conditional: true,
        ...(tool.deferred && { deferred: true }),
        name: name === local ? slug : prefix + name,
        ...source(logicalPath),
        ...(tool.condition && { condition: tool.condition }),
        description: tool.description,
        schema: toolSchema(tool.inputSchema),
        roleIds: [lead.id],
      });
    }
  }
  for (const tool of def.capabilities ?? []) {
    const roleIds = tool.roleIds?.filter((id) =>
      roles.some((r) => r.id === id),
    );
    if (roleIds?.length === 0) continue;
    // The extension namespace belongs to the lead. A child's dynamic tools
    // run in its own local catalog, even when both roles use the same tool.
    if (!roleIds || roleIds.includes(lead.id))
      add({ ...tool, name: prefix + tool.name, roleIds: roleIds && [lead.id] });
    const delegates = roleIds?.filter(id => id !== lead.id);
    if (delegates?.length) add({ ...tool, roleIds: delegates });
  }
  return {
    ...def,
    schedules: (info.schedules ?? [])
      .filter(s => !options.mount || s.name === options.mount || s.name.startsWith(prefix))
      .map(({ name, cron, timezone }) => ({ name, cron, timezone })),
    roles,
    workspace,
    delegation: roles.length > 1,
    capabilities: [...tools.values()],
    // Resolve local declarations while the installation mount is known. A lead
    // and a specialist may publish separate actions with the same local name.
    ...(def.behaviors && { behaviors: def.behaviors.map(item => {
      if (!item.tools) return item;
      const keys = item.tools.flatMap(name => {
        const matches = [name, prefix + name].filter(key => {
          const tool = tools.get(key);
          return tool && (!item.roleIds || item.roleIds.some(id => tool.roleIds?.includes(id)));
        });
        return matches.length || tools.has(name) ? matches : [name];
      });
      return { ...item, tools: [...new Set(keys)] };
    }) }),
    model: options.models?.lead ?? info.agent.model.id ?? def.model,
    settings: lead.settings,
    skills,
  };
}

// A trusted session dashboard can address each native agent individually.
// Reuse the same role and tool projection as the hosted product catalog.
export function sessionDefinitions(
  info: AgentInfoResult,
  title: string,
): Definition[] {
  const base = {
    version: "current",
    inputSchema: {
      type: "object",
      properties: { message: { type: "string" } },
    },
    outputSchema: {},
    example: { message: "Describe your capabilities." },
  };
  const root = projectEve(
    {
      ...base,
      id: "coordinator",
      name: title,
      description:
        info.agent.description ||
        "Coordinates the conversation and specialist work.",
    },
    {},
    info,
  );
  const { roles, ...coordinator } = root;
  const children = (roles ?? []).filter((role) => role.kind === "delegate");
  return [
    {
      ...coordinator,
      instructions:
        info.instructions.static
          .filter((i) => i.owner.kind === "application")
          .map((i) => i.content)
          .join("\n\n") || undefined,
      agentIds: children.map((child) => child.id),
    },
    ...children.map((child) => ({
      ...base,
      id: child.id,
      name: child.name,
      description: child.description,
      model: child.model,
      capabilities: root.capabilities?.filter((t) =>
        t.roleIds?.includes(child.id),
      ),
    })),
  ];
}
