"use client";

import type { AgentRole, Definition, ToolCatalog, WorkspaceResource } from "@melon/agent-contract";
import {
  Braces, BookOpen, Check, ChevronRight, Copy, CornerDownRight, Folder, Info, MessageSquarePlus,
  Plug, Search, Settings2, Table2, Unplug, LayoutList, ScrollText, Wrench,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { definitionHref } from "../../lib/utils";
import { teamLink } from "../../lib/teams";
import { canChat, chatHref } from "../../lib/directory";
import { Connections, connectionLabel, useConnections } from "./connections";
import { IconAction } from "../ui/icon-action";
import { Pin } from "../navigation/team-controls";
import { Documents } from "../workspace/documents";
import { Markdown } from "../markdown";
import { AgentSystem } from "./agent-system";
import {
  accessForRole, actionLabels, behaviorsForRole, behaviorsForTool, connectedActions,
  profileCounts, roleModel, selectedRole, skillsForRole, tabHash, toolKey,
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

function Filter({ label, onChange }: { label: string; onChange: (q: string) => void }) {
  return <label className={styles.search}>
    <Search size={14} aria-hidden />
    <input type="search" aria-label={label} placeholder={label + "…"}
      onChange={event => onChange(humanize(event.target.value.trim()).toLowerCase())} />
  </label>;
}

function Item({ title, current, children }: { title: string; current: boolean; children: ReactNode }) {
  // Avoid mounting every guide and rendering every schema to inspect one item.
  const [expanded, setExpanded] = useState(current);
  return <details className={styles.item} open={expanded} data-target={current || undefined}
    onToggle={event => {
      const row = event.currentTarget;
      if (row.open && !expanded) row.querySelector("summary")?.scrollIntoView({ block: "start" });
      setExpanded(row.open);
    }}>
    <summary>{title}</summary>
    {expanded && children}
  </details>;
}

function Skills({ def, role, target, team }: Member & { target?: string }) {
  const bundles = skillsForRole(def, role?.id);
  const names = role ? role.skills : def.skills;
  const other = [...new Set(names)].filter(name => !bundles.some(b => b.name === name));
  const [query, search] = useState("");
  const matches = (text: string) => humanize(text).toLowerCase().includes(query);
  const filtered = bundles.filter(b => matches(b.name + " " + b.description));
  const rest = other.filter(matches);
  return <div className={styles.reading}>
    {bundles.length + other.length > 5 && <Filter label="Filter skills" onChange={search} />}
    {target && !query && ![...bundles.map(b => b.name), ...other].some(n => encodeURIComponent(n) === target)
      && <p role="status">This skill is unavailable for this role.</p>}
    {filtered.map(bundle => {
      const current = encodeURIComponent(bundle.name) === target;
      return <Item key={bundle.name} title={humanize(bundle.name)} current={current}>
        <SkillFiles bundle={bundle} def={def} role={role} team={team} />
      </Item>;
    })}
    {rest.map(name => <span key={name} data-target={encodeURIComponent(name) === target || undefined}>{humanize(name)}</span>)}
    {!filtered.length && !rest.length && <p role="status">
      {query ? "No matching skills." : def.catalogNotice ? "Catalog unavailable." : "No published skills for this role."}
    </p>}
  </div>;
}

function Tools({ def, role, target, catalog }: Member & { target?: string; catalog?: ToolCatalog }) {
  const registered = toolsForRole(def.capabilities ?? [], role?.id).filter(tool => !tool.service);
  const live = connectedActions(catalog, role?.id);
  const tools = [...registered, ...live];
  const label = actionLabels(tools, def.roles);
  const [query, search] = useState("");
  const matches = (tool: typeof tools[number]) => humanize([
    tool.name, label(tool), tool.description, tool.condition, tool.service, tool.service && "MCP",
  ].join(" ")).toLowerCase().includes(query);
  const groups = Map.groupBy(tools.filter(matches), tool => tool.service);
  return <div className={styles.reading}>
    {tools.length > 5 && <Filter label="Filter tools" onChange={search} />}
    {def.hasProviderTools && <a className={styles.link} href={tabHash("Connections", role)}>
      Dashboard · {catalog ? connectionLabel(catalog) : "Checking connections…"}
    </a>}
    {target && !query && !tools.some(t => encodeURIComponent(toolKey(t)) === target) &&
      (!def.hasProviderTools || catalog) && <p role="status">This tool is unavailable for this role.</p>}
    {[...groups].map(([service, items]) => <section key={service ?? ""}>
      <h3>{service ? service + " · Dashboard actions" : "Registered tools"}</h3>
      {items.map(tool => {
        const key = toolKey(tool);
        const current = target === encodeURIComponent(key);
        const related = behaviorsForTool(def, key, role?.id);
        return <Item key={key} title={label(tool)} current={current}>
          <div className={styles.toolDetail}>
            <p>{tool.description}</p>
            {tool.conditional && <small>{tool.condition ?? "Availability depends on the caller and session."}</small>}
            {!!related.length && <div className={styles.agentLinks}>Related
              {related.map(item => <a key={item.id} href={tabHash("How it works", role) + "/" + encodeURIComponent(item.id)}>{item.name}</a>)}
            </div>}
            <details className={styles.rawSchema}>
              <summary>Technical details</summary>
              <code>{tool.name}</code>
              {tool.schema ? <>
                <ToolInputs schema={tool.schema} />
                <JsonPanel label="Input schema" value={tool.schema} />
              </> : <p>No input schema published for this tool.</p>}
            </details>
          </div>
        </Item>;
      })}
    </section>)}
    {!groups.size && <p role="status">{query ? "No matching tools." : def.catalogNotice ? "Catalog unavailable." : "No published tools for this role."}</p>}
  </div>;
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
  return <>
    <h2>{role?.kind === "delegate" ? "Specialist access" : "Agent access"}</h2>
    {!rows.length && <p className={styles.hint}>No access information published for this role.</p>}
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

function Instructions({ def, role }: { def: Definition; role?: AgentRole }) {
  if (role?.kind === "delegate") return <RoleInstructions role={role} />;
  const guidance = [...new Set([def.instructions, def.publicInstructions])].filter(
    text => text && text !== role?.systemInstructions && text !== role?.publicInstructions,
  );
  return <>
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

function Profile({ def, role, team, defs, action, panel, target, discovery }: Member & {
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
  const model = roleModel(def, role);
  const linkedAgents = defs.filter(item => def.agentIds?.includes(item.id));
  const roleHref = (actor?: AgentRole) => teamLink(team ?? "", "members", {
    agent: def.id, role: actor?.kind === "lead" ? undefined : actor?.id,
  });
  const selected = (section: string) => panel === section ? target : undefined;
  const warning = catalog?.connections?.some(item => item.status !== "connected") || !!catalog?.notices.length;
  const service = catalog?.connections?.length === 1 ? catalog.connections[0] : undefined;
  const [connections, showConnections] = useState(panel === "connections");
  const [documents, showDocuments] = useState(panel === "documents");
  const reader = sections.some(([key]) => key === panel) ? panel : "overview";
  useEffect(() => {
    const area = content.current;
    const item = area?.querySelector<HTMLElement>("[data-target]");
    if (catalog && area?.contains(document.activeElement) && !document.activeElement?.hasAttribute("data-active")) return;
    const control = item?.matches("details,article") ? item.querySelector<HTMLElement>("summary") :
      item ?? area?.querySelector<HTMLElement>("[data-active]");
    if (control) {
      control.focus({ preventScroll: true });
      control.scrollIntoView({ block: item ? "start" : "nearest" });
    }
  }, [panel, target, catalog]);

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
      <p className={styles.purpose}>{selectedActor ? role.description : def.description}</p>
      {def.catalogNotice && <p role="status">{def.catalogNotice}</p>}
      <nav className={styles.profileNav} aria-label="Agent definition">
        {sections.map(([key,label,Icon]) => {
          const count = key === "tools" ? counts?.tools : key === "skills" ? counts?.skills : undefined;
          const via = key === "skills" && !count && delegatedSkills;
          return <a key={key} href={tabHash(key, selectedActor ? role : undefined)}
            aria-current={reader === key ? "location" : undefined} data-active={panel === key || undefined}>
            <Icon size={14} aria-hidden />{label}
            {via ? <small>via specialists</small> : count !== undefined && <small>{count}</small>}
          </a>;
        })}
      </nav>
    </header>
    {reader === "overview" && <>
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
    <section className={styles.access}>
      <Access def={def} team={team} role={role} />
      {!delegated && (def.sharedWorkspace || def.workspace) && <div className={styles.conditions}>
        <button type="button" aria-expanded={documents} aria-controls={id + "documents"}
          data-active={panel === "documents" || undefined} onClick={() => showDocuments(!documents)}>
          <Folder size={14} aria-hidden /> Agent documents
        </button>
        <div id={id + "documents"} hidden={!documents} data-workspace="" className={styles.documents}>
          {documents && <Documents agent={def.id} />}
        </div>
      </div>}
      {def.hasProviderTools && <div className={styles.service} data-warning={warning || undefined}>
        <button type="button" className={styles.summary} aria-expanded={connections} aria-controls={id + "connections"}
          data-active={panel === "connections" || undefined} onClick={() => showConnections(!connections)}>
          {warning ? <Unplug size={16} aria-hidden /> : <Plug size={16} aria-hidden />}
          <span>{!catalog ? "Checking dashboard connections…" : service?.status === "not-configured"
            ? service.name + " needs a dashboard connection"
            : "Dashboard · " + connectionLabel(catalog)}
            {delegated && <small> · {def.name}</small>}
          </span>
          <ChevronRight className={styles.chevron} size={16} aria-hidden />
        </button>
        <div id={id + "connections"} hidden={!connections} className={styles.body}>
          {connections && <Connections discovery={discovery} roleId={role?.id}
            toolsLink={tabHash("Tools", role)} target={selected("connections")} />}
        </div>
      </div>}
    </section>
    </>}
    {reader !== "overview" && <section className={styles.definition}>
        {reader === "instructions" && <div className={styles.reading}><Instructions def={def} role={role} /></div>}
        {reader === "tools" && <Tools def={def} role={role} target={selected("tools")} catalog={catalog} />}
        {reader === "skills" && <div className={styles.reading}>
          {delegatedSkills && <div className={styles.agentLinks}>Specialist skills
            {specialists.filter(s => s.counts?.skills).map(({ actor }) => <Link key={actor.id}
              href={roleHref(actor) + "/skills"} prefetch={false}>{actor.name}</Link>)}
          </div>}
          {!!counts?.skills || !delegatedSkills || selected("skills") ?
            <Skills def={def} role={role} team={team} target={selected("skills")} /> :
            <p>This agent can delegate these skills to its specialists.</p>}
        </div>}
        {reader === "how-it-works" && <div className={styles.reading}>
          <div className={styles.meta}>
            {role?.activation && <span>{role.activation}</span>}
            {model && <span>Model · {model}</span>}
            <span>Version {def.version}</span>
            <span>ID <code>{role?.id ?? def.id}</code></span>
            {!delegated && def.delegation !== undefined && <span>{def.delegation ? "Can delegate" : "Direct execution"}</span>}
          </div>
          {!delegated && !!linkedAgents.length && <div className={styles.agentLinks}>Works with
            {linkedAgents.map(agent => <Link key={agent.id} prefetch={false}
              href={team && agent.groups?.includes(team) ? teamLink(team, "members", { agent: agent.id }) : definitionHref(agent.id)}>{agent.name}</Link>)}
          </div>}
          <AgentSystem def={def} team={team} role={role} roleHref={roleHref} behaviors={scripts} target={selected("how-it-works")} />
          {!delegated && <>
            {!!def.steps?.length && <section>
              <h3>{def.kind === "workflow" ? "Workflow steps" : "Execution steps"}</h3>
              <ol>{def.steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
            </section>}
            <EntryPoints def={def} />
            <details className={styles.prompt} open={target === "schemas"}>
              <summary>Technical details</summary>
              <Schemas def={def} />
            </details>
          </>}
        </div>}
    </section>}
  </article>;
}

function useDetailHash(selected?: string) {
  const [hash, setHash] = useState("");
  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    sync();
    // Same-profile Next links use pushState, which emits no hashchange.
    const navigation = (window as Window & { navigation?: EventTarget }).navigation;
    const changed = () => queueMicrotask(sync);
    navigation?.addEventListener("currententrychange", changed);
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      navigation?.removeEventListener("currententrychange", changed);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [selected]);
  return hash;
}

export function Definitions({ defs, selected, action, team }: {
  defs: Definition[]; selected?: string; action?: ReactNode; team?: string;
}) {
  const def = defs.find(item => item.id === selected);
  if (!def) return <p className={styles.empty}>Agent or workflow unavailable.</p>;
  return <SelectedAgent key={def.id} def={def} team={team} defs={defs} action={action} />;
}

// A specialist shares its parent's dashboard discovery. Only the attributed
// actions are shown. Moving around a definition never repeats discovery.
function SelectedAgent({ def, team, defs, action }: Member & { defs: Definition[]; action?: ReactNode }) {
  const hash = useDetailHash(def.id);
  const discovery = useConnections(def);
  const fromHash = selectedRole(def, hash);
  const lead = def.roles?.find(item => item.kind === "lead");
  if (hash.startsWith("#role/") && !fromHash) return <p role="status" className={styles.empty}>Role unavailable.</p>;
  const [field, item] = hash.slice(1).split("/").slice(fromHash ? 2 : 0);
  const panel = field === "schemas" || field === "entry-points" ? "how-it-works" : field || "";
  const target = field === "schemas" ? "schemas" : item;
  const role = fromHash ?? lead;
  return <Profile key={JSON.stringify([team, role?.id, panel, target])} def={def} defs={defs} discovery={discovery}
    role={role} team={team} panel={panel} target={target} action={action} />;
}
