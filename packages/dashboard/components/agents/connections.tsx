import type { Definition, ToolCatalog } from "@melon/agent-contract";
import Link from "next/link";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { connectedActions, toolKey } from "./agent-roles";
import styles from "./definition-detail.module.css";

// Dashboard discovery only. Keep the registered catalog usable during discovery,
// permission changes and outages. Discard actions immediately on refresh.
export function useConnections(def: Definition, enabled: boolean) {
  const [catalog, setCatalog] = useState<ToolCatalog>();
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!def.hasProviderTools || !enabled || catalog) return;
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
  }, [def.id, def.hasProviderTools, revision, enabled, catalog]);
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
  if (!catalog) return "Connections";
  if (catalog.connections?.length)
    return catalog.connections.map(s => s.name + " · " + status(s)).join(" · ");
  if (catalog.notices.length) return "Connection needs attention";
  return catalog.tools.filter(tool => tool.service).length + " connected actions";
}

export function Connections({ discovery, roleId, toolsLink, target }: {
  discovery: ReturnType<typeof useConnections>; roleId?: string; toolsLink: string; target?: string;
}) {
  const { catalog, refresh } = discovery;
  const actions = connectedActions(catalog, roleId);
  const selected = catalog?.connections?.find(s => encodeURIComponent(s.id) === target);
  if (!catalog) return <p role="status">Checking dashboard access…</p>;
  return <div className={styles.reading}>
    <div className={styles.connections}>
      <span>Only dashboard actions are checked live.</span>
      <button type="button" onClick={refresh}>Refresh tools</button>
    </div>
    {target && !selected && <p role="status">This service is no longer listed.</p>}
    {catalog.connections?.map(service => (
      <section key={service.id} data-target={service === selected || undefined} tabIndex={service === selected ? -1 : undefined}>
        <h3>{service.name} · {status(service)}</h3>
        {service.account && <p>Account · {service.account}</p>}
        {service.description && <p>{service.description}</p>}
        {service.setup && (service.status === "not-configured" ? <p>{service.setup}</p> :
          <details className={styles.prompt}><summary>View setup</summary><p>{service.setup}</p></details>)}
        {!!service.contexts?.length && <div className={styles.contexts}>
          <h4>Other sessions</h4>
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
    {catalog.notices.map(n => <p key={n} role="status">{n}</p>)}
    {actions.length ? (
      <div>
        <h3>Connected actions for this role · {actions.length}</h3>
        <div className={styles.agentLinks}>
          {actions.map(action => <Link key={toolKey(action)} href={toolsLink + "/" + encodeURIComponent(toolKey(action))} prefetch={false}>
            {action.label ?? action.name}
          </Link>)}
        </div>
      </div>
    ) : !catalog.notices.length && <p>No connected actions reported for this role.</p>}
  </div>;
}
