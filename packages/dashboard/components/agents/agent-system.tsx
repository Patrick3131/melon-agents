import { alphabetical } from "../../lib/alphabetical";
import type { AgentBehavior, AgentRole, Definition } from "@melon/agent-contract";
import Link from "next/link";
import type { ReactNode } from "react";
import { Markdown } from "../markdown";
import { scopedPath } from "../../lib/teams";
import { offersSchedules } from "../../lib/schedules";
import { actionLabels, skillsForRole, tabHash, toolKey, toolsForRole } from "./agent-roles";
import { Inspector, type InspectorProps } from "./inspector";
import styles from "./agent-system.module.css";

const groups = {
  script: "Scripts", check: "Checks", hook: "Hooks", automation: "Automations",
  integration: "Integrations", storage: "Storage", handoff: "Handoffs",
};

function Execution({ def, team }: { def: Definition; team?: string }) {
  const phases = [def.phases?.prepare, def.phases?.run, def.phases?.finish].filter(Boolean);
  return (
    <div className={styles.system}>
      {offersSchedules(def) && <p>
        {def.workspaceSchedules && "Runs independently in " + def.workspaceSchedules.audience + ". "}
        <Link prefetch={false} href={scopedPath("/schedules", team, { agent: def.id })}>View schedules</Link>
      </p>}
      <dl>
        {!!phases.length && <div><dt>Run phases</dt><dd>{phases.join(" → ")}</dd></div>}
        {!!def.concurrency && <div><dt>Concurrency</dt><dd>{def.concurrency}</dd></div>}
        {def.schedules?.map(schedule => (
          <div key={schedule.name}>
            <dt>Schedule</dt>
            <dd>{schedule.name} · <code>{schedule.cron}</code> {schedule.timezone}</dd>
          </div>
        ))}
      </dl>
      {!!def.steps?.length && <section>
        <h3>{def.kind === "workflow" ? "Workflow steps" : "Execution steps"}</h3>
        <ol>{def.steps.map((step, i) => <li key={i}>{step}</li>)}</ol>
      </section>}
    </div>
  );
}

export function AgentSystem({ def, role, team, roleHref, behaviors, metadata, channels, schemas, ...reader }: InspectorProps & {
  def: Definition;
  role?: AgentRole;
  team?: string;
  roleHref: (actor: AgentRole) => string;
  behaviors: AgentBehavior[];
  metadata: ReactNode;
  channels?: ReactNode;
  schemas: ReactNode;
}) {
  const root = !role || role.kind === "lead";
  const bundles = skillsForRole(def, role?.id);
  const published = toolsForRole(def.capabilities ?? [], role?.id);
  const actionLabel = actionLabels(published, def.roles);
  const names = new Map(published.map(tool => [toolKey(tool), actionLabel(tool)]));
  function details(item: AgentBehavior) {
    const tools = item.tools?.slice().sort((a,b) => alphabetical(names.get(a) ?? a, names.get(b) ?? b)).flatMap(name => {
      const tool = names.get(name);
      if (!tool && role) return [];
      return [tool
        ? <a key={name} href={tabHash("Tools", role) + "/" + encodeURIComponent(name)}>{tool}</a>
        : <code key={name}>{name} (unlisted)</code>];
    });
    const linked = behaviors.filter(other => item.related?.includes(other.id) || other.related?.includes(item.id));
    const bundle = bundles.find(skill => skill.name === item.skill);
    const file = bundle && Object.hasOwn(bundle.files, item.source) ? bundle.files[item.source] : undefined;
    return <div className={styles.system}>
      <p>{item.description}</p>
      {item.kind === "integration" && def.hasProviderTools && !tools?.length &&
        <a href={tabHash("Connections", role)}>View connections</a>}
      <dl>
        <div><dt>When</dt><dd>{item.trigger}</dd></div>
        {!!item.roleIds?.length && <div><dt>Roles</dt><dd>{item.roleIds.map(id => {
          const actor = def.roles?.find(r => r.id === id);
          return actor ? <Link key={id} prefetch={false} href={roleHref(actor)}>{actor.name}</Link>
            : <code key={id}>{id}</code>;
        })}</dd></div>}
        {!!tools?.length && <div><dt>Tools</dt><dd>{tools}</dd></div>}
        {!!linked.length && <div><dt>Related</dt><dd>{linked.map(other =>
          <a key={other.id} href={reader.hash + "/" + encodeURIComponent(other.id)}>{other.name}</a>
        )}</dd></div>}
        <div><dt>Source</dt><dd><code>{item.source}</code></dd></div>
        {bundle && <div><dt>Skill</dt><dd><a href={tabHash("Skills", role) + "/" + encodeURIComponent(bundle.name)}>{bundle.name}</a></dd></div>}
      </dl>
      {item.instructions && <section><h3>Instructions</h3><Markdown text={item.instructions} /></section>}
      {file !== undefined && <details>
        <summary>View script</summary>
        <pre tabIndex={0} aria-label={item.source}><code>{file}</code></pre>
      </details>}
    </div>;
  }
  const entries = behaviors.map(item => ({
    id: item.id, name: item.name, group: groups[item.kind],
    keywords: [item.trigger, item.description, item.source, item.skill, item.instructions, ...(item.tools ?? []),
      ...(item.roleIds?.map(id => def.roles?.find(r => r.id === id)?.name ?? id) ?? [])].join(" "),
    content: details(item),
  }));
  const system = [{ id: "execution", name: "Execution", group: "Configuration",
    content: <>{metadata}{root && <Execution def={def} team={team} />}</> }];
  if (root && channels) system.push({ id: "entry-points", name: "Entry points", group: "Configuration", content: <>{channels}</> });
  if (root) system.push({ id: "schemas", name: "Schemas & example", group: "Configuration", content: <>{schemas}</> });
  return <Inspector {...reader} title="Runtime" entries={[...entries, ...system]} empty="No runtime details available." />;
}
