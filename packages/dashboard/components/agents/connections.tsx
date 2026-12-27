import type { Definition, ToolCatalog } from "@melon/agent-contract";
import Link from "next/link";
import { definitionHref } from "../../lib/utils";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { toolsForRole } from "./agent-roles";
import styles from "./definition-detail.module.css";

// Dashboard discovery only. Keep the registered catalog usable during discovery,
// permission changes and outages. Discard actions immediately on refresh.
export function useConnections(def: Definition) {
  const [catalog, setCatalog] = useState<ToolCatalog>();
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!def.hasProviderTools) return;
    const controller = new AbortController();
    api<ToolCatalog>("catalog/" + encodeURIComponent(def.id) + "/tools", {
      signal: controller.signal,
    }).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch(() => {
      if (!controller.signal.aborted) setCatalog({
        tools: [], notices: ["Connection status unavailable. Refresh to try again."],
      });
    });
    return () => controller.abort();
  }, [def.id, def.hasProviderTools, revision]);
  return {
    catalog,
    refresh() {
      setCatalog(undefined);
      retry(n => n + 1);
    },
  };
}

type Connection = NonNullable<ToolCatalog["connections"]>[number];

function status(service: Connection) {
  if (service.status === "not-configured") return "Setup needed";
  if (service.status === "unavailable") return "Unavailable";
  return "Connected · " + service.actions + (service.actions === 1 ? " action" : " actions");
}

export function connectionLabel(catalog?: ToolCatalog) {
  if (!catalog) return "Checking dashboard access…";
  if (catalog.connections?.length)
    return catalog.connections.map(s => s.name + " · " + status(s)).join(" · ");
  if (catalog.notices.length) return "Connection needs attention";
  return catalog.tools.filter(tool => tool.service).length + " connected actions";
}

export function Connections({ def, defs, discovery, prefix, target }: {
  defs: Definition[]; target?: string;
  def: Definition; discovery: ReturnType<typeof useConnections>; prefix: string;
}) {
  const { catalog, refresh } = discovery;
  const others = defs.filter(item => item.hasProviderTools && item.id !== def.id);
  const [query, search] = useState("");
  const selected = catalog?.connections?.find(s => encodeURIComponent(s.id) === target);
  const services = selected ? [selected] : catalog?.connections;
  const actions = toolsForRole(catalog?.tools ?? []).filter(t => t.service && (!selected || t.service === selected.name));
  return (
    <div className={styles.reading}>
      <div className={styles.connections}>
        <div role="status">{catalog ? "Dashboard · " + def.name : "Checking dashboard access…"}</div>
        <button type="button" disabled={!catalog} onClick={refresh}>Refresh tools</button>
      </div>
      {selected && (catalog?.connections?.length ?? 0) > 1 &&
        <a href={prefix + "connections"}>All connections</a>}
      {target && catalog && !selected && <p role="status">This service is no longer listed. Showing current connections.</p>}
      {services?.map(service => (
        <section key={service.id}>
          <h3>{service.name} · {status(service)}</h3>
          {service.account && <p>Account · {service.account}</p>}
          {service.description && <p>{service.description}</p>}
          {service.setup && <details className={styles.prompt}>
            <summary>View setup</summary>
            <p>{service.setup}</p>
          </details>}
          {!!service.contexts?.length && <div className={styles.contexts}>
            <h4>Other sessions</h4>
            <p>These are saved permission settings. Only dashboard access is tested live.</p>
            <dl>{service.contexts.map(context => (
              <div key={context.id}>
                <dt>{context.name}</dt>
                <dd>{context.status === "configured" ? "Grant configured" :
                  context.status === "not-configured" ? "No grant" : "Status unavailable"}</dd>
              </div>
            ))}</dl>
          </div>}
        </section>
      ))}
      {!!catalog?.notices.length && <div role="status">{catalog.notices.map(n => <p key={n}>{n}</p>)}</div>}
      {!!actions.length && <section>
        <h3>Connected actions · {actions.length}</h3>
        {actions.length > 5 && <label className={styles.search}>
          <input type="search" aria-label="Filter connected actions" placeholder="Filter connected actions…"
            value={query} onChange={event => search(event.target.value)} />
        </label>}
        <div className={styles.roleLinks}>
          {actions.filter(action => [action.name, action.label, action.service].join(" ").toLowerCase().includes(query.toLowerCase())).map(action => <a key={action.name} href={prefix + "tools/" + encodeURIComponent(action.name)}>
            {action.label ?? action.name}<small>{action.service}</small>
          </a>)}
        </div>
      </section>}
      {catalog && !catalog.connections?.length && !catalog.notices.length && !actions.length &&
        <p>No connected actions were reported for this dashboard.</p>}
      <section>
        {!catalog?.connections?.some(service => service.contexts?.length) &&
          <p>Scheduled jobs and delegated sessions can have different permissions. Refresh checks dashboard access only.</p>}
        <div className={styles.agentLinks}>
          {!!def.capabilities?.length && <a href={prefix + "tools"}>Browse registered tools</a>}
        </div>
      </section>
      {!!others.length && <details className={styles.prompt}>
        <summary>Check another agent</summary>
        <div className={styles.agentLinks}>
          {others.map(agent => <Link key={agent.id} prefetch={false} href={definitionHref(agent.id) + "#connections"}>
            {agent.name}
          </Link>)}
        </div>
      </details>}
    </div>
  );
}
