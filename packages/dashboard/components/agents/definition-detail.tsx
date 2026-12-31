"use client";

import { alphabetical } from "../../lib/alphabetical";
import type { AgentRole, Definition, ToolCatalog, WorkspaceResource } from "@melon/agent-contract";
import {
  ArrowUpRight, Braces, BookOpen, Check, ChevronRight, Copy, CornerDownRight, Folder, Info, MessageSquarePlus,
  Settings2, Table2, LayoutList, ScrollText, Wrench, Database, Terminal, Workflow, FileText,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { definitionHref } from "../../lib/utils";
import { teamLink } from "../../lib/teams";
import { canChat, chatHref } from "../../lib/directory";
import { Connections, connectionLabel, useConnections } from "./connections";
import { IconAction } from "../ui/icon-action";
import { Pin } from "../navigation/team-controls";
import { Documents, useWorkspaceDocument } from "../workspace/documents";
import { Markdown } from "../markdown";
import { Inspector, type InspectorProps } from "./inspector";
import { roleSettings, usesDashboardActions } from "../../lib/inspector";
import { useDetailHash } from "./use-detail-hash";
import { AgentSystem } from "./agent-system";
import {
  accessForRole, actionLabels, behaviorsForRole, behaviorsForTool, connectedActions,
  lessonForRole, profileCounts, selectedRole, skillsForRole, tabHash, toolKey,
  ToolInputs, RoleInstructions, toolsForRole,
} from "./agent-roles";
import styles from "./definition-detail.module.css";

type Member = { def: Definition; role?: AgentRole; team?: string };

function askHref(def: Definition, team?: string, role?: string, skill?: string) {
  return team ? teamLink(team, "chats", { agent: def.id, role, skill }) : chatHref(def, { role, skill });
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = setTimeout(() => setCopyState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [copyState]);
  return <IconAction label={copyState === "failed" ? "Retry copy" : label}>
    <button type="button" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setCopyState("copied");
      } catch {
        setCopyState("failed");
      }
    }}>
      {copyState === "copied" ? <Check size={16} aria-hidden /> : <Copy size={15} aria-hidden />}
      <span aria-live="polite" className={copyState === "failed" ? undefined : "sr-only"}>
        {copyState === "copied" ? "Copied" : copyState === "failed" ? "Retry copy" : ""}
      </span>
    </button>
  </IconAction>;
}

function JsonPanel({ label, value }: { label: string; value: unknown }) {
  const json = JSON.stringify(value, null, 2);
  return (
    <div className={styles.codePanel}>
      <div className={styles.codeHead}>
        <span>
          <Braces size={15} />
          {label}
        </span>
        <CopyButton text={json} label={"Copy " + label} />
      </div>
      <pre tabIndex={0} aria-label={label + " JSON"}>
        <code>{json}</code>
      </pre>
    </div>
  );
}

function Skills({ def, role, team, specialists, ...reader }: Member & InspectorProps & { specialists?: ReactNode }) {
  const bundles = skillsForRole(def, role?.id);
  const names = role ? role.skills : def.skills;
  const entries = [...new Set([...bundles.map(b => b.name), ...(names ?? [])])].map(name => {
    const bundle = bundles.find(b => b.name === name);
    return {
      id: name, name: humanize(name), group: "Published skills", keywords: bundle?.description,
      content: bundle ? <SkillFiles bundle={bundle} def={def} role={role} team={team} />
        : <p>No guide published for this skill.</p>,
    };
  });
  return <Inspector {...reader} title="Skills" entries={entries} note={specialists}
    empty={def.catalogNotice ? "Catalog unavailable." : specialists ?
      "This agent delegates these skills to its specialists." : "No published skills for this role."} />;
}

function Tools({ def, role, catalog, ...reader }: Member & InspectorProps & { catalog?: ToolCatalog }) {
  const registered = toolsForRole(def.capabilities ?? [], role?.id).filter(tool => !tool.service);
  const live = connectedActions(catalog, role?.id);
  const tools = [...registered, ...live];
  const label = actionLabels(tools, def.roles);
  const mcp = usesDashboardActions(def, role) && !def.catalogNotice;
  const entries = tools.sort((a,b) => alphabetical(label(a), label(b))).map(tool => {
    const key = toolKey(tool);
    const delegation = def.roles?.find(r => r.kind === "delegate" && key.endsWith("__" + r.id));
    const shared = def.roles?.filter(r => r.id !== role?.id && tool.roleIds?.includes(r.id));
    const related = behaviorsForTool(def, key, role?.id);
    return {
      id: key,
      name: label(tool),
      group: tool.deferred ? "Deferred tools" : tool.service ? tool.service + " · Connected actions" : delegation ? "Delegate to a specialist" : "Direct tools",
      keywords: [tool.deferred ? "deferred" : "direct", tool.name, tool.description, tool.condition, tool.name.split("__").at(-1) === "bash" && role?.toolProfile?.scripts?.join(" "), tool.service && "MCP"].join(" "),
      content: <div className={styles.toolDetail}>
        {!!shared?.length && <p>Also available to {shared.map(r => r.kind === "lead" ? "Coordinator" : r.name).join(", ")}</p>}
        {tool.deferred && <p>Discover with Search before calling this tool.</p>}
        <Markdown text={tool.description} />
        {tool.conditional && <p className={styles.callout}>{tool.condition ?? "Availability depends on the caller and session."}</p>}
        {tool.limitations && <p className={styles.callout}>{tool.limitations}</p>}
        {!!related.length && <div className={styles.agentLinks}>Related
          {related.map(item => <a key={item.id} href={tabHash("How it works", role) + "/" + encodeURIComponent(item.id)}>{item.name}</a>)}
        </div>}
        {tool.schema && <ToolInputs schema={tool.schema} />}
        {tool.outputSchema && <ToolInputs schema={tool.outputSchema} title="Output" />}
        <details className={styles.rawSchema}>
          <summary>Technical details</summary>
          <code>{tool.name}</code>
          {tool.source && <p>Source · <code>{tool.source}</code></p>}
          <pre>{tool.description}</pre>
          {tool.schema ? <JsonPanel label="Input schema" value={tool.schema} /> : <p>No input schema published for this tool.</p>}
          {tool.outputSchema && <JsonPanel label="Output schema" value={tool.outputSchema} />}
        </details>
      </div>,
    };
  });
  return <Inspector {...reader} title="Tools" entries={entries} pending={mcp && !catalog}
    note={mcp && <a className={styles.link} href={tabHash("Connections", role)}>
      {catalog ? connectionLabel(catalog, def, role) : "Checking dashboard access…"}
    </a>}
    empty={def.catalogNotice ? "Catalog unavailable." : "No published tools for this role."} />;
}

function humanize(name: string) {
  return name.replace(/[-_]/g, " ").replace(/^./, c => c.toUpperCase());
}

function SkillFiles({ bundle, def, role, team }: Member & {
  bundle: NonNullable<Definition["skillBundles"]>[number];
}) {
  const roles = Object.keys(bundle.guides);
  const [selected, select] = useState(roles[0]);
  const [file, open] = useState("SKILL.md");
  const guide = role?.id ?? selected;
  const text = file === "SKILL.md" ? bundle.guides[guide] : bundle.files[file];
  return <section className={styles.schemaView} aria-label={bundle.name}>
    <p>{bundle.description}</p>
    {canChat(def) && <Link className={styles.ask} prefetch={false} href={askHref(def, team, guide, bundle.name)}>
      Use {humanize(bundle.name)} via {def.name}
    </Link>}
    {!role && roles.length > 1 && <div className={styles.docSelect} role="group" aria-label="Skill instructions by role">
      {roles.map(id => <button key={id} type="button" aria-pressed={guide === id}
        onClick={() => select(id)}>{def.roles?.find(r => r.id === id)?.name ?? id}</button>)}
    </div>}
    {!!Object.keys(bundle.files).length && <div className={styles.docSelect} role="group" aria-label="Bundled files">
      {["SKILL.md", ...Object.keys(bundle.files)].map(path =>
        <button key={path} type="button" aria-pressed={path === file} onClick={() => open(path)}>{path}</button>)}
    </div>}
    <div className={styles.codePanel}>
      <div className={styles.codeHead}>
        <span>{file} · Read only</span>
        <CopyButton key={guide + file} text={text} label={"Copy " + file} />
      </div>
      <pre key={file} tabIndex={0} aria-label={file}><code>{text}</code></pre>
    </div>
  </section>;
}

function Capabilities({ def, role, runtime = false }: Member & { runtime?: boolean }) {
  if (!role?.toolProfile || def.catalogNotice) return null;
  const tools = toolsForRole(def.capabilities ?? [], role.id).filter(t => !t.service);
  const find = (name: string) => tools.find(t => t.name.split("__").at(-1) === name);
  const files = accessForRole(def, role.id).some(row => row.resourceId === "folder-team");
  const rows = [
    { tool: find("bash"), icon: Terminal, label: [...(role.toolProfile.scripts ?? []), "Bash"].join(" · ") },
    { tool: find("workflow"), icon: Workflow, label: "Workflow" },
    { tool: find("workspace_database"), icon: Database, label: files ? "Team SQLite" : "SQLite" },
  ];
  const read = find("read_file");
  if (runtime) rows.push({ tool: read, icon: FileText, label: "Large results" });
  if (!rows.some(row => row.tool)) return null;
  const hash = tabHash("tools", role.kind === "lead" ? undefined : role);
  return <section className={runtime ? styles.limits : styles.capabilities}>
    <h2>{runtime ? "Execution limits" : "Capabilities"}</h2>
    {rows.map(({ tool, icon: Icon, label }) => {
      if (!tool) return null;
      const key = toolKey(tool);
      const href = hash + "/" + encodeURIComponent(key);
      const name = <><Icon size={15} aria-hidden />{label}</>;
      return runtime ? <details key={key}>
        <summary>{name}<ChevronRight size={14} aria-hidden /></summary>
        <p>{tool === read
          ? "Tools can return a preview and save the full result in the session. Use Read file to open the saved path."
          : tool.description} <a className={styles.link} href={href}>View tool</a></p>
      </details> : <a key={key} href={href}>{name}</a>;
    })}
  </section>;
}

function Access({ def, role, team }: Member) {
  const rows = accessForRole(def, role?.id);
  const permissions = Map.groupBy(rows, item => item.actions);
  const resources = def.resources ?? [];
  const href = (resource: WorkspaceResource) =>
    teamLink(team ?? "", resource.folder ? "files" : "tables", { agent: def.id, view: resource.id });
  // A grant describes an agent, never the viewer. Match by ID only within
  // the current viewer's registrations. Never infer access from the title.
  const link = (id: string | undefined, label: string) => {
    const resource = id && resources.find(view => view.id === id);
    const url = resource && href(resource);
    return url ? <Link prefetch={false} href={url}>{label}</Link> : label;
  };
  const other = role?.kind !== "delegate" ?
    resources.filter(resource => !rows.some(row => row.resourceId === resource.id)) : [];
  const conditions = rows.filter(row => row.scope);
  const shared = rows.some(row => row.resourceId === "folder-team");
  const sessionOnly = def.workspace === false && !def.sharedWorkspace && role?.toolProfile?.scripts;
  return <>
    <h2 className={styles.path}>
      {shared || sessionOnly ? <>
        <Folder size={15} aria-hidden />{shared ? "Team workspace" : "Session files only"}
        {shared && role?.kind === "delegate" && <small>Inherited from {def.name}</small>}
      </> : role?.kind === "delegate" ? "Specialist access" : "Agent access"}
    </h2>
    {!rows.length && !sessionOnly && <p className={styles.hint}>No access information published for this role.</p>}
    <dl className={styles.grants}>
      {[...permissions].map(([actions, items]) => <div key={actions}>
        <dt>{actions}</dt>
        <dd>{items.map(({ resourceId, resource, status }, i) =>
          <span key={i}>{link(resourceId, resource)}{status && <small> · {status}</small>}</span>
        )}</dd>
      </div>)}
    </dl>
    {!!conditions.length && <details className={styles.conditions}>
      <summary><Info size={14} aria-hidden />Scope and conditions</summary>
      <dl className={styles.grants}>
        {conditions.map((row, i) => <div key={i}><dt>{row.resource}</dt><dd>{row.scope}</dd></div>)}
      </dl>
    </details>}
    {!!other.length && <div className={styles.agentLinks}>
      <small>Your workspace</small>
      {other.map(view => <span key={view.id}>{view.folder ? <Folder size={14} aria-hidden /> : <Table2 size={14} aria-hidden />}
        {link(view.id, view.label ?? view.name)}</span>)}
    </div>}
  </>;
}

function EntryPoints({ def }: { def: Definition }) {
  if (!def.entryPoints?.length) return null;
  return (
    <section className={styles.entryPoints} aria-label="Entry points">
      <h3>How to start</h3>
      {def.entryPoints.map(({ channel, description, internalTool }) => (
        <div className={styles.channel} key={channel}>
          <strong>{channel}</strong>
          <div>
            <Markdown text={description} />
            {internalTool && (
              <div className={styles.internal}>
                <span>Internal tool</span> <code>{internalTool.name}</code>
                <p>{internalTool.description}</p>
                {internalTool.schema && (
                  <details>
                    <summary>View input schema</summary>
                    <JsonPanel label={internalTool.name + " input"} value={internalTool.schema} />
                  </details>
                )}
              </div>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

function Schemas({ def }: { def: Definition }) {
  const documents = {
    "Input schema": def.inputSchema,
    "Output schema": def.outputSchema,
    "Example input": def.example,
  };
  const [doc, setDoc] = useState<keyof typeof documents>("Input schema");
  return (
    <div className={styles.schemaView}>
      <div className={styles.docSelect} role="group" aria-label="Schema and example">
        {(Object.keys(documents) as (keyof typeof documents)[]).map((key) => (
          <button key={key} type="button" aria-pressed={doc === key} onClick={() => setDoc(key)}>
            {key}
          </button>
        ))}
      </div>
      <JsonPanel key={doc} label={doc} value={documents[doc]} />
    </div>
  );
}

function Lessons({ agent, folder, file, href }: NonNullable<ReturnType<typeof lessonForRole>>) {
  const lesson = useWorkspaceDocument(agent, folder, file);
  if (lesson.isPending) return <p className={styles.hint} role="status">Loading lessons…</p>;
  if (lesson.isError) return <p className={styles.hint} role="alert">
    Lessons unavailable. <button type="button" className={styles.link} onClick={() => void lesson.refetch()}>Retry</button>
  </p>;
  const { body } = lesson.data;
  const hasLessons = body.trim().length > 0;
  return <section className={styles.lessons}>
    <header>
      {hasLessons ? <h3>Lessons</h3> : <span className={styles.hint}>No lessons yet.</span>}
      <Link className={styles.link} href={href} prefetch={false}>
        Open in workspace <ArrowUpRight size={14} aria-hidden />
      </Link>
    </header>
    {hasLessons && <Markdown text={body} />}
  </section>;
}

function Instructions({ def, role }: { def: Definition; role?: AgentRole }) {
  const access = accessForRole(def, role?.id);
  const shared = access.some(row => row.resourceId === "folder-team");
  const lessons = access.some(row => row.resourceId?.startsWith("folder-lessons_"));
  const sources = role?.toolProfile && <details className={styles.sources}>
    <summary><ScrollText size={15} aria-hidden />Instruction sources and tool guidance<ChevronRight size={14} aria-hidden /></summary>
    {shared && <p>AGENTS.md{lessons ? " and role lessons load" : " loads"} automatically. The agent reads CONTEXT.md as needed.</p>}
    <p>This preview uses the configured tools. Guidance adapts to the tools available on each call.</p>
    <p>{role.toolProfile.guidance}</p>
  </details>;
  if (role?.kind === "delegate") return <>{sources}<RoleInstructions role={role} /></>;
  const guidance = [...new Set([def.instructions, def.publicInstructions])].filter(
    text => text && text !== role?.systemInstructions && text !== role?.publicInstructions,
  );
  return <>
    {sources}
    {role?.description && role.description !== def.description && <p>{role.description}</p>}
    {role && <RoleInstructions role={role} />}
    {!role && !guidance.length && <p>No instructions published.</p>}
    {guidance.map((text, index) => text && <Markdown key={index} text={text} />)}
    {def.channelOnly && !!def.channelOnly.examples.length && <section>
      <h3>Try a message</h3>
      <div className={styles.examples}>
        {def.channelOnly.examples.map((text, i) => <div key={text}>
          <span>{text}</span><CopyButton text={text} label={"Copy message " + (i + 1)} />
        </div>)}
      </div>
    </section>}
  </>;
}

const sections = [
  ["overview", "Overview", LayoutList], ["instructions", "Instructions", ScrollText], ["tools", "Tools", Wrench],
  ["skills", "Skills", BookOpen], ["how-it-works", "Runtime", Settings2],
] as const;

function amount(count: number, label: string) {
  return count + " " + label + (count === 1 ? "" : "s");
}

function Settings({ def, role }: Member) {
  const values = roleSettings(def, role);
  return <dl className={styles.settings}>
    <div><dt>Model</dt><dd>{values.model}{values.modelSource && <small>{values.modelSource}</small>}</dd></div>
    <div><dt>Thinking</dt><dd>{values.reasoning}{values.reasoningSource && <small>{values.reasoningSource}</small>}</dd></div>
    {!!values.contextWindow && <div><dt>Context window</dt><dd>{values.contextWindow.toLocaleString("en-US")} tokens</dd></div>}
  </dl>;
}

function Profile({ def, role, team, defs, action, panel, target, discovery, memory }: Member & {
  memory: InspectorProps["memory"];
  defs: Definition[]; action?: ReactNode; panel: string; target?: string; discovery: ReturnType<typeof useConnections>;
}) {
  const id = useId();
  const content = useRef<HTMLElement>(null);
  const delegated = role?.kind === "delegate";
  const selectedActor = role && role.kind !== "lead";
  const name = selectedActor ? role.name : def.name;
  const otherRoles = def.roles?.filter(actor => actor.kind !== "delegate" && actor.kind !== "lead");
  const { catalog } = discovery;
  const { counts, specialists, delegatedSkills } = profileCounts(def, role);
  const scripts = role && role.kind !== "lead" ? behaviorsForRole(def, role.id)
    : (def.behaviors ?? []).filter(item => !role || !item.roleIds || item.roleIds.includes(role.id));
  const linkedAgents = defs.filter(item => def.agentIds?.includes(item.id));
  const roleHref = (actor?: AgentRole) => teamLink(team ?? "", "members", {
    agent: def.id, role: actor?.kind === "lead" ? undefined : actor?.id,
  });
  const teamFiles = def.resources?.some(r => r.folder === "team");
  const lesson = teamFiles && lessonForRole(def, role?.id, team);
  const [documents, showDocuments] = useState(panel === "documents");
  const reader = sections.some(([key]) => key === panel) ? panel : "overview";
  const inspector = {
    scope: JSON.stringify([team, def.id, role?.id, reader]), memory, target,
    hash: tabHash(reader, selectedActor ? role : undefined),
  };
  useEffect(() => {
    if (panel === "documents") showDocuments(true);
    if (!["connections", "documents", "access", "permissions"].includes(panel)) return;
    const dest = content.current?.querySelector<HTMLElement>("[data-target]") ??
      content.current?.querySelector<HTMLElement>("[data-active]");
    dest?.focus({ preventScroll: true });
    dest?.scrollIntoView({ block: "nearest" });
  }, [panel, target]);

  return <article className={styles.detail} aria-labelledby={id} ref={content}>
    <header>
      <div className={styles.context}>
        <span>{team || def.groups?.join(" · ") || (def.kind === "workflow" ? "Workflow" : "Independent agent")}</span>
        {selectedActor && <>
          <ChevronRight size={13} aria-hidden />
          <Link href={roleHref()} prefetch={false}>{def.name}</Link>
        </>}
        {delegated && <span>Delegated only</span>}
        <Pin href={roleHref(role)} kind="agent" label={delegated ? name + " · " + def.name : name} />
      </div>
      <div className={styles.name}>
        <h1 id={id}>{name}</h1>
        {delegated ? canChat(def) && <Link className={styles.ask} prefetch={false} href={askHref(def, team, role.id)}>
          <MessageSquarePlus size={16} aria-hidden /> Ask via {def.name}
        </Link> : action}
      </div>
      <nav className={styles.profileNav} aria-label="Agent definition">
        {sections.map(([key,label,Icon]) => {
          const count = key === "tools" ? counts?.tools : key === "skills" ? counts?.skills : undefined;
          const via = key === "skills" && !count && delegatedSkills;
          // Keep the tab in router history so Back from a workspace file restores this profile.
          return <Link key={key} prefetch={false} scroll={false} href={tabHash(key, selectedActor ? role : undefined)}
            aria-current={reader === key ? "location" : undefined}>
            <Icon size={14} aria-hidden />{label}
            {via ? <small>via specialists</small> : count !== undefined && <small>{count}</small>}
          </Link>;
        })}
      </nav>
    </header>
    {reader === "overview" && <div key={panel === "overview" ? "start" : "anchor"} className={styles.page}>
      <p className={styles.purpose}>{selectedActor ? role.description : def.description}</p>
      {def.catalogNotice && <p role="status">{def.catalogNotice}</p>}
      <Settings def={def} role={role} />
      <Capabilities def={def} role={role} />
      {!selectedActor && !!linkedAgents.length && <div className={styles.agentLinks}>Works with
        {linkedAgents.map(agent => <Link key={agent.id} prefetch={false}
          href={team && agent.groups?.includes(team) ? teamLink(team, "members", { agent: agent.id }) : definitionHref(agent.id)}>{agent.name}</Link>)}
      </div>}
      {!!specialists.length && <section className={styles.specialists}>
        <h2>Specialists <small>{specialists.length}</small></h2>
        {specialists.map(({ actor, counts: own }, i) => <Link key={actor.id} prefetch={false} href={roleHref(actor)}
          aria-label={actor.name} aria-describedby={own ? id + "counts" + i : undefined}>
          <CornerDownRight size={15} aria-hidden />
          <span>{actor.name}</span>
          {own && <small id={id + "counts" + i}>{amount(own.tools, "tool")}{own.skills ? " · " + amount(own.skills, "skill") : ""}</small>}
          <ChevronRight size={14} aria-hidden />
        </Link>)}
      </section>}
      {!selectedActor && !!otherRoles?.length && <div className={styles.agentLinks}>Roles
        {otherRoles.map(actor => <Link key={actor.id} prefetch={false} href={roleHref(actor)}>{actor.name}</Link>)}
      </div>}
      <Connections def={def} role={role} discovery={discovery} active={panel === "connections"}
        target={panel === "connections" ? target : undefined} />
      <section className={styles.access} tabIndex={-1} data-active={panel === "access" || panel === "permissions" || undefined}>
        <Access def={def} team={team} role={role} />
        {!teamFiles && !delegated && (def.sharedWorkspace || def.workspace) && <div className={styles.conditions}>
          <button type="button" aria-expanded={documents} aria-controls={id + "documents"}
            data-active={panel === "documents" || undefined} onClick={() => showDocuments(!documents)}>
            <Folder size={14} aria-hidden /> Agent documents
          </button>
          <div id={id + "documents"} hidden={!documents} data-workspace="" className={styles.documents}>
            {documents && <Documents agent={def.id} />}
          </div>
        </div>}
      </section>
    </div>}
    {reader === "instructions" && <section className={styles.page}>
      <div className={styles.reading}>
        <Instructions def={def} role={role} />
        {lesson && <Lessons {...lesson} />}
      </div>
    </section>}
    {reader === "tools" && <Tools def={def} role={role} catalog={catalog} {...inspector} />}
    {reader === "skills" && <Skills def={def} role={role} team={team} {...inspector}
      specialists={delegatedSkills && <div className={styles.agentLinks}>Specialist skills
        {specialists.filter(s => s.counts?.skills).map(({ actor }) => <Link key={actor.id}
          href={roleHref(actor) + "/skills"} prefetch={false}>{actor.name}</Link>)}
      </div>} />}
    {reader === "how-it-works" && <AgentSystem def={def} team={team} role={role} roleHref={roleHref}
      behaviors={scripts} {...inspector}
      metadata={<div className={styles.reading}>
        <div className={styles.meta}>
          {role?.activation && <span>{role.activation}</span>}
          <span>Version {def.version}</span>
          <span>ID <code>{role?.id ?? def.id}</code></span>
          {!delegated && def.delegation !== undefined && <span>{def.delegation ? "Can delegate" : "Direct execution"}</span>}
        </div>
        <Settings def={def} role={role} />
        <Capabilities def={def} role={role} runtime />
      </div>}
      channels={!!def.entryPoints?.length && <EntryPoints def={def} />} schemas={<Schemas def={def} />} />}
  </article>;
}

export function Definitions({ defs, selected, action, team }: {
  defs: Definition[]; selected?: string; action?: ReactNode; team?: string;
}) {
  const [memory] = useState<InspectorProps["memory"]>(() => new Map());
  const def = defs.find(item => item.id === selected);
  if (!def) return <p className={styles.empty}>Agent or workflow unavailable.</p>;
  return <SelectedAgent key={JSON.stringify([team, def.id])} memory={memory} def={def} team={team} defs={defs} action={action} />;
}

// A specialist shares its parent's dashboard discovery. Only the attributed
// actions are shown. Moving around a definition never repeats discovery.
function SelectedAgent({ def, team, defs, action, memory }: Member & {
  defs: Definition[]; action?: ReactNode; memory: InspectorProps["memory"];
}) {
  const hash = useDetailHash();
  const discovery = useConnections(def);
  const fromHash = selectedRole(def, hash);
  const lead = def.roles?.find(item => item.kind === "lead");
  if (hash.startsWith("#role/") && !fromHash) return <p role="status" className={styles.empty}>Role unavailable.</p>;
  const [field, item] = hash.slice(1).split("/").slice(fromHash ? 2 : 0);
  const panel = field === "schemas" || field === "entry-points" ? "how-it-works" : field || "";
  const target = field === "schemas" || field === "entry-points" ? field : item;
  const role = fromHash ?? lead;
  return <Profile key={role?.id} memory={memory} def={def} defs={defs} discovery={discovery}
    role={role} team={team} panel={panel} target={target} action={action} />;
}
