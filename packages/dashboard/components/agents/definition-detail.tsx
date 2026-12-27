"use client";

import type { AgentRole, Definition, ToolCatalog, WorkspaceResource } from "@melon/agent-contract";
import {
  Braces, BookOpen, Check, ChevronRight, Copy, Folder, Info, MessageSquarePlus,
  Plug, ScrollText, Search, Settings2, Table2, Wrench, type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { definitionHref } from "../../lib/utils";
import { teamLink } from "../../lib/teams";
import { canChat, chatHref } from "../../lib/directory";
import { collectionLink } from "../../lib/collections";
import { Connections, connectionLabel, useConnections } from "./connections";
import { Pin } from "../navigation/team-controls";
import { Documents } from "../workspace/documents";
import { Markdown } from "../markdown";
import { AgentSystem } from "./agent-system";
import {
  accessForRole, actionLabels, behaviorsForRole, behaviorsForTool, connectedActions,
  registeredCounts, roleModel, selectedRole, skillsForRole, tabHash, toolKey,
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
  return (
    <button
      type="button" aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopyState("copied");
        } catch {
          setCopyState("failed");
        }
      }}
    >
      {copyState === "copied" ? <Check size={13} /> : <Copy size={13} />}
      <span aria-live="polite">
        {copyState === "copied" ? "Copied" : copyState === "failed" ? "Retry copy" : "Copy"}
      </span>
    </button>
  );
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

function Access({ def, defs, role, team }: Member & { defs: Definition[] }) {
  const rows = accessForRole(def, role?.id);
  const permissions = Map.groupBy(rows, item => item.actions);
  const resources = def.resources ?? [];
  const href = (resource: WorkspaceResource) => team ?
    teamLink(team, resource.folder ? "files" : "tables", { agent: def.id, view: resource.id }) :
    collectionLink(defs, def.id, resource.id);
  // A grant describes an agent, never the viewer. Match by ID only within
  // the current viewer's registrations. Never infer access from the title.
  const link = (id: string | undefined, label: string) => {
    const resource = id && resources.find(view => view.id === id);
    const url = resource && href(resource);
    return url ? <Link prefetch={false} href={url}>{label}</Link> : label;
  };
  const other = !team && role?.kind !== "delegate" ?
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

const expandable = ["instructions", "tools", "skills", "how-it-works"];
function openRows(team: string | undefined, panel: string) {
  let saved: string[] = [];
  if (team && typeof window !== "undefined") {
    try {
      saved = sessionStorage.getItem("profile-sections:" + team)?.split(",").filter(key => expandable.includes(key)) ?? [];
    } catch { /* Browser storage is optional. */ }
  }
  return new Set([...saved, panel]);
}

function Profile({ def, role, team, defs, action, panel, target }: Member & {
  defs: Definition[]; action?: ReactNode; panel: string; target?: string;
}) {
  const id = useId();
  const content = useRef<HTMLElement>(null);
  const delegated = role?.kind === "delegate";
  const name = delegated ? role.name : def.name;
  const [opened, setOpened] = useState(() => openRows(team, panel));
  const discovery = useConnections(def, opened.has("connections") || opened.has("tools"));
  const catalog = discovery.catalog;
  const counts = registeredCounts(def, role?.id);
  const scripts = role && role.kind !== "lead" ? behaviorsForRole(def, role.id)
    : (def.behaviors ?? []).filter(item => !role || !item.roleIds || item.roleIds.includes(role.id));
  const model = roleModel(def, role);
  const linkedAgents = defs.filter(item => def.agentIds?.includes(item.id));
  const roleHref = (actor: AgentRole) => team
    ? teamLink(team, "members", { agent: def.id, role: actor.id })
    : definitionHref(def.id) + tabHash("Overview", actor);
  const guides = skillsForRole(def, role?.id);
  const tools = toolsForRole(def.capabilities ?? [], role?.id).filter(tool => !tool.service);
  const prompt = (role ? role.systemInstructions || role.publicInstructions : def.instructions || def.publicInstructions)
    ?.replace(/^[\s#*-]+/, "").split("\n")[0];
  const actions = (role && role.kind !== "lead") ? tools : tools.filter(item => item.label);
  const categories: string[] = [...new Set(scripts.map(item => item.kind))];
  if (!delegated && (def.schedules?.length || def.scheduling || def.workspaceSchedules)) categories.push("schedule");
  if (model) categories.push("model");
  const unavailable = counts ? undefined : "Catalog unavailable";
  const selected = (section: string) => panel === section ? target : undefined;
  function toggle(key: string) {
    const next = new Set(opened);
    if (!next.delete(key)) next.add(key);
    setOpened(next);
    if (team) {
      try {
        sessionStorage.setItem("profile-sections:" + team, expandable.filter(row => next.has(row)).join(","));
      } catch { /* Keep the current selection even with browser storage disabled. */ }
    }
  }
  function section(key: string, icon: LucideIcon, label: string, preview: string | undefined,
    children: ReactNode, count?: number) {
    const Icon = icon;
    const show = opened.has(key);
    const connection = key === "connections";
    const warning = connection && catalog?.connections?.some(item => item.status !== "connected");
    return <div className={styles.section} data-service={connection || undefined} data-warning={warning || undefined}>
      <button type="button" className={styles.summary} aria-expanded={show} aria-controls={id + key}
        data-active={key === panel || undefined} onClick={() => toggle(key)}>
        <Icon size={16} aria-hidden />
        <span className={styles.label}>{label}{count !== undefined && <span className={styles.number}>{count}</span>}</span>
        <span className={styles.preview}>{preview}</span>
        <ChevronRight className={styles.chevron} size={16} aria-hidden />
      </button>
      <div id={id + key} hidden={!show} className={styles.body}>{show && children}</div>
    </div>;
  }
  useEffect(() => {
    const area = content.current;
    const item = area?.querySelector<HTMLElement>("[data-target]");
    if (catalog && (!item || area?.contains(document.activeElement) && !document.activeElement?.hasAttribute("data-active"))) return;
    const control = item?.matches("details,article") ? item.querySelector<HTMLElement>("summary") :
      item ?? area?.querySelector<HTMLElement>("[data-active]");
    if (control) {
      control.focus({ preventScroll: true });
      control.scrollIntoView({ block: item ? "start" : "nearest" });
    }
  }, [panel, target, catalog]);

  return <article className={styles.detail} aria-labelledby={id} ref={content}>
    <header>
      <div className={styles.name}>
        <span className={styles.avatar} aria-hidden>{name.split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase()}</span>
        <div className={styles.identity}>
          <h1 id={id}>{name}</h1>
          <div className={styles.hint}>
            {delegated ? "Specialist · " + def.name : role?.name && role.name !== def.name ? role.name : def.kind === "workflow" ? "Workflow" : team ? "Team member" : "Agent"}
          </div>
        </div>
        {!team && <Pin href={definitionHref(def.id)} kind="agent" label={def.name} />}
        {delegated ? canChat(def) && <Link className={styles.ask} prefetch={false} href={askHref(def, team, role.id)}>
          <MessageSquarePlus size={16} aria-hidden /> Ask via {def.name}
        </Link> : action}
      </div>
      <p className={styles.purpose}>{delegated ? role.description : def.description}</p>
      {def.catalogNotice && <p role="status">{def.catalogNotice}</p>}
      {!team && <div className={styles.agentLinks}>
        {def.groups?.map(group => <Link key={group} prefetch={false} href={teamLink(group, "members", { agent: def.id, role: role?.id })}>{group}</Link>)}
        {(def.roles?.length ?? 0) > 1 && def.roles?.map(actor =>
          <Link key={actor.id} prefetch={false} href={roleHref(actor)} aria-current={actor.id === role?.id ? "true" : undefined}>{actor.name}</Link>)}
      </div>}
    </header>
    <div className={styles.access}>
      <Access def={def} defs={defs} team={team} role={role} />
      {!delegated && (def.sharedWorkspace || def.workspace) && <div className={styles.conditions}>
        <button type="button" aria-expanded={opened.has("documents")} aria-controls={id + "documents"}
          data-active={panel === "documents" || undefined} onClick={() => toggle("documents")}>
          <Folder size={14} aria-hidden /> Agent documents
        </button>
        <div id={id + "documents"} hidden={!opened.has("documents")} data-workspace="" className={styles.documents}>
          {opened.has("documents") && <Documents agent={def.id} />}
        </div>
      </div>}
      {def.hasProviderTools && section("connections", Plug, catalog ? connectionLabel(catalog) : "Connections",
        def.name + " · Dashboard", <Connections discovery={discovery} roleId={role?.id}
          toolsLink={tabHash("Tools", role)} target={selected("connections")} />)}
    </div>
    {section("instructions", ScrollText, "Instructions", prompt,
      <div className={styles.reading}><Instructions def={def} role={role} /></div>)}
    {section("tools", Wrench, "Tools", unavailable ?? actions.slice(0, 3).map(actionLabels(tools, def.roles)).join(", "),
      <Tools def={def} role={role} target={selected("tools")} catalog={catalog} />, counts?.tools)}
    {section("skills", BookOpen, "Skills", unavailable ?? guides.slice(0, 3).map(g => humanize(g.name)).join(", "),
      <Skills def={def} role={role} team={team} target={selected("skills")} />, counts?.skills)}
    {section("how-it-works", Settings2, "How it works", categories.map(humanize).join(", "), <div className={styles.reading}>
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
      <AgentSystem def={def} role={role} roleHref={roleHref} behaviors={scripts} target={selected("how-it-works")} />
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
    </div>)}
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
  const params = useSearchParams();
  const hash = useDetailHash(selected);
  const def = defs.find(item => item.id === selected);
  if (!def) return <p className={styles.empty}>Agent or workflow unavailable.</p>;
  const requested = team ? params?.get("role") : undefined;
  const fromHash = selectedRole(def, hash);
  const lead = def.roles?.find(item => item.kind === "lead");
  const role = requested ? def.roles?.find(r => r.id === requested) : (!team && fromHash) || lead;
  if ((requested && !role) || (hash.startsWith("#role/") && !fromHash && !team))
    return <p role="status" className={styles.empty}>Role unavailable.</p>;
  const skill = team ? params?.get("skill") : undefined;
  const [field, item] = hash.slice(1).split("/").slice(fromHash ? 2 : 0);
  const panel = field === "schemas" || field === "entry-points" ? "how-it-works" : field || (skill ? "skills" : "");
  const target = field === "schemas" ? "schemas" : field ? item : skill ? encodeURIComponent(skill) : undefined;
  return <Profile key={JSON.stringify([team, def.id, role?.id, panel, target])} def={def} defs={defs}
    role={role} team={team} panel={panel} target={target} action={action} />;
}
