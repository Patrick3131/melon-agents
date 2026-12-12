"use client";

import type { Definition, ToolCatalog } from "@melon/agent-contract";
import {
  Bot,
  Braces,
  Check,
  ChevronRight,
  Copy,
  Cpu,
  Hash,
  Search,
  Tags,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { api } from "../lib/api";
import { Markdown } from "./markdown";
import styles from "./definition-detail.module.css";

function JsonPanel({ label, value }: { label: string; value: unknown }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const json = JSON.stringify(value, null, 2);
  return (
    <div className={styles.codePanel}>
      <div className={styles.codeHead}>
        <span>
          <Braces size={15} />
          {label}
        </span>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(json);
              setCopyState("copied");
            } catch {
              setCopyState("failed");
            }
          }}
        >
          {copyState === "copied" ? <Check size={13} /> : <Copy size={13} />}
          <span aria-live="polite">
            {copyState === "copied"
              ? "Copied"
              : copyState === "failed"
                ? "Retry copy"
                : "Copy"}
          </span>
        </button>
      </div>
      <pre tabIndex={0} aria-label={label + " JSON"}>
        <code>{json}</code>
      </pre>
    </div>
  );
}

function Tools({ def }: { def: Definition }) {
  const [catalog, setCatalog] = useState<ToolCatalog>();
  useEffect(() => {
    if (!def.hasProviderTools) return;
    const controller = new AbortController();
    api<ToolCatalog>("catalog/" + encodeURIComponent(def.id) + "/tools", { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setCatalog(result); })
      .catch(() => {
        if (!controller.signal.aborted) setCatalog({
          tools: def.capabilities ?? [], notices: ["Could not load provider tool schemas."],
        });
      });
    return () => controller.abort();
  }, [def.id, def.hasProviderTools]);
  const tools = catalog?.tools ?? def.capabilities ?? [];
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const visible = tools.filter((tool) =>
    (tool.name + " " + tool.description)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const selected = visible.find((tool) => tool.name === name) ?? visible[0];
  return (
    <div className={styles.tools}>
      <div className={styles.toolPicker}>
        {def.hasProviderTools && !catalog && <p role="status">Loading provider tools…</p>}
        {catalog?.notices.map((notice) => <p key={notice} className={styles.note}>{notice}</p>)}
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
              {tool.name}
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
                {tool.name}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
      {selected ? (
        <section className={styles.toolDetail} aria-label="Tool details">
          <h3>{selected.name}</h3>
          <p>{selected.description}</p>
          {selected.schema ? (
            <JsonPanel
              key={selected.name}
              label="Input schema"
              value={selected.schema}
            />
          ) : (
            <p className={styles.note}>
              No input schema published for this tool.
            </p>
          )}
        </section>
      ) : (
        <div className={styles.noMatch}>
          <p role="status">No matching tools.</p>
          <button type="button" onClick={() => setQuery("")}>
            Clear filter
          </button>
        </div>
      )}
    </div>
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
      <div
        className={styles.docSelect}
        role="group"
        aria-label="Schema and example"
      >
        {(Object.keys(documents) as (keyof typeof documents)[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={doc === key}
            onClick={() => setDoc(key)}
          >
            {key}
          </button>
        ))}
      </div>
      <JsonPanel key={doc} label={doc} value={documents[doc]} />
    </div>
  );
}

function definitionHref(id: string) {
  return "/agents/" + encodeURIComponent(id);
}

function Detail({ def, defs }: { def: Definition; defs: Definition[] }) {
  const id = useId();
  const workflow = def.kind === "workflow";
  const Icon = workflow ? Workflow : Bot;
  const linkedAgents = defs.filter((item) => def.agentIds?.includes(item.id));
  const panels = [
    ...(workflow && def.steps?.length ? ["Steps"] : []),
    ...(def.hasProviderTools || def.capabilities?.length ? ["Tools"] : []),
    "Instructions",
    "Access",
    "Schemas",
  ];
  const [tab, setTab] = useState(panels[0]);
  useEffect(() => {
    if (window.location.hash === "#access") setTab("Access");
  }, [def.id]);
  const active = panels.includes(tab) ? tab : panels[0];
  const counts: Record<string, number | undefined> = {
    Tools: def.hasProviderTools ? undefined : def.capabilities?.length,
    Steps: def.steps?.length,
  };
  return (
    <section className={styles.detail} aria-labelledby={id + "-name"}>
      <div className={styles.intro}>
        <div className={styles.name}>
          <span className={styles.glyph}>
            <Icon size={21} />
          </span>
          <h2 id={id + "-name"}>{def.name}</h2>
        </div>
        <p>{def.description}</p>
        <div className={styles.meta}>
          <span>
            <Tags size={14} />v{def.version}
          </span>
          <span>
            <Hash size={14} />
            <code>{def.id}</code>
          </span>
          {def.model && (
            <span>
              <Cpu size={14} />
              Model · {def.model}
            </span>
          )}
        </div>
      </div>
      <div
        role="tablist"
        aria-label="Agent or workflow details"
        className={styles.tabs}
      >
        {panels.map((panel, index) => (
          <button
            type="button"
            key={panel}
            role="tab"
            aria-selected={active === panel}
            id={id + "-" + panel}
            aria-controls={id + "-panel"}
            tabIndex={active === panel ? 0 : -1}
            onClick={() => setTab(panel)}
            onKeyDown={(event) => {
              const next = {
                ArrowRight: (index + 1) % panels.length,
                ArrowLeft: (index + panels.length - 1) % panels.length,
                Home: 0,
                End: panels.length - 1,
              }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              setTab(panels[next]);
              document.getElementById(id + "-" + panels[next])?.focus();
            }}
          >
            {panel}
            {counts[panel] !== undefined && <span>{counts[panel]}</span>}
          </button>
        ))}
      </div>
      <div
        className={styles.content}
        role="tabpanel"
        id={id + "-panel"}
        aria-labelledby={id + "-" + active}
        tabIndex={0}
      >
        {active === "Access" && <div className={styles.reading}>
          {!def.access ? <p>This installation has not reported access for this agent.</p> :
            def.access.map((row,i)=><section key={i}><h3>{row.resource}</h3>
              <p>{row.actor} · {row.actions}</p><p>{row.scope}</p><small>{row.status}</small></section>)}
        </div>}
        {active === "Tools" && <Tools def={def} />}
        {active === "Instructions" && (
          <div className={styles.reading}>
            {def.instructions ? (
              <section>
                <h3>Instructions</h3>
                <Markdown text={def.instructions}/>
              </section>
            ) : <p>{def.instructions === "" ? "No instructions configured." : "Instruction text is unavailable for this agent."}</p>}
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

export function Definitions({
  defs,
  selected,
}: {
  defs: Definition[];
  selected?: string;
}) {
  const router = useRouter();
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
  if (!defs.length)
    return <p className={styles.empty}>No agents or workflows registered.</p>;
  return (
    <div className={styles.layout}>
      <div className={styles.mobilePicker}>
        <label htmlFor="catalog-picker">Agent or workflow</label>
        <select
          id="catalog-picker"
          value={def?.id ?? ""}
          onChange={(e) => router.push(definitionHref(e.target.value))}
        >
          {!def && (
            <option disabled value="">
              Choose a definition
            </option>
          )}
          {groups.map(({ name, items }) => (
            <optgroup key={name} label={name}>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <div
        role="navigation"
        aria-label="Agents catalog"
        className={styles.catalog}
      >
        {groups.map(({ name, icon: Icon, items }) => (
          <section key={name} className={styles.group}>
            <h2>
              {name}
              <span>{items.length}</span>
            </h2>
            {items.map((item) => (
              <Link
                key={item.id}
                href={definitionHref(item.id)}
                aria-current={item.id === def?.id ? "page" : undefined}
              >
                <Icon size={16} />
                <span>{item.name}{item.model && <small className={styles.model}>{item.model}</small>}</span>
                <ChevronRight size={14} />
              </Link>
            ))}
            {!items.length && (
              <p className={styles.note}>No {name.toLowerCase()} registered.</p>
            )}
          </section>
        ))}
      </div>
      {def ? (
        <Detail key={def.id} def={def} defs={defs} />
      ) : (
        <div className={styles.empty}>
          <h2>Agent or workflow unavailable</h2>
          <p>Choose another definition from the catalog.</p>
        </div>
      )}
    </div>
  );
}
