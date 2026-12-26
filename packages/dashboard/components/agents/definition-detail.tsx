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
  Cpu,
  Hash,
  Search,
  Tags,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useId, useState } from "react";
import { definitionHref } from "../../lib/utils";
import { api } from "../../lib/api";
import { ScheduledTasks } from "./scheduled-tasks";
import { ChatResults } from "../chat/chat-results";
import { Documents } from "../workspace/documents";
import { Markdown } from "../markdown";
import { AgentSystem, SystemLink, type SystemPosition } from "./agent-system";
import { accessForRole, behaviorsForRole, behaviorsForTool, ToolInputs, RoleInstructions, RoleModel, rolePanels, skillsForRole, selectedRole, tabHash, toolLabel, toolsForRole } from "./agent-roles";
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

function Skills({ def, role }: { def: Definition; role?: AgentRole }) {
  const bundles = skillsForRole(def, role?.id);
  const names = role ? [] : (def.skills ?? []).filter(name => !bundles.some(b => b.name === name));
  return <div className={styles.reading}>
    {bundles.map(bundle => <SkillFiles key={bundle.name} bundle={bundle} def={def} role={role} />)}
    {!!names.length && <section>
      <h3>Registered skills</h3>
      <ul>{names.map(name => <li key={name}>{name}</li>)}</ul>
    </section>}
  </div>;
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
    <h3>{bundle.name}</h3>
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

function Tools({ def, role, target, prefix }: { def: Definition; role?: AgentRole; target?: string; prefix: string }) {
  const [catalog, setCatalog] = useState<ToolCatalog>();
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!def.hasProviderTools) return;
    const controller = new AbortController();
    api<ToolCatalog>("catalog/" + encodeURIComponent(def.id) + "/tools", {
      signal: controller.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) setCatalog(result);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setCatalog({
            tools: def.capabilities ?? [],
            notices: ["Couldn’t load connected tools. Refresh to try again."],
          });
      });
    return () => controller.abort();
  }, [def.id, def.hasProviderTools, revision]);
  const tools = toolsForRole(catalog?.tools ?? def.capabilities ?? [], role?.id);
  const [query, setQuery] = useState("");
  const [name, setName] = useState(() => def.capabilities?.find(t => encodeURIComponent(t.name) === target)?.name ?? "");
  const needle = query.trim().toLowerCase();
  const mcpOnly = !!def.hasProviderTools && needle === "mcp";
  const visible = tools.filter((tool) => mcpOnly ? !!tool.service :
    [tool.name, tool.label, tool.description, tool.service, tool.service && "MCP"].join(" ").toLowerCase().includes(needle),
  );
  const selected = visible.find(tool => !name && encodeURIComponent(tool.name) === target) ?? visible.find((tool) => tool.name === name) ?? visible[0];
  const related = selected ? behaviorsForTool(def, selected.name, role?.id) : [];
  return (
    <div className={styles.tools}>
      {def.hasProviderTools && <div className={styles.connections}>
        <div role="status">
          {!catalog ? "Loading connected tools…" : catalog.notices.map(notice => <p key={notice}>{notice}</p>)}
        </div>
        {tools.some(tool => tool.service) && <button type="button" aria-pressed={mcpOnly}
          onClick={() => setQuery(mcpOnly ? "" : "MCP")}>MCP only</button>}
        <button type="button" disabled={!catalog} onClick={() => {
          setCatalog(undefined);
          refresh(n => n + 1);
        }}>Refresh tools</button>
      </div>}
      <div className={styles.toolPicker}>
        <select
          className={styles.mobileTool}
          aria-label="Select tool"
          value={selected?.name ?? ""}
          onChange={(event) => {
            if (!mcpOnly) setQuery("");
            setName(event.target.value);
          }}
        >
          {!selected && (
            <option value="" disabled>
              Choose a tool
            </option>
          )}
          {(mcpOnly ? visible : tools).map((tool) => (
            <option key={tool.name} value={tool.name}>
              {tool.label ?? toolLabel(tool.name, tools)}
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
                key={tool.name}
                type="button"
                aria-pressed={tool === selected}
                onClick={() => setName(tool.name)}
              >
                {tool.label ?? toolLabel(tool.name, tools)}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
      {selected ? (
        <section key={selected.name} className={styles.toolDetail} aria-label="Tool details" tabIndex={0}>
          <h3>{selected.label ?? toolLabel(selected.name, tools)}</h3>
          <div className={styles.toolMeta}>
            {selected.service && <span>{selected.service} · MCP</span>}
            {(selected.label || selected.name.includes("__")) && <code>{selected.name}</code>}
            {selected.conditional && <span title="Availability depends on the session and caller">Conditional</span>}
          </div>
          <h4>Tool description</h4>
          <p>{selected.description}</p>
          {!!related.length && <>
            <h4>Related behavior</h4>
            <ul>
              {related.map(item => (
                <li key={item.id}><a href={prefix + "system/" + encodeURIComponent(item.id)}>{item.name}</a></li>
              ))}
            </ul>
          </>}
          {selected.schema ? (
            <>
              <ToolInputs schema={selected.schema} />
              <details className={styles.rawSchema}>
                <summary>View input schema</summary>
                <JsonPanel label="Input schema" value={selected.schema} />
              </details>
            </>
          ) : (
            <p className={styles.note}>No input schema published for this tool.</p>
          )}
        </section>
      ) : (
        <div className={styles.noMatch}>
          <p role="status">
            {mcpOnly ? "No MCP actions available for this selection." : query ? "No matching tools." : "No tools published for this selection."}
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
  const detail = <Detail key={role?.id} def={def} defs={defs} hash={hash} role={role} inChat />;
  if (!def.roles?.length) return detail;
  function href(child: AgentRole) {
    const panel = rolePanels(def, child).find(p => hash === tabHash(p, role));
    return "#agent/" + tabHash(panel ?? "Instructions", child).slice(1);
  }
  return (
    <div className={styles.chatLayout}>
      <nav className={styles.group} aria-label="Agent roles">
        <a href="#agent" aria-current={!role ? "page" : undefined}>
          <Bot size={16} aria-hidden /><span>{def.name}</span>
        </a>
        <RoleLinks def={def} selected={role} href={href} />
      </nav>
      <select aria-label="Agent or role" value={role ? href(role) : "#agent"}
        onChange={event => window.location.assign(event.target.value)}>
        <option value="#agent">{def.name}</option>
        {def.roles.map(child => <option key={child.id} value={href(child)}>
          {child.kind === "lead" ? "Lead" : "Specialist"} · {child.name}
        </option>)}
      </select>
      {detail}
    </div>
  );
}

function Detail({
  def,
  defs,
  role,
  hash,
  inChat = false,
}: {
  def: Definition;
  defs: Definition[];
  role?: AgentRole;
  hash: string;
  inChat?: boolean;
}) {
  const prefix = inChat ? "#agent/" : "#";
  const id = useId();
  const model = (role?.model ?? def.model) && (
    <span className={styles.modelInfo} title="Model">
      <Cpu size={14} aria-label="Model" />
      <RoleModel def={def} role={role} />
    </span>
  );
  const workflow = def.kind === "workflow";
  const Icon = role?.kind === "delegate" ? GitBranch : workflow ? Workflow : Bot;
  const linkedAgents = defs.filter((item) => def.agentIds?.includes(item.id));
  const lead = def.roles?.find(item => item.kind === "lead");
  const overview = !!def.channelOnly || !!def.roles?.length || (!workflow && !!linkedAgents.length);
  const behaviors = behaviorsForRole(def, role?.id);
  const [position, remember] = useState<SystemPosition>();
  const hasSystem = behaviors.length || def.schedules?.length || def.concurrency || Object.values(def.phases ?? {}).some(Boolean);
  const tabId = (panel: string) => id + "-" + panel.replaceAll(" ", "-");
  const panels = role
    ? rolePanels(def, role)
    : [
        ...(workflow && def.steps?.length ? ["Steps"] : []),
        ...(overview ? ["Overview"] : []),
        ...(hasSystem ? ["System"] : []),
        ...(def.scheduling && !inChat ? ["Schedules"] : []),
        ...((def.workspace || def.hasResults) && !inChat ? ["Workspace"] : []),
        ...(!overview || def.access?.length ? ["Access"] : []),
        ...(def.entryPoints?.length ? ["Entry points"] : []),
        ...(def.hasProviderTools || def.capabilities?.length ? ["Tools"] : []),
        ...(def.skillBundles?.length || def.skills?.length ? ["Skills"] : []),
        ...(!overview ? ["Instructions"] : []),
        ...(!def.channelOnly ? ["Schemas"] : []),
      ];
  const link = !role && /^#(system|tools)\/([^/]+)$/.exec(hash);
  const panelHash = /^#workspace\/(results|sources)(\/|$)/.test(hash) ? "#workspace" : link ? "#" + link[1] : hash;
  const target = link ? link[2] : undefined;
  const active = panels.find((panel) => tabHash(panel, role) === panelHash) ?? panels[0];
  useEffect(() => {
    const tab = document.getElementById(tabId(active));
    const list = tab?.parentElement;
    if (!tab || !list) return;
    const reveal = () => {
      const rect = tab.getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right)
        list.scrollLeft += rect.left - bounds.left - (bounds.width - rect.width) / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [active, id]);
  function openPanel(panel: string) {
    if (panel === "System") remember(undefined);
    const next = prefix + tabHash(panel, role).slice(1);
    // Keep tab changes and role links on the same native fragment navigation path.
    if (window.location.hash !== next) window.location.replace(next);
    document.getElementById(tabId(panel))?.focus();
  }
  const counts: Record<string, number | undefined> = {
    Tools: def.hasProviderTools ? undefined : toolsForRole(def.capabilities ?? [], role?.id).length,
    Steps: def.steps?.length,
    System: behaviors.length || undefined,
  };
  return (
    <section
      className={styles.detail}
      aria-labelledby={id + "-name"}
    >
      <div className={styles.intro}>
        {role && (
          <a className={styles.parent} href={prefix + "overview"}>
            {def.name} <ChevronRight size={13} aria-hidden="true" />
          </a>
        )}
        <div className={styles.name}>
          <span className={styles.glyph}>
            <Icon size={21} />
          </span>
          <h2 id={id + "-name"}>{role?.name ?? def.name}</h2>
          {role && <span className={styles.activation}>{role.activation}</span>}
          {role && model}
        </div>
        {active !== "Workspace" && <p>{role?.description ?? def.description}</p>}
        {def.catalogNotice && <p role="status">{def.catalogNotice}</p>}
        {!role && active !== "Workspace" && <div className={styles.meta}>
          <span><Tags size={14} />v{def.version}</span>
          <span><Hash size={14} /><code>{def.id}</code></span>
          {def.delegation !== undefined && (
            <span>{def.delegation ? "Can delegate" : "Direct execution"}</span>
          )}
          {model}
        </div>}
      </div>
      <div role="tablist" aria-label="Agent or workflow details" className={styles.tabs}>
        {panels.map((panel, index) => (
          <button
            type="button"
            key={panel}
            role="tab"
            aria-selected={active === panel}
            id={tabId(panel)}
            aria-controls={id + "-panel"}
            tabIndex={active === panel ? 0 : -1}
            onClick={() => openPanel(panel)}
            onKeyDown={(event) => {
              const next = {
                ArrowRight: (index + 1) % panels.length,
                ArrowLeft: (index + panels.length - 1) % panels.length,
                Home: 0,
                End: panels.length - 1,
              }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              openPanel(panels[next]);
            }}
          >
            {panel}
            {counts[panel] !== undefined && <span>{counts[panel]}</span>}
          </button>
        ))}
      </div>
      <div
        key={active}
        className={styles.content}
        role="tabpanel"
        data-workspace={active === "Workspace" || undefined}
        id={id + "-panel"}
        aria-labelledby={tabId(active)}
        tabIndex={0}
      >
        {active === "Workspace" && (def.workspace ? <Documents agent={def.id} fragment={hash}/> : <ChatResults agent={def.id} target={hash.split("/")[2]}/>)}
        {active === "System" && (
          <AgentSystem key={target} target={target} def={def} role={role} prefix={prefix}
            behaviors={behaviors} position={position} remember={remember} />
        )}
        {active === "Access" && <Access def={def} role={role} />}
        {active === "Schedules" && <ScheduledTasks agents={[def]} />}
        {active === "Entry points" && <EntryPoints def={def} />}
        {active === "Skills" && <Skills def={def} role={role} />}
        {active === "Tools" && <Tools key={target} prefix={prefix} target={target} def={def} role={role} />}
        {active === "Instructions" && role && (
          <div className={styles.reading}>
            <p className={styles.compactPurpose}>{role.description}</p>
            {!!behaviors.length && <SystemLink behaviors={behaviors} open={() => openPanel("System")} />}
            <RoleInstructions role={role} />
            {role.kind === "delegate" && lead && !panels.includes("Tools") &&
              toolsForRole(def.capabilities ?? [], lead.id).length > 0 && (
                <a href={prefix + tabHash("Tools",lead).slice(1)}>View tools used by {lead.name}</a>
              )}
          </div>
        )}
        {(active === "Overview" || (active === "Instructions" && !role)) && (
          <div className={styles.reading}>
            <p className={styles.compactPurpose}>{def.description}</p>
            {!!hasSystem && <SystemLink behaviors={behaviors} open={() => openPanel("System")} />}
            {overview && <div className={styles.roleLinks}>
              {def.dashboardChat && <a href={inChat ? "#conversation" : "/chat/" + encodeURIComponent(def.id)}>{inChat ? "Conversation" : "Start a chat"}</a>}
              {def.hasResults && <a href={inChat ? "#results" : "#workspace/results"}>{def.workspaceSchedules ? "Shared work" : "View results"}</a>}
              {def.scheduling && <a href="#schedules">View schedules</a>}
              {def.hasProviderTools && <a href={prefix + "tools"}>Tools and connections</a>}
            </div>}
            {def.instructions ? (
              overview ? <details className={styles.prompt}>
                <summary>Agent instructions</summary>
                <Markdown text={def.instructions} />
              </details> : <section>
                <h3>Instructions</h3>
                <Markdown text={def.instructions} />
              </section>
            ) : (
              !overview && (
                <p>
                  {def.instructions === ""
                    ? "No instructions configured."
                    : "Instruction text is unavailable for this agent."}
                </p>
              )
            )}
            {def.channelOnly && (
              <section>
                <h3>Try a message</h3>
                <div className={styles.examples}>
                  {def.channelOnly.examples.map((text, i) => (
                    <div key={text}>
                      <span>{text}</span>
                      <CopyButton text={text} label={"Copy message " + (i + 1)} />
                    </div>
                  ))}
                </div>
              </section>
            )}
            {!inChat && !!def.roles?.length && (
              <section>
                <h3>Roles</h3>
                <div className={styles.roleLinks}>
                  {def.roles.map((item) => (
                    <a key={item.id} href={prefix + tabHash("Instructions", item).slice(1)}>
                      <span>
                        {item.name}
                        {(item.model ?? def.model) && <small className={styles.model}>{item.model ?? def.model}</small>}
                      </span>
                      <small>{item.activation}</small>
                      <ChevronRight size={14} aria-hidden="true" />
                    </a>
                  ))}
                </div>
                {!def.channelOnly && <p className={styles.caption}>
                  Open a run’s <strong>Execution</strong> tab to see who took part.
                </p>}
              </section>
            )}
            {!workflow && !!linkedAgents.length && (
              <section>
                <h3>Registered subagents</h3>
                <div className={styles.agentLinks}>
                  {linkedAgents.map((agent) => (
                    <Link key={agent.id} href={definitionHref(agent.id)}>
                      <Bot size={15} />
                      {agent.name}
                      <ChevronRight size={13} />
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {def.publicInstructions && (
              <section>
                <h3>Agent instructions</h3>
                <Markdown text={def.publicInstructions} />
              </section>
            )}
            {!workflow && def.steps?.length ? (
              <section>
                <h3>Execution steps</h3>
                <Steps steps={def.steps} />
              </section>
            ) : null}
          </div>
        )}
        {active === "Steps" && (
          <div className={styles.reading}>
            <section>
              <h3>Workflow steps</h3>
              <Steps steps={def.steps ?? []} />
            </section>
            {!!linkedAgents.length && (
              <section>
                <h3>Agents in this workflow</h3>
                <div className={styles.agentLinks}>
                  {linkedAgents.map((agent) => (
                    <Link key={agent.id} href={definitionHref(agent.id)}>
                      <Bot size={15} />
                      {agent.name}
                      <ChevronRight size={13} />
                    </Link>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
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
    return definitionHref(item.id) + tabHash(panel || "Instructions", child);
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
          key={JSON.stringify([def.id, role?.id])}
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
