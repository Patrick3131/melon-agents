"use client";

import type { AgentRole, Definition, ToolCatalog } from "@melon/agent-contract";
import {
  Bot,
  Braces,
  Check,
  ChevronRight,
  ChevronDown,
  GitBranch,
  Copy,
  Search,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { definitionHref } from "../../lib/utils";
import { Connections, connectionLabel, useConnections } from "./connections";
import { ScheduledTasks } from "./scheduled-tasks";
import { ChatResults } from "../chat/chat-results";
import { Documents } from "../workspace/documents";
import { Markdown } from "../markdown";
import { AgentSystem, type SystemPosition } from "./agent-system";
import { accessForRole, behaviorsForRole, behaviorsForTool, countLabel, registeredCounts, toolKey, ToolInputs, RoleInstructions, RoleModel, rolePanels, skillsForRole, selectedRole, tabHash, actionLabels, toolsForRole } from "./agent-roles";
import styles from "./definition-detail.module.css";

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

function Skills({ def, role, target, prefix }: {
  def: Definition; role?: AgentRole; target?: string; prefix: string;
}) {
  const bundles = skillsForRole(def, role?.id);
  const names = role ? [] : [...new Set(def.skills ?? [])].filter(name => !bundles.some(b => b.name === name));
  const selected = bundles.find(bundle => encodeURIComponent(bundle.name) === target);
  if (selected) return <div className={styles.reading}>
    <SkillFiles key={selected.name} bundle={selected} def={def} role={role} />
  </div>;
  const owners = (bundle: typeof bundles[number]) =>
    def.roles?.filter(r => Object.hasOwn(bundle.guides,r.id)).map(r => r.name).join(", ");
  const common = !role && bundles.length && !names.length &&
    bundles.every(b => owners(b) === owners(bundles[0])) ? owners(bundles[0]) : undefined;
  return <div className={styles.reading}>
    <section>
      <h3>{common ? "Guidance for " + common : "Guidance and examples"}</h3>
      <div className={styles.roleLinks}>
        {bundles.map(bundle => (
          <a key={bundle.name} href={prefix + tabHash("Skills", role).slice(1) + "/" + encodeURIComponent(bundle.name)}>
            <span>{humanize(bundle.name)}<small className={styles.model}>{bundle.description}</small></span>
            {!role && !common && <small>{owners(bundle)}</small>}
            <ChevronRight size={14} aria-hidden />
          </a>
        ))}
      </div>
      {!!names.length && <ul>{names.map(name => <li key={name}>{humanize(name)}</li>)}</ul>}
      {!bundles.length && !names.length && <p>{def.catalogNotice ? "Catalog unavailable." : "No published skills for this selection."}</p>}
    </section>
  </div>;
}

function humanize(name: string) {
  return name.replace(/[-_]/g, " ").replace(/^./, c => c.toUpperCase());
}

function SkillFiles({ bundle, def, role }: {
  bundle: NonNullable<Definition["skillBundles"]>[number]; def: Definition; role?: AgentRole;
}) {
  const roles = Object.keys(bundle.guides);
  const [selected, select] = useState(roles[0]);
  const [file, open] = useState("SKILL.md");
  const guide = role?.id ?? selected;
  const text = file === "SKILL.md" ? bundle.guides[guide] : bundle.files[file];
  return <section className={styles.schemaView} aria-label={bundle.name}>
    <h3>{humanize(bundle.name)}</h3>
    <p>{bundle.description}</p>
    {!role && <div className={styles.docSelect} role="group" aria-label="Skill instructions by role">
      {roles.map(id => <button key={id} type="button" aria-pressed={guide === id}
        onClick={() => select(id)}>{def.roles?.find(r => r.id === id)?.name ?? id}</button>)}
    </div>}
    <div className={styles.docSelect} role="group" aria-label="Bundled files">
      {["SKILL.md", ...Object.keys(bundle.files)].map(path =>
        <button key={path} type="button" aria-pressed={path === file} onClick={() => open(path)}>{path}</button>)}
    </div>
    <div className={styles.codePanel}>
      <div className={styles.codeHead}>
        <span>{file} · Read only</span>
        <CopyButton key={guide + file} text={text} label={"Copy " + file} />
      </div>
      <pre key={file} tabIndex={0} aria-label={file}><code>{text}</code></pre>
    </div>
  </section>;
}

function Tools({ def, role, target, prefix, catalog }: {
  def: Definition; role?: AgentRole; target?: string; prefix: string; catalog?: ToolCatalog;
}) {
  // Keep the starting selection stable while live actions load.
  const tools = toolsForRole(catalog?.tools.length ? catalog.tools : def.capabilities ?? [], role?.id)
    .toSorted((a, b) => Number(!!a.service) - Number(!!b.service));
  const displayName = actionLabels(tools, def.roles);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const needle = query.trim().toLowerCase();
  const mcpOnly = !!def.hasProviderTools && needle === "mcp";
  const visible = tools.filter((tool) => mcpOnly ? !!tool.service :
    [tool.name, displayName(tool), tool.description, tool.condition, tool.service, tool.service && "MCP"].join(" ").toLowerCase().includes(needle),
  );
  const selected = !name && !needle && target
    ? visible.find(tool => encodeURIComponent(toolKey(tool)) === target)
    : visible.find(tool => toolKey(tool) === name) ?? visible[0];
  const related = selected ? behaviorsForTool(def, toolKey(selected), role?.id) : [];
  return (
    <div className={styles.tools}>
      {def.hasProviderTools && <div className={styles.connections}>
        <a href={prefix + "connections"}>{connectionLabel(catalog)}</a>
        {tools.some(tool => tool.service) && <button type="button" aria-pressed={mcpOnly}
          onClick={() => setQuery(mcpOnly ? "" : "MCP")}>MCP only</button>}
      </div>}
      <div className={styles.toolPicker}>
        <select
          className={styles.mobileTool}
          aria-label="Select tool"
          value={selected ? toolKey(selected) : ""}
          onChange={(event) => {
            setName(event.target.value);
          }}
        >
          {!selected && (
            <option value="" disabled>
              Choose a tool
            </option>
          )}
          {visible.map((tool) => (
            <option key={toolKey(tool)} value={toolKey(tool)}>
              {displayName(tool)}
            </option>
          ))}
        </select>
        <label className={styles.search}>
          <Search size={14} />
          <input
            type="search"
            aria-label="Filter tools"
            placeholder="Filter tools…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {!!visible.length && (
          <div className={styles.toolRows}>
            {visible.map((tool) => (
              <button
                key={toolKey(tool)}
                type="button"
                aria-pressed={tool === selected}
                onClick={() => setName(toolKey(tool))}
              >
                {displayName(tool)}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
      {selected ? (
        <section key={toolKey(selected)} className={styles.toolDetail} aria-label="Tool details" tabIndex={0}>
          <h3>{displayName(selected)}</h3>
          <div className={styles.toolMeta}>
            {selected.service && <span>{selected.service} · MCP</span>}
            {selected.conditional && <span>{selected.condition ?? "Availability depends on the caller and session."}</span>}
          </div>
          <p>{selected.description}</p>
          {!role && !!selected.roleIds?.length && <>
            <h4>Registered for</h4>
            <div className={styles.agentLinks}>
              {def.roles?.filter(r => selected.roleIds?.includes(r.id)).map(r =>
                <a key={r.id} href={prefix + tabHash("Overview", r).slice(1)}>{r.name}</a>
              )}
            </div>
          </>}
          {!!related.length && <>
            <h4>Related behavior</h4>
            <ul>
              {related.map(item => (
                <li key={item.id}><a href={prefix + tabHash("How it works", role).slice(1) + "/" + encodeURIComponent(item.id)}>{item.name}</a></li>
              ))}
            </ul>
          </>}
          <details className={styles.rawSchema}>
            <summary>Technical details</summary>
            <code>{selected.name}</code>
            {selected.schema ? <>
              <ToolInputs schema={selected.schema} />
              <JsonPanel label="Input schema" value={selected.schema} />
            </> : <p className={styles.note}>No input schema published for this tool.</p>}
          </details>
        </section>
      ) : (
        <div className={styles.noMatch}>
          <p role="status">
            {target && !needle ? (def.hasProviderTools && !catalog ? "Checking connected actions…" : "This action is unavailable for this selection.") :
              mcpOnly ? "No MCP actions available for this selection." : query ? "No matching tools." : "No tools published for this selection."}
          </p>
          {query && (
            <button type="button" onClick={() => setQuery("")}>
              Clear filter
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Access({ def, role }: { def: Definition; role?: AgentRole }) {
  const rows = accessForRole(def, role?.id);
  if (!rows.length) return <p>This installation has not reported access for this agent.</p>;
  const actors = [...new Set(rows.map(row => row.actor))];
  const resources = [...new Set(rows.map(row => row.resource))];
  const label = (id: string) => def.roles?.find(item => item.id === id)?.name ?? id;
  return (
    <div className={styles.access}>
      <p>Configured access depends on the signed-in user and session.</p>
      <table aria-label="Configured access">
        <thead><tr>
          <th scope="col">Resource</th>
          {actors.map(actor => <th scope="col" key={actor}>{label(actor)}</th>)}
        </tr></thead>
        <tbody>
          {resources.map(resource => (
            <tr key={resource}>
              <th scope="row">{resource}</th>
              {actors.map(actor => {
                const grants = rows.filter(row => row.actor === actor && row.resource === resource);
                return (
                  <td key={actor} data-actor={label(actor)}>
                    {grants.length ? grants.map(({ actions, scope, status }, i) => (
                      <div key={i}>
                        {actions}
                        {(scope || status) && <small>{[scope, status].filter(Boolean).join(" · ")}</small>}
                      </div>
                    )) : <small>Unspecified</small>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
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

function RoleLinks({ def, selected, href }: {
  def: Definition; selected?: AgentRole; href: (role: AgentRole) => string;
}) {
  return (
    <ul aria-label={def.name + " roles"} className={styles.roles}>
      {def.roles?.map(child => {
        const Icon = child.kind === "delegate" ? GitBranch : Bot;
        return (
          <li key={child.id}>
            <a href={href(child)} aria-current={child === selected ? "page" : undefined}>
              <Icon size={15} aria-hidden />
              <span>
                {child.name}
                {(child.model ?? def.model) && <small className={styles.model}>{child.model ?? def.model}</small>}
              </span>
              {child.kind === "lead" && <small className={styles.lead}>Lead</small>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function ChatAgentDetail({ def, defs }: { def: Definition; defs: Definition[] }) {
  const hash = useDetailHash(def.id).replace(/^#agent\/?/, "#");
  const role = selectedRole(def, hash);
  return <Detail key={def.id} def={def} defs={defs} hash={hash} role={role} inChat />;
}

function Detail({ def, defs, role, hash, inChat = false }: {
  def: Definition; defs: Definition[]; role?: AgentRole; hash: string; inChat?: boolean;
}) {
  const prefix = inChat ? "#agent/" : "#";
  const id = useId();
  const href = (panel: string, actor = role) => prefix + tabHash(panel, actor).slice(1);
  const workflow = def.kind === "workflow";
  const Icon = role?.kind === "delegate" ? GitBranch : workflow ? Workflow : Bot;
  const linkedAgents = defs.filter((item) => def.agentIds?.includes(item.id));
  const behaviors = behaviorsForRole(def, role?.id);
  const [position, remember] = useState<SystemPosition>();
  const discovery = useConnections(def);
  const counts = registeredCounts(def, role?.id);
  const hasWorkspace = def.workspace || def.hasResults;
  const hasSystem = behaviors.length || (!role && (def.schedules?.length || def.concurrency || Object.values(def.phases ?? {}).some(Boolean)));
  const hasAccess = accessForRole(def, role?.id).length > 0;
  const panels = role ? ["Overview", ...rolePanels(def, role)] : [
    "Overview", "Instructions", "Tools", "Skills", "Access", "Schemas", "How it works",
    ...(def.entryPoints?.length ? ["Entry points"] : []),
    ...(def.hasProviderTools ? ["Connections"] : []),
    ...(def.scheduling && !inChat ? ["Schedules"] : []),
    ...(hasWorkspace && !inChat ? ["Workspace"] : []),
  ];
  const [panel, target] = hash.slice(1).split("/").slice(role ? 2 : 0);
  const active = panels.find(p => tabHash(p).slice(1) === panel) ?? "Overview";
  const home = active === "Overview";
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef("");
  const focusLinks = useRef(new Map<string, { href: string; top: number }>());
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Restore the exact row after visiting a role, action or skill.
    if (last.current && last.current !== hash) {
      const area = content.current;
      const pos = focusLinks.current.get(hash);
      const link = pos && Array.from(area?.querySelectorAll<HTMLAnchorElement>("a") ?? [])
        .find(a => a.getAttribute("href") === pos.href);
      if (link && pos && area) {
        area.scrollTop = pos.top;
        link.focus({ preventScroll: true });
      } else if (active !== "How it works" || !(position || target)) {
        heading.current?.focus({ preventScroll: true });
      }
    }
    last.current = hash;
  }, [hash, active, position, target]);

  const parent = target && active === "Skills" ? href("Skills") : !home ? href("Overview") : prefix + "overview";
  const parentName = target && active === "Skills" ? "Skills" : !home && role ? role.name : def.name;
  return (
    <section className={styles.detail} aria-labelledby={id}>
      <div className={styles.intro}>
        {(!home || role) && <a className={styles.parent} href={parent}>← {parentName}</a>}
        <div className={styles.name}>
          {home && <span className={styles.glyph}><Icon size={20} aria-hidden /></span>}
          <h2 id={id} ref={heading} tabIndex={-1}>{home ? role?.name ?? def.name : active}</h2>
          {home && role && <span className={styles.activation}>{role.activation}</span>}
          {home && role && <span className={styles.modelInfo}>{countLabel(def, role.id)}</span>}
        </div>
      </div>
      <div key={JSON.stringify([active, role?.id, active === "Skills" && target])} className={styles.content} ref={content}
        data-workspace={active === "Workspace" || undefined}
        onClickCapture={e => {
          const link = (e.target as Element).closest("a");
          if (link && !e.metaKey && !e.ctrlKey) {
            focusLinks.current.set(hash, { href: link.getAttribute("href") ?? "", top: e.currentTarget.scrollTop });
          }
        }}>
        {home && <div className={styles.reading}>
          <div>
            <p>{role?.description ?? def.description}</p>
            {def.catalogNotice && <p role="status">{def.catalogNotice}</p>}
            {!inChat && !role && <div className={styles.agentLinks}>
              {def.dashboardChat && <a href={"/chat/" + encodeURIComponent(def.id)}>Start a chat</a>}
              {hasWorkspace && <a href="#workspace">Open workspace</a>}
              {def.scheduling && <a href="#schedules">Schedules</a>}
            </div>}
          </div>
          {role?.scope && <section>
            <h3>Scope</h3>
            <p>{role.scope}</p>
          </section>}
          <section aria-label="Agent details">
            <div className={styles.roleLinks}>
              {(counts?.tools || def.hasProviderTools) ? <a href={href("Tools")}>
                <span>Tools<small className={styles.model}>Actions {role ? "this role can request" : "registered across roles"}</small></span>
                <span className={styles.total}>{counts?.tools ?? "Unavailable"}</span><ChevronRight size={14} aria-hidden />
              </a> : <div className={styles.emptyCount}>Tools · {counts ? "0 registered" : "Catalog unavailable"}</div>}
              {counts?.skills ? <a href={href("Skills")}>
                <span>Skills<small className={styles.model}>Guidance and examples</small></span>
                <span className={styles.total}>{counts.skills}</span><ChevronRight size={14} aria-hidden />
              </a> : <div className={styles.emptyCount}>Skills · {counts ? "0 published" : "Catalog unavailable"}</div>}
              {hasSystem ? <a href={href("How it works")} onClick={() => remember(undefined)}>
                <span>How it works<small className={styles.model}>Behavior, triggers and technical details</small></span>
                <span className={styles.total}>{behaviors.length || ""}</span><ChevronRight size={14} aria-hidden />
              </a> : null}
              {def.hasProviderTools && <a href={prefix + "connections"}>
                <span>Connections<small className={styles.model} role="status">{connectionLabel(discovery.catalog)}</small></span>
                <ChevronRight size={14} aria-hidden />
              </a>}
            </div>
          </section>
          {!role && !!def.roles?.length && <section>
            <h3>Team</h3>
            <div className={styles.roleLinks}>
              {def.roles.map(child => <a key={child.id} href={href("Overview",child)}>
                <span>{child.name} {child.kind === "lead" && <small className={styles.lead}>Lead</small>}</span>
                <small>{countLabel(def, child.id)}</small><ChevronRight size={14} aria-hidden />
              </a>)}
            </div>
          </section>}
          {!role && !!def.steps?.length && <section>
            <h3>{workflow ? "Workflow steps" : "Execution steps"}</h3>
            <Steps steps={def.steps} />
          </section>}
          {!role && !!linkedAgents.length && <section>
            <h3>{workflow ? "Agents in this workflow" : "Registered subagents"}</h3>
            <div className={styles.agentLinks}>
              {linkedAgents.map(agent => <Link key={agent.id} href={definitionHref(agent.id)}>
                <Bot size={15} />{agent.name}<ChevronRight size={13} />
              </Link>)}
            </div>
          </section>}
          <div className={styles.agentLinks}>
            <a href={href("Instructions")}>Instructions</a>
            {hasAccess && <a href={href("Access")}>Permissions</a>}
            {!role && !!def.entryPoints?.length && <a href={href("Entry points")}>Entry points</a>}
          </div>
          <details className={styles.prompt}>
            <summary>Technical details</summary>
            <div className={styles.meta}>
              <span>Version {def.version}</span>
              <span>ID <code>{role?.id ?? def.id}</code></span>
              {def.delegation !== undefined && !role && <span>{def.delegation ? "Can delegate" : "Direct execution"}</span>}
              {(role?.model || def.model) && <span>Model <RoleModel def={def} role={role} /></span>}
            </div>
            {!role && <Schemas def={def} />}
          </details>
        </div>}
        {active === "Workspace" && (def.workspace ? <Documents agent={def.id} fragment={hash}/> : <ChatResults agent={def.id} target={hash.split("/")[2]}/>)}
        {active === "How it works" && <AgentSystem key={target} target={target} def={def} role={role} prefix={prefix}
          behaviors={behaviors} position={position} remember={remember} />}
        {active === "Connections" && <Connections def={def} defs={defs} discovery={discovery} prefix={prefix} target={target} />}
        {active === "Access" && <Access def={def} role={role} />}
        {active === "Schedules" && <ScheduledTasks agents={[def]} />}
        {active === "Entry points" && <EntryPoints def={def} />}
        {active === "Skills" && <Skills def={def} role={role} target={target} prefix={prefix} />}
        {active === "Tools" && <Tools key={target} prefix={prefix} target={target} def={def} role={role} catalog={discovery.catalog} />}
        {active === "Instructions" && <div className={styles.reading}>
          {role ? <RoleInstructions role={role} /> : <>
            {def.instructions ? <Markdown text={def.instructions} /> : def.roles?.length ?
              <div className={styles.roleLinks}>
                {def.roles.map(child => <a key={child.id} href={href("Instructions",child)}>{child.name}<ChevronRight size={14} /></a>)}
              </div> : <p>No instructions published.</p>}
            {def.publicInstructions && <Markdown text={def.publicInstructions} />}
            {def.channelOnly && !!def.channelOnly.examples.length && <section>
              <h3>Try a message</h3>
              <div className={styles.examples}>
                {def.channelOnly.examples.map((text, i) => <div key={text}>
                  <span>{text}</span><CopyButton text={text} label={"Copy message " + (i + 1)} />
                </div>)}
              </div>
            </section>}
          </>}
        </div>}
        {active === "Schemas" && <Schemas def={def} />}
      </div>
    </section>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className={styles.steps}>
      {steps.map((step, i) => (
        <li key={i}>
          <span aria-hidden="true">{i + 1}</span>
          {step}
        </li>
      ))}
    </ol>
  );
}

function useDetailHash(selected?: string) {
  const [hash, setHash] = useState("");
  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [selected]);
  return hash;
}

export function Definitions({ defs, selected }: { defs: Definition[]; selected?: string }) {
  const hash = useDetailHash(selected);
  const groups = [
    {
      name: "Agents",
      icon: Bot,
      items: defs.filter((item) => item.kind !== "workflow"),
    },
    {
      name: "Workflows",
      icon: Workflow,
      items: defs.filter((item) => item.kind === "workflow"),
    },
  ];
  const def = selected
    ? defs.find((item) => item.id === selected)
    : (groups[0].items[0] ?? groups[1].items[0]);
  const role = def && selectedRole(def, hash);
  const parentHref = (item: Definition) =>
    definitionHref(item.id) + (item.roles?.length && item.kind !== "workflow" ? "#overview" : "");
  const roleHref = (item: Definition, child: AgentRole) => {
    const panel = item === def && rolePanels(item, child).find(p => hash === tabHash(p, role));
    return definitionHref(item.id) + tabHash(panel || "Overview", child);
  };
  if (!defs.length) return <p className={styles.empty}>No agents or workflows registered.</p>;
  return (
    <div className={styles.layout}>
      <div className={styles.mobilePicker}>
        <label htmlFor="catalog-picker">Agent, role or workflow</label>
        <select
          id="catalog-picker"
          value={def ? (role ? roleHref(def, role) : parentHref(def)) : ""}
          onChange={(e) => window.location.assign(e.target.value)}
        >
          {!def && (
            <option disabled value="">
              Choose a definition
            </option>
          )}
          {groups.map(
            ({ name, items }) =>
              items.length > 0 && (
                <optgroup key={name} label={name}>
                  {items.map((item) => (
                    <Fragment key={item.id}>
                      <option value={parentHref(item)}>{item.name}</option>
                      {item.roles?.map((child) => (
                        <option key={child.id} value={roleHref(item, child)}>
                          ↳ {child.name}
                        </option>
                      ))}
                    </Fragment>
                  ))}
                </optgroup>
              ),
          )}
        </select>
      </div>
      <nav aria-label="Agents catalog" className={styles.catalog}>
        {groups.map(
          ({ name, icon: Icon, items }) =>
            items.length > 0 && (
              <section key={name} className={styles.group}>
                <h2>
                  {name}
                  <span>{items.length}</span>
                </h2>
                {items.map((item) => {
                  const current = item === def;
                  const expanded = current && !!item.roles?.length;
                  const Parent = current ? "a" : Link;
                  return (
                    <Fragment key={item.id}>
                      <Parent
                        href={parentHref(item)}
                        aria-current={current && !role ? "page" : undefined}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span>
                          {item.name}
                          {item.model && <small className={styles.model}>{item.model}</small>}
                        </span>
                        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </Parent>
                      {expanded && (
                        <RoleLinks def={item} selected={role} href={child => roleHref(item, child)} />
                      )}
                    </Fragment>
                  );
                })}
              </section>
            ),
        )}
      </nav>
      {def ? (
        <Detail
          key={def.id}
          def={def}
          defs={defs}
          role={role}
          hash={hash}
        />
      ) : (
        <div className={styles.empty}>
          <h2>Agent or workflow unavailable</h2>
          <p>Choose another definition from the catalog.</p>
        </div>
      )}
    </div>
  );
}
