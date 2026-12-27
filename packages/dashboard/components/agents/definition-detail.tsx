"use client";

import type { AgentRole, Definition, ToolCatalog } from "@melon/agent-contract";
import {
  Braces,
  Check,
  ChevronRight,
  ChevronDown,
  Copy,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { definitionHref } from "../../lib/utils";
import { teamHref } from "../../lib/teams";
import { canChat, chatHref } from "../../lib/directory";
import { collectionGroups, collectionLink } from "../../lib/collections";
import { Connections, connectionLabel, useConnections } from "./connections";
import { Documents } from "../workspace/documents";
import { Markdown } from "../markdown";
import { AgentSystem, type SystemPosition } from "./agent-system";
import { accessForRole, behaviorsForRole, behaviorsForTool, countLabel, registeredCounts, toolKey, ToolInputs, RoleInstructions, RoleModel, skillsForRole, selectedRole, tabHash, actionLabels, toolsForRole } from "./agent-roles";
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
  const [query, search] = useState("");
  const matches = (text: string) => humanize(text).toLowerCase().includes(humanize(query.trim()).toLowerCase());
  const selected = bundles.find(bundle => encodeURIComponent(bundle.name) === target);
  if (selected) return <div className={styles.reading}>
    <SkillFiles key={selected.name} bundle={selected} def={def} role={role} />
  </div>;
  const owners = (bundle: typeof bundles[number]) =>
    def.roles?.filter(r => Object.hasOwn(bundle.guides,r.id)).map(r => r.name).join(", ");
  const common = !role && bundles.length && !names.length &&
    bundles.every(b => owners(b) === owners(bundles[0])) ? owners(bundles[0]) : undefined;
  const filtered = bundles.filter(bundle => matches([bundle.name, bundle.description, owners(bundle)].join(" ")));
  const other = names.filter(matches);
  return <div className={styles.reading}>
    <section>
      {target && <p role="status">This skill is unavailable for this role.</p>}
      <h3>{common ? "Guidance for " + common : "Guidance and examples"}</h3>
      {bundles.length + names.length > 5 && <label className={styles.search}>
        <Search size={14} aria-hidden />
        <input type="search" placeholder="Filter skills…" aria-label="Filter skills"
          value={query} onChange={event => search(event.target.value)} />
      </label>}
      <div className={styles.roleLinks}>
        {filtered.map(bundle => (
          <a key={bundle.name} href={prefix + tabHash("Skills", role).slice(1) + "/" + encodeURIComponent(bundle.name)}>
            <span>{humanize(bundle.name)}<small className={styles.model}>{bundle.description}</small></span>
            {!role && !common && <small>{owners(bundle)}</small>}
            <ChevronRight size={14} aria-hidden />
          </a>
        ))}
      </div>
      {!!other.length && <ul>{other.map(name => <li key={name}>{humanize(name)}</li>)}</ul>}
      {!!query && !filtered.length && !other.length && <p role="status">No matching skills.</p>}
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
    {canChat(def) && <Link className={styles.ask} prefetch={false} href={chatHref(def, { role: guide, skill: bundle.name })}>
      Ask through {def.name}
    </Link>}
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

function RolePicker({ def, role }: { def: Definition; role?: AgentRole }) {
  const roles = def.roles ?? [];
  if (!roles.length) return null;
  const label = (item: AgentRole) => item.kind === "lead" ?
    (item.name === def.name ? "Lead" : "Lead · " + item.name) : item.name;
  return <div className={styles.rolePicker}>
    <span>Role</span>
    <select value={role?.id ?? ""} aria-label="View role"
      onChange={event => {
        const picked = roles.find(item => item.id === event.target.value);
        window.location.hash = picked ? tabHash("Overview", picked) : "#all";
      }}>
      {roles.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
      <option value="">All roles</option>
    </select>
  </div>;
}

function Instructions({ def, role }: { def: Definition; role?: AgentRole }) {
  if (role) return <>
    {role.kind !== "delegate" && role.description && role.description !== def.description && <p>{role.description}</p>}
    <RoleInstructions role={role} />
  </>;
  return <>
    {def.instructions ? <Markdown text={def.instructions} /> : !def.publicInstructions && <p>No instructions published.</p>}
    {def.publicInstructions && <Markdown text={def.publicInstructions} />}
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

function RoleSummary({ def, role, panel, resetSystem }: {
  def: Definition; role?: AgentRole; panel?: string; resetSystem: () => void;
}) {
  const id = useId();
  const [detail, expand] = useState(panel);
  const rows = accessForRole(def, role?.id);
  const resources = new Set(rows.map(row => row.resource));
  const counts = registeredCounts(def, role?.id);
  const behaviors = behaviorsForRole(def, role?.id);
  const preview = new Set(rows.map(row => row.resource + " · " + row.actions));
  const multipleActors = new Set(rows.map(row => row.actor)).size > 1;
  const disclosure = (name: string, label: string) => (
    <button type="button" aria-expanded={detail === name} aria-controls={id + "-" + name}
      onClick={() => expand(detail === name ? undefined : name)}>
      {label}<ChevronDown size={14} aria-hidden />
    </button>
  );
  return <section aria-label="Role details">
    <div className={styles.roleMeta}>
      <RolePicker def={def} role={role} />
      {role?.activation && <span>{role.activation}</span>}
      {(role?.model || def.model) && <span>Model · <RoleModel def={def} role={role} /></span>}
    </div>
    <p className={styles.caption}>
      {multipleActors ? resources.size + (resources.size === 1 ? " resource" : " resources") + " across roles" :
        preview.size ? [...preview].slice(0, 2).join("  /  ") : "No permissions published"}
      {!multipleActors && preview.size > 2 && "  +" + (preview.size - 2) + " more"}
    </p>
    <div className={styles.inspect}>
      {disclosure("instructions", "Instructions")}
      {disclosure("access", "Permissions")}
      <a href={tabHash("Tools", role)}>Tools <span>{counts?.tools ?? "Unavailable"}</span></a>
      <a href={tabHash("Skills", role)}>Skills <span>{counts?.skills ?? "Unavailable"}</span></a>
      {!!behaviors.length && <a href={tabHash("How it works", role)} onClick={resetSystem}>How it works <span>{behaviors.length}</span></a>}
    </div>
    <div hidden={detail !== "instructions"} id={id + "-instructions"}>
      {detail === "instructions" && <div className={styles.reading}><Instructions def={def} role={role} /></div>}
    </div>
    <div hidden={detail !== "access"} id={id + "-access"}>
      {detail === "access" && <Access def={def} role={role} />}
    </div>
  </section>;
}

function Collections({ defs, def }: { defs: Definition[]; def: Definition }) {
  const groups = collectionGroups([def]);
  if (!groups.length) return null;
  return <section>
    <h3>Files and tables</h3>
    <div className={styles.collectionList}>
      {groups.map(group => {
        const resources = group.views.filter(view => view.agent === def.id).map(view => view.resource);
        return <div key={group.id}>
          <Link prefetch={false} href={"/collections/" + encodeURIComponent(group.id)}>{group.name}</Link>
          <span>{group.audience}</span>
          {resources.length > 1 ? <details>
            <summary>{resources.length} views and permissions</summary>
            {resources.map(resource => {
              const href = collectionLink(defs, def.id, resource.id);
              return <div key={resource.id}>
                {href && <Link prefetch={false} href={href}>{resource.label ?? resource.name}</Link>} {resource.actions}
              </div>;
            })}
          </details> : <span>{resources[0]?.actions}</span>}
        </div>;
      })}
    </div>
  </section>;
}

function Profile({ def, defs, role, panel, discovery, resetSystem }: {
  def: Definition; defs: Definition[]; role?: AgentRole; panel?: string;
  discovery: ReturnType<typeof useConnections>; resetSystem: () => void;
}) {
  const linkedAgents = defs.filter(item => def.agentIds?.includes(item.id));
  const specialists = def.roles?.filter(item => item.kind === "delegate") ?? [];
  const hasRuntime = def.schedules?.length || def.concurrency || Object.values(def.phases ?? {}).some(Boolean);
  return <div className={styles.profile}>
    <div>
      <p>{role?.kind === "delegate" ? role.description : def.description}</p>
      {def.catalogNotice && <p role="status">{def.catalogNotice}</p>}
    </div>
    <RoleSummary key={JSON.stringify([role?.id, panel])} def={def} role={role} panel={panel} resetSystem={resetSystem} />
    {def.hasProviderTools && <div className={styles.service} role="status">
      <a href="#connections">Dashboard connections{role?.kind === "delegate" && " for " + def.name} <ChevronRight size={14} aria-hidden /></a>
      <span>{connectionLabel(discovery.catalog)}</span>
    </div>}
    {(!!specialists.length || !!linkedAgents.length) && <section>
      {!!specialists.length && <>
        <div className={styles.sectionTitle}>
          <h3>Specialists</h3>
          <a href="#all">All roles · {countLabel(def)}</a>
        </div>
        <div className={styles.roleLinks}>
          {specialists.map(item => <a key={item.id} href={tabHash("Overview", item)}
            aria-current={item === role ? "true" : undefined}>
            <span>{item.name}</span>
            <small>{countLabel(def, item.id)}</small><ChevronRight size={14} aria-hidden />
          </a>)}
        </div>
      </>}
      {!!linkedAgents.length && <>
        <h3>{def.kind === "workflow" ? "Agents in this workflow" : "Works with"}</h3>
        <div className={styles.agentLinks}>
          {linkedAgents.map(agent => <Link key={agent.id} prefetch={false} href={definitionHref(agent.id)}>{agent.name}</Link>)}
        </div>
      </>}
    </section>}
    {role?.kind !== "delegate" && <Collections defs={defs} def={def} />}
    {!!def.steps?.length && <section>
      <h3>{def.kind === "workflow" ? "Workflow steps" : "Execution steps"}</h3>
      <Steps steps={def.steps} />
    </section>}
    <div>
      <div className={styles.agentLinks}>
        {role?.kind !== "delegate" && (def.scheduling || def.workspaceSchedules) &&
          <Link prefetch={false} href={"/schedules?agent=" + encodeURIComponent(def.id)}>Schedules</Link>}
        {!!def.entryPoints?.length && <a href="#entry-points">Entry points</a>}
        {((!!role && !!def.behaviors?.length) || !!hasRuntime) && <a href="#how-it-works" onClick={resetSystem}>All behaviors and runtime</a>}
      </div>
      <details className={styles.prompt}>
        <summary>Technical details</summary>
        <div className={styles.meta}>
          <span>Version {def.version}</span>
          <span>ID <code>{role?.id ?? def.id}</code></span>
          {def.delegation !== undefined && <span>{def.delegation ? "Can delegate" : "Direct execution"}</span>}
        </div>
        <Schemas def={def} />
      </details>
    </div>
  </div>;
}

function Detail({ def, defs, hash, action }: {
  def: Definition; defs: Definition[]; hash: string; action?: ReactNode;
}) {
  const id = useId();
  const lead = def.roles?.find(item => item.kind === "lead");
  const explicitRole = selectedRole(def, hash);
  const [panel, target] = hash.slice(1).split("/").slice(explicitRole ? 2 : 0);
  const active = ["Tools", "Skills", "Schemas", "How it works", "Entry points", "Connections", "Documents"]
    .find(item => tabHash(item).slice(1) === panel);
  const role = explicitRole ?? (!active && panel !== "all" ? lead : undefined);
  const [position, remember] = useState<SystemPosition>();
  const discovery = useConnections(def);
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef<string | undefined>(undefined);
  const focusLinks = useRef(new Map<string, { href: string; top: number }>());
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (last.current !== undefined && last.current !== hash) {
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

  const delegated = role?.kind === "delegate";
  return (
    <section className={styles.detail} aria-labelledby={id}>
      <div className={styles.intro}>
        <div className={styles.breadcrumb}>
          {def.groups?.map(group => <Link key={group} prefetch={false} href={teamHref(group)}>{group}</Link>)}
          {(active || delegated) && <a href="#overview">{def.name}</a>}
          {active && delegated && <a href={tabHash("Overview", role)}>{role.name}</a>}
          {active === "Skills" && target && <a href={tabHash("Skills", role)}>All skills</a>}
        </div>
        <div className={styles.name}>
          <div>
            <h1 id={id} ref={heading} tabIndex={-1}>
              {active === "Documents" ? "Agent documents" : active ?? (delegated ? role.name : def.name)}
            </h1>
          </div>
          {!active && delegated && canChat(def) && <Link className={styles.ask} prefetch={false} href={chatHref(def, { role: role.id })}>Ask through {def.name}</Link>}
          {!active && !delegated && <>
            {(def.sharedWorkspace || def.workspace) && <a href="#documents">Agent documents</a>}
            {action}
          </>}
        </div>
      </div>
      <div key={JSON.stringify([active, role?.id, active === "Skills" && target])} className={styles.content} ref={content}
        data-workspace={active === "Documents" || undefined}
        onClickCapture={e => {
          const link = (e.target as Element).closest("a");
          if (link && !e.metaKey && !e.ctrlKey) {
            focusLinks.current.set(hash, { href: link.getAttribute("href") ?? "", top: e.currentTarget.scrollTop });
          }
        }}>
        {!active && <Profile def={def} defs={defs} role={role} panel={panel} discovery={discovery} resetSystem={() => remember(undefined)} />}
        {active === "Documents" && (def.sharedWorkspace || def.workspace) && <Documents agent={def.id} />}
        {active === "How it works" && <AgentSystem key={target} target={target} def={def} role={role} prefix="#"
          behaviors={behaviorsForRole(def, role?.id)} position={position} remember={remember} />}
        {active === "Connections" && <Connections def={def} defs={defs} discovery={discovery} prefix="#" target={target} />}
        {active === "Entry points" && <EntryPoints def={def} />}
        {active === "Skills" && <Skills def={def} role={role} target={target} prefix="#" />}
        {active === "Tools" && <Tools key={target} prefix="#" target={target} def={def} role={role} catalog={discovery.catalog} />}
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

export function Definitions({ defs, selected, action }: {
  defs: Definition[]; selected?: string; action?: ReactNode;
}) {
  const hash = useDetailHash(selected);
  const def = defs.find(item => item.id === selected);
  if (!def) return <p className={styles.empty}>Agent or workflow unavailable.</p>;
  return <Detail key={def.id} def={def} defs={defs} hash={hash} action={action} />;
}
