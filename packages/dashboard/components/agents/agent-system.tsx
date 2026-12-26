import type { AgentBehavior, AgentRole, Definition } from "@melon/agent-contract";
import { ChevronRight, Search, Workflow } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "../markdown";
import { tabHash } from "./agent-roles";
import styles from "./agent-system.module.css";

const kinds = {
  script: "Script", check: "Check", hook: "Hook", automation: "Automation",
  integration: "Integration", storage: "Storage", handoff: "Handoff",
};

function groups(behaviors: AgentBehavior[]) {
  return [...new Set(behaviors.map(item => item.kind))].map(kind => {
    const count = behaviors.filter(item => item.kind === kind).length;
    const label = (kind === "storage" ? "Data store" : kinds[kind]) + (count === 1 ? "" : "s");
    return { kind, count, label };
  });
}

export function SystemLink({ behaviors, open }: { behaviors: AgentBehavior[]; open: () => void }) {
  const labels = groups(behaviors).map(group => group.count + " " + group.label.toLowerCase());
  return (
    <button className={styles.link} type="button" onClick={open}>
      <Workflow size={16} aria-hidden />
      <span>How it works</span>
      <small>{labels.join(" · ") || "Execution settings"}</small>
      <ChevronRight size={16} aria-hidden />
    </button>
  );
}

function Execution({ def }: { def: Definition }) {
  const phases = [def.phases?.prepare, def.phases?.run, def.phases?.finish].filter(Boolean);
  const channels = def.entryPoints?.map(point =>
    point.internalTool ? point.channel + " (" + point.internalTool.name + ")" : point.channel
  ) ?? (def.channelOnly ? [def.channelOnly.channel] : []);
  if (def.dashboardChat && !channels.some(channel => channel.includes("Dashboard"))) channels.push("Dashboard");
  if (!channels.length && !phases.length && !def.concurrency && !def.schedules?.length) return null;
  return (
    <dl className={styles.execution}>
      {!!channels.length && <div><dt>Starts from</dt><dd>{channels.join(" · ")}</dd></div>}
      {!!phases.length && <div><dt>Run phases</dt><dd>{phases.join(" → ")}</dd></div>}
      {!!def.concurrency && <div><dt>Concurrency</dt><dd>{def.concurrency}</dd></div>}
      {def.schedules?.map(schedule => (
        <div key={schedule.name}>
          <dt>Runtime schedule</dt>
          <dd>{schedule.name} · <code>{schedule.cron}</code> {schedule.timezone}</dd>
        </div>
      ))}
    </dl>
  );
}

export type SystemPosition = { query: string; kind?: AgentBehavior["kind"]; item: string };

export function AgentSystem({ def, role, prefix, behaviors, target, position, remember }: {
  position?: SystemPosition;
  remember: (position: SystemPosition) => void;
  def: Definition;
  role?: AgentRole;
  prefix: string;
  behaviors: AgentBehavior[];
  target?: string;
}) {
  // Returning from a tool restores its source. Explicit behavior links take precedence.
  const [previous] = useState(target ? undefined : position);
  const selected = target ?? previous?.item;
  const [query, setQuery] = useState(previous?.query ?? "");
  const [kind, setKind] = useState(previous?.kind);
  const filters = groups(behaviors);
  const focus = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected && focus.current) {
      focus.current.focus({ preventScroll: true });
      focus.current.scrollIntoView({ block: "nearest" });
    }
  }, [selected]);
  const all = def.behaviors ?? [];
  const visible = behaviors.filter(item => (!kind || item.kind === kind) && [
    item.name, item.kind, item.trigger, item.description, item.source, item.skill, item.instructions, ...(item.tools ?? []),
    ...(item.roleIds?.map(id => def.roles?.find(r => r.id === id)?.name ?? id) ?? []),
  ].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className={styles.system}>
      {!role && def.workspaceSchedules && <p>Runs independently in {def.workspaceSchedules.audience}. <a href="#schedules">View schedules</a></p>}
      {!!behaviors.length && <>
        <div className={styles.heading}>
          <h3>How it works</h3>
          <label>
            <Search size={14} aria-hidden />
            <input type="search" aria-label="Filter behaviors" placeholder="Filter by check, role, file…"
              value={query} onChange={event => setQuery(event.target.value)} />
          </label>
        </div>
        {filters.length > 1 && <div role="group" aria-label="Behavior type" className={styles.filters}>
          <button type="button" aria-pressed={!kind} onClick={() => setKind(undefined)}>All {behaviors.length}</button>
          {filters.map(group =>
            <button type="button" key={group.kind} aria-pressed={kind === group.kind} onClick={() => setKind(group.kind)}>
              {group.label} {group.count}
            </button>
          )}
        </div>}
        {role && <a href={prefix + "system"}>View the full system for {def.name}</a>}
        {!visible.length && <p role="status">No matching behaviors. <button type="button" onClick={() => { setQuery(""); setKind(undefined); }}>Clear filter</button></p>}
        {visible.map(item => {
          const rememberSource = () => remember({ query, kind, item: encodeURIComponent(item.id) });
          const tools = item.tools?.flatMap(name => {
            const matches = def.capabilities?.filter(t => t.name.split("__").at(-1) === name);
            const tool = matches?.length === 1 ? matches[0] : undefined;
            if (role && !tool?.roleIds?.includes(role.id)) return [];
            return [tool
              ? <a key={name} href={prefix + "tools/" + encodeURIComponent(tool.name)}
                  onClick={rememberSource}><code>{name}</code></a>
              : <code key={name}>{name} (unlisted)</code>];
          });
          const linked = all.filter(other => item.related?.includes(other.id) || other.related?.includes(item.id));
          const bundle = def.skillBundles?.find(skill => skill.name === item.skill);
          const file = bundle && Object.hasOwn(bundle.files, item.source) ? bundle.files[item.source] : undefined;
          const current = selected === encodeURIComponent(item.id);
          return (
            <article key={item.id} tabIndex={-1} aria-label={item.name} ref={current ? focus : undefined}>
              <span className={styles.kind}>{kinds[item.kind]}</span>
              <div>
                <h4>{item.name}</h4>
                <p className={styles.trigger}>{item.trigger}</p>
                <p>{item.description}</p>
                {item.kind === "integration" && def.hasProviderTools && !tools?.length &&
                  <a href={prefix + tabHash("Tools", role).slice(1)} onClick={rememberSource}>View tools and connections</a>}
                <details open={current || undefined}>
                  <summary>View details</summary>
                <dl>
                  {!!item.roleIds?.length && <div><dt>Roles</dt><dd>{item.roleIds.map(id => {
                    const actor = def.roles?.find(r => r.id === id);
                    return actor ? <a key={id} href={prefix + tabHash("Instructions", actor).slice(1)}>{actor.name}</a>
                      : <code key={id}>{id}</code>;
                  })}</dd></div>}
                  {!!tools?.length && <div><dt>Tools</dt><dd>{tools}</dd></div>}
                  {!!linked.length && <div><dt>Related</dt><dd>{linked.map(other =>
                    <a key={other.id} href={prefix + "system/" + encodeURIComponent(other.id)}>{other.name}</a>
                  )}</dd></div>}
                  <div><dt>Source</dt><dd><code>{item.source}</code></dd></div>
                  {bundle && <div><dt>Skill</dt><dd><a href={prefix + tabHash("Skills", role).slice(1)}>{bundle.name}</a></dd></div>}
                </dl>
                {item.instructions && <details>
                  <summary>View instructions</summary>
                  <Markdown text={item.instructions} />
                </details>}
                {file !== undefined && (
                  <details>
                    <summary>View script</summary>
                    <pre tabIndex={0} aria-label={item.source}><code>{file}</code></pre>
                  </details>
                )}
                </details>
              </div>
            </article>
          );
        })}
      </>}
      {!role && <details open={!behaviors.length}><summary>Runtime settings</summary><Execution def={def} /></details>}
    </div>
  );
}
