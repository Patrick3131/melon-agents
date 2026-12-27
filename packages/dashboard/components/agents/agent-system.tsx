import type { AgentBehavior, AgentRole, Definition } from "@melon/agent-contract";
import { Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Markdown } from "../markdown";
import { scopedPath } from "../../lib/teams";
import { offersSchedules } from "../../lib/schedules";
import { actionLabels, skillsForRole, tabHash, toolKey, toolsForRole } from "./agent-roles";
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

export function AgentSystem({ def, role, team, roleHref, behaviors, target }: {
  def: Definition;
  role?: AgentRole;
  team?: string;
  roleHref: (actor: AgentRole) => string;
  behaviors: AgentBehavior[];
  target?: string;
}) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<AgentBehavior["kind"]>();
  const root = !role || role.kind === "lead";
  const filters = groups(behaviors);
  const bundles = skillsForRole(def, role?.id);
  const published = toolsForRole(def.capabilities ?? [], role?.id);
  const actionLabel = actionLabels(published, def.roles);
  const visible = behaviors.filter(item => (!kind || item.kind === kind) && [
    item.name, item.kind, item.trigger, item.description, item.source, item.skill, item.instructions, ...(item.tools ?? []),
    ...(item.roleIds?.map(id => def.roles?.find(r => r.id === id)?.name ?? id) ?? []),
  ].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className={styles.system}>
      {root && offersSchedules(def) && <p>
        {def.workspaceSchedules && "Runs independently in " + def.workspaceSchedules.audience + ". "}
        <Link prefetch={false} href={scopedPath("/schedules", team, { agent: def.id })}>View schedules</Link>
      </p>}
      {!!behaviors.length && <>
        <div className={styles.heading}>
          <h3>Behaviors</h3>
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
        {!visible.length && <p role="status">No matching behaviors. <button type="button" onClick={() => { setQuery(""); setKind(undefined); }}>Clear filter</button></p>}
        {visible.map(item => {
          const tools = item.tools?.flatMap(name => {
            const tool = published.find(t => toolKey(t) === name);
            if (!tool && role) return [];
            return [tool
              ? <a key={name} href={tabHash("Tools", role) + "/" + encodeURIComponent(name)}>{actionLabel(tool)}</a>
              : <code key={name}>{name} (unlisted)</code>];
          });
          const linked = behaviors.filter(other => item.related?.includes(other.id) || other.related?.includes(item.id));
          const bundle = bundles.find(skill => skill.name === item.skill);
          const file = bundle && Object.hasOwn(bundle.files, item.source) ? bundle.files[item.source] : undefined;
          const current = target === encodeURIComponent(item.id);
          return (
            <article key={item.id} tabIndex={-1} aria-label={item.name} data-target={current || undefined}>
              <span className={styles.kind}>{kinds[item.kind]}</span>
              <div>
                <h4>{item.name}</h4>
                <p className={styles.trigger}>{item.trigger}</p>
                <p>{item.description}</p>
                {item.kind === "integration" && def.hasProviderTools && !tools?.length &&
                  <a href={tabHash("Connections", role)}>View connections</a>}
                <details open={current || undefined}>
                  <summary>View details</summary>
                <dl>
                  {!!item.roleIds?.length && <div><dt>Roles</dt><dd>{item.roleIds.map(id => {
                    const actor = def.roles?.find(r => r.id === id);
                    return actor ? <Link key={id} prefetch={false} href={roleHref(actor)}>{actor.name}</Link>
                      : <code key={id}>{id}</code>;
                  })}</dd></div>}
                  {!!tools?.length && <div><dt>Tools</dt><dd>{tools}</dd></div>}
                  {!!linked.length && <div><dt>Related</dt><dd>{linked.map(other =>
                    <a key={other.id} href={tabHash("How it works", role) + "/" + encodeURIComponent(other.id)}>{other.name}</a>
                  )}</dd></div>}
                  <div><dt>Source</dt><dd><code>{item.source}</code></dd></div>
                  {bundle && <div><dt>Skill</dt><dd><a href={tabHash("Skills", role) + "/" + encodeURIComponent(bundle.name)}>{bundle.name}</a></dd></div>}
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
      {root && <Execution def={def} />}
    </div>
  );
}
