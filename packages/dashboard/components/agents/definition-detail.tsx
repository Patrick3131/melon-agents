"use client";

import type { AgentRole, AgentStatus, Definition, ToolCatalog } from "@melon/agent-contract";
import {
  Bot,
  Braces,
  Check,
  Clock3,
  ExternalLink,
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
import { Documents, WorkspaceSummary } from "../workspace/documents";
import { Markdown } from "../markdown";
import { ToolInputs, RoleInstructions, rolePanels, selectedRole, tabHash, toolLabel, toolsForRole } from "./agent-roles";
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

function Tools({ def, role }: { def: Definition; role?: AgentRole }) {
  const [catalog, setCatalog] = useState<ToolCatalog>();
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
            notices: ["Could not load provider tool schemas."],
          });
      });
    return () => controller.abort();
  }, [def.id, def.hasProviderTools]);
  const tools = toolsForRole(catalog?.tools ?? def.capabilities ?? [], role?.id);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const visible = tools.filter((tool) =>
    (tool.name + " " + tool.description).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selected = visible.find((tool) => tool.name === name) ?? visible[0];
  const callers = def.roles?.filter((item) => selected?.roleIds?.includes(item.id));
  return (
    <div className={styles.tools}>
      <div className={styles.toolPicker}>
        {def.hasProviderTools && !catalog && <p role="status">Loading provider tools…</p>}
        {catalog?.notices.map((notice) => (
          <p key={notice} className={styles.note}>
            {notice}
          </p>
        ))}
        <select
          className={styles.mobileTool}
          aria-label="Select tool"
          value={selected?.name ?? ""}
          onChange={(event) => {
            setQuery("");
            setName(event.target.value);
          }}
        >
          {!selected && (
            <option value="" disabled>
              Choose a tool
            </option>
          )}
          {tools.map((tool) => (
            <option key={tool.name} value={tool.name}>
              {toolLabel(tool.name, tools)}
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
                {toolLabel(tool.name, tools)}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
      {selected ? (
        <section key={selected.name} className={styles.toolDetail} aria-label="Tool details" tabIndex={0}>
          <h3>{toolLabel(selected.name, tools)}</h3>
          <div className={styles.toolMeta}>
            {selected.name.includes("__") && <code>{selected.name}</code>}
            {selected.conditional && <span title="Availability depends on the session and caller">Conditional</span>}
          </div>
          <h4>Tool description</h4>
          <p>{selected.description}</p>
          {!!callers?.length && (
            <div className={styles.callers}>
              Instructions
              {(role ? [role] : callers).map((caller) => (
                <a key={caller.id} href={tabHash("Instructions", caller)}>
                  {caller.name} <ChevronRight size={13} aria-hidden />
                </a>
              ))}
            </div>
          )}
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
            {query ? "No matching tools." : "No tools published for this selection."}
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

function scheduleLabel(cron: string) {
  const daily = /^(\d+) (\d+) \* \* (\*|1-5|[0-6])$/.exec(cron);
  const days = daily?.[3];
  const label = days === "*" ? "Daily" : days === "1-5" ? "Weekdays" :
    ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][Number(days)];
  return daily ? label + " at " + daily[2].padStart(2, "0") + ":" + daily[1].padStart(2, "0") : cron;
}

function LiveStatus({ id }: { id: string }) {
  const [status, setStatus] = useState<AgentStatus>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let controller: AbortController;
    function refresh() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      api<AgentStatus>("catalog/" + encodeURIComponent(id) + "/status", { signal })
        .then(data => {
          if (signal.aborted) return;
          setStatus(data);
          setFailed(false);
        })
        .catch(() => { if (!signal.aborted) setFailed(true); });
    }
    refresh();
    window.addEventListener("focus", refresh);
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      clearInterval(timer);
    };
  }, [id]);
  return (
    <section>
      {failed && <p role="status">Couldn’t refresh status. Reload to retry.</p>}
      {!status && !failed && <p role="status">Loading status…</p>}
      {status && <>
        <h3 className={styles.statusHeading}>
          {status.title} ({status.items.length})
          <span>{status.state}</span>
        </h3>
        {status.items.map(item => (
          <a key={item.description + ":" + item.href} href={item.href} target="_blank" rel="noreferrer" className={styles.statusItem}>
            {item.label}<small>{item.description}</small><ExternalLink size={14} aria-hidden />
          </a>
        ))}
        {status.schedules && <>
          <h3>Schedule</h3>
          {!status.schedules.length && <p className={styles.caption}>No recurring checks scheduled</p>}
          {status.schedules.map(({ name, cron, timezone, next, last }) => {
            const format = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" });
            return <div key={name}>
              <div className={styles.schedule} title={cron}>
                {scheduleLabel(cron)} · {timezone}
              </div>
              <p className={styles.caption}>{name} · {next === null ? "Paused" : "Next check " + format.format(next)}
                {last ? " · Last check " + format.format(last) : " · No checks yet"}</p>
            </div>;
          })}
        </>}
        {status.detail && <p className={styles.caption}>{status.detail}</p>}
      </>}
    </section>
  );
}

function Detail({
  def,
  defs,
  role,
  hash,
}: {
  def: Definition;
  defs: Definition[];
  role?: AgentRole;
  hash: string;
}) {
  const id = useId();
  const workflow = def.kind === "workflow";
  const Icon = role?.kind === "delegate" ? GitBranch : workflow ? Workflow : Bot;
  const linkedAgents = defs.filter((item) => def.agentIds?.includes(item.id));
  const lead = def.roles?.find(item => item.kind === "lead");
  const overview = !!def.channelOnly || !!def.roles?.length || (!workflow && !!linkedAgents.length);
  const tabId = (panel: string) => id + "-" + panel.replaceAll(" ", "-");
  const panels = role
    ? rolePanels(def, role)
    : [
        ...(workflow && def.steps?.length ? ["Steps"] : []),
        ...(overview ? ["Overview"] : []),
        ...(def.workspace ? ["Workspace"] : []),
        ...(def.entryPoints?.length ? ["Entry points"] : []),
        ...(def.hasProviderTools || def.capabilities?.length ? ["Tools"] : []),
        ...(!overview ? ["Instructions"] : []),
        ...(!overview || def.access?.length ? ["Access"] : []),
        ...(!def.channelOnly ? ["Schemas"] : []),
      ];
  const active = panels.find((panel) => tabHash(panel, role) === hash) ?? panels[0];
  function openPanel(panel: string) {
    const next = tabHash(panel, role);
    // Keep tab changes and role links on the same native fragment navigation path.
    if (window.location.hash !== next) window.location.replace(next);
    document.getElementById(tabId(panel))?.focus();
  }
  const counts: Record<string, number | undefined> = {
    Tools: def.hasProviderTools ? undefined : toolsForRole(def.capabilities ?? [], role?.id).length,
    Steps: def.steps?.length,
  };
  return (
    <section
      className={styles.detail}
      data-pinned={active === "Workspace" || active === "Instructions" || undefined}
      aria-labelledby={id + "-name"}
    >
      <div className={styles.intro}>
        {role && (
          <a className={styles.parent} href={definitionHref(def.id) + "#overview"}>
            {def.name} <ChevronRight size={13} aria-hidden="true" />
          </a>
        )}
        <div className={styles.name}>
          <span className={styles.glyph}>
            <Icon size={21} />
          </span>
          <h2 id={id + "-name"}>{role?.name ?? def.name}</h2>
          {role && <span className={styles.activation}>{role.activation}</span>}
        </div>
        <p>{role?.description ?? def.description}</p>
        {def.catalogNotice && <p role="status">{def.catalogNotice}</p>}
        {!role && (
          <div className={styles.meta}>
            <span>
              <Tags size={14} />v{def.version}
            </span>
            <span>
              <Hash size={14} />
              <code>{def.id}</code>
            </span>
            {def.delegation !== undefined && (
              <span>{def.delegation ? "Can delegate" : "Direct execution"}</span>
            )}
            {def.model && (
              <span>
                <Cpu size={14} />
                Model · {def.model}
              </span>
            )}
          </div>
        )}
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
        {active === "Workspace" && <Documents agent={def.id}/>}
        {active === "Access" && (
          <div className={styles.reading}>
            {!def.access ? (
              <p>This installation has not reported access for this agent.</p>
            ) : (
              def.access.map((row, i) => (
                <section key={i}>
                  <h3>{row.resource}</h3>
                  <p>
                    {row.actor} · {row.actions}
                  </p>
                  <p>{row.scope}</p>
                  <small>{row.status}</small>
                </section>
              ))
            )}
          </div>
        )}
        {active === "Entry points" && <EntryPoints def={def} />}
        {active === "Tools" && <Tools def={def} role={role} />}
        {active === "Instructions" && role && (
          <div className={styles.reading}>
            <RoleInstructions role={role} />
            {role.kind === "delegate" && lead && !panels.includes("Tools") &&
              toolsForRole(def.capabilities ?? [], lead.id).length > 0 && (
                <a href={tabHash("Tools",lead)}>View tools used by {lead.name}</a>
              )}
          </div>
        )}
        {(active === "Overview" || (active === "Instructions" && !role)) && (
          <div className={styles.reading}>
            {def.channelOnly && def.workspace && <WorkspaceSummary key={"workspace-" + def.id} agent={def.id} />}
            {def.hasStatus && <LiveStatus key={def.id} id={def.id} />}
            {!!def.schedules?.length && (
              <section>
                <h3>Schedule</h3>
                {def.schedules.map(({ name, cron, timezone }) => (
                  <div key={name} className={styles.schedule} title={cron}>
                    <Clock3 size={15} aria-hidden />
                    {def.schedules!.length > 1 && <span>{name}</span>}
                    {scheduleLabel(cron)}
                    {timezone && <small>{timezone}</small>}
                  </div>
                ))}
              </section>
            )}
            {def.instructions ? (
              <section>
                <h3>{def.channelOnly ? "Start in " + def.channelOnly.channel : overview ? "How to use" : "Instructions"}</h3>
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
            {!!def.roles?.length && (
              <section>
                <h3>Roles</h3>
                <div className={styles.roleLinks}>
                  {def.roles.map((item) => (
                    <a key={item.id} href={definitionHref(def.id) + tabHash("Instructions", item)}>
                      <span>{item.name}</span>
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
            {def.skills?.length ? (
              <section>
                <h3>Skills</h3>
                <ul>
                  {def.skills.map((skill) => (
                    <li key={skill}>{skill}</li>
                  ))}
                </ul>
              </section>
            ) : null}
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

export function Definitions({ defs, selected }: { defs: Definition[]; selected?: string }) {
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
    const tools =
      role &&
      item === def &&
      hash === tabHash("Tools", role) &&
      rolePanels(item, child).includes("Tools");
    return definitionHref(item.id) + tabHash(tools ? "Tools" : "Instructions", child);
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
                        <ul aria-label={item.name + " roles"} className={styles.roles}>
                          {item.roles?.map((child) => {
                            const RoleIcon = child.kind === "delegate" ? GitBranch : Bot;
                            return (
                              <li key={child.id}>
                                <a
                                  href={roleHref(item, child)}
                                  aria-current={child === role ? "page" : undefined}
                                >
                                  <RoleIcon size={15} aria-hidden="true" />
                                  <span>{child.name}</span>
                                </a>
                              </li>
                            );
                          })}
                        </ul>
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
