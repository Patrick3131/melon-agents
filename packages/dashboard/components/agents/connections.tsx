import { alphabetical } from "../../lib/alphabetical";
import type { AgentRole, Definition, ToolCatalog } from "@melon/agent-contract";
import { ChevronRight, RefreshCw } from "lucide-react";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { connectionStates, integrationsForRole, usesDashboardActions } from "../../lib/inspector";
import { connectedActions, tabHash, toolKey } from "./agent-roles";
import styles from "./definition-detail.module.css";

// Dashboard discovery only. Keep the registered catalog usable during discovery,
// permission changes and outages. Discard actions immediately on refresh.
export function useConnections(def: Definition) {
  const scope = JSON.stringify([def.id, def.version, def.hasProviderTools, def.integrations, def.catalogNotice]);
  const [result, setResult] = useState<{ scope: string; catalog: ToolCatalog }>();
  const catalog = result?.scope === scope ? result.catalog : undefined;
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!def.hasProviderTools || def.catalogNotice) return;
    // A grant can change in another window without a new profile version.
    const recheck = () => {
      setResult(undefined);
      retry(n => n + 1);
    };
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, [def.hasProviderTools, def.catalogNotice]);
  useEffect(() => {
    if (!def.hasProviderTools || catalog || def.catalogNotice) return;
    const controller = new AbortController();
    api<ToolCatalog>("catalog/" + encodeURIComponent(def.id) + "/tools", {
      signal: controller.signal,
    }).then(result => {
      if (!controller.signal.aborted) setResult({ scope, catalog: result });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ scope, catalog: {
        tools: [], notices: ["Connection status unavailable. Refresh to try again."],
      } });
    });
    return () => controller.abort();
  }, [def.id, def.hasProviderTools, def.catalogNotice, scope, revision, catalog]);
  return {
    catalog,
    refresh() {
      setResult(undefined);
      retry(n => n + 1);
    },
  };
}

export function connectionLabel(catalog: ToolCatalog, def: Definition, role?: AgentRole) {
  const services = integrationsForRole(def, role).filter(item => item.mcp);
  const connections = catalog.connections?.filter(s => !services.length || services.some(item => item.id === s.id));
  if (connections?.length) return connections.map(s => s.name + " · " + connectionStates[s.status]).join(" · ");
  if (catalog.notices.length) return "Connection unavailable";
  return connectedActions(catalog, role?.id).length + " connected actions";
}

type Connection = NonNullable<ToolCatalog["connections"]>[number];

function ManageConnection({agent, role, service, refresh, setNotice}: {
  agent: string; role?: string; service: Connection; refresh: () => void; setNotice: (notice: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const url = new URL(location.href);
    const result = url.searchParams.get("connection");
    if (!result || !url.hash.endsWith("/" + service.id)) return;
    url.searchParams.delete("connection");
    history.replaceState(history.state, "", url);
    setNotice(result === "connected" ? "Account connected." :
      result === "cancelled" ? "Connection cancelled." : "Could not connect. Please try again.");
  }, [service.id, setNotice]);
  async function change(action: "connect" | "disconnect") {
    setBusy(true);
    setNotice("");
    try {
      const result = await api<{status: string; url?: string}>("connections/" +
        encodeURIComponent(service.id) + "/" + action, {
          method: "POST", headers: {"content-type": "application/json", "x-melon-workbench": "dashboard"},
          body: JSON.stringify({agent, role}),
        });
      if (result.url) {
        location.assign(result.url);
        return;
      }
      setNotice(result.status === "revocation-failed"
        ? "Disconnected locally. Revoke the grant in your provider account too."
        : "Account disconnected.");
      refresh();
    } catch { setNotice("Could not update this connection. Try again."); }
    finally { setBusy(false); }
  }
  return <div>
    <p>{service.account ? service.account + " is shared across eligible agents." :
      service.status === "connected" ? "Using the service account. Connect to use your own account across eligible agents." :
      "Connect your account once for all eligible agents."}</p>
    <div className={styles.serviceTitle}>
      <button type="button" disabled={busy} onClick={() => change("connect")}>
        {service.linked || service.status === "expired" ? "Reconnect" : "Connect"}
      </button>
      {service.linked && <button type="button" disabled={busy}
        onClick={() => change("disconnect")}>Disconnect</button>}
    </div>
  </div>;
}

export function Connections({ def, discovery, role, target, active }: {
  def: Definition; discovery: ReturnType<typeof useConnections>; role?: AgentRole; target?: string; active: boolean;
}) {
  const [notice, setNotice] = useState("");
  const { catalog, refresh } = discovery;
  const actions = connectedActions(catalog, role?.id);
  const items = integrationsForRole(def, role);
  const channels = items.filter(item => item.kind === "channel");
  const services = items.filter(item => item.kind === "service");
  const dashboard = usesDashboardActions(def, role);
  const pending = dashboard && !catalog && !def.catalogNotice;
  if (dashboard && !def.integrations?.some(item => item.mcp)) {
    for (const service of catalog?.connections ?? []) {
      services.push({ id: service.id, kind: "service", name: service.name, status: "unknown", mcp: true });
    }
  }
  const missing = target && ![...channels, ...services].some(item => encodeURIComponent(item.id) === target);
  if (!channels.length && !services.length && !dashboard && !actions.length) {
    return active ? <p role="status" tabIndex={-1} data-active>No connections listed for this role.</p> : null;
  }
  return <section className={styles.access} tabIndex={-1} data-active={active || undefined} aria-label="Connections">
    {missing && !pending && <p role="status">This connection is unavailable for this role.</p>}
    {!!channels.length && <h2>Incoming channels</h2>}
    {channels.map(item => <div key={item.id} className={styles.connectionRow} tabIndex={-1}
      data-target={encodeURIComponent(item.id) === target || undefined}>
      <strong>{item.name}</strong>
      <span data-state={item.status}>{connectionStates[item.status]}</span>
      {item.description && <small>{item.description}</small>}
    </div>)}
    {(!!services.length || dashboard) && <div className={styles.serviceTitle}>
      <h2>Service actions</h2>
      {dashboard && !def.catalogNotice && <button type="button" disabled={pending} onClick={refresh}>
        <RefreshCw size={13} aria-hidden />{pending ? "Checking…" : "Refresh tools"}
      </button>}
    </div>}
    {notice && <p role="status">{notice}</p>}
    {services.map(item => {
      const current = encodeURIComponent(item.id) === target;
      const live = item.mcp ? catalog?.connections?.find(s => s.id === item.id) : undefined;
      const state = live?.status ?? item.status;
      const description = live?.description ?? item.description;
      const title = <>
        <strong>{item.name}{item.mcp && <small> · Dashboard MCP</small>}</strong>
        <span data-state={state}>{item.mcp && pending ? "Checking…" : connectionStates[state]}</span>
      </>;
      if (!item.mcp) return <div key={item.id} tabIndex={-1} data-target={current || undefined} className={styles.connectionRow}>
        {title}{description && <small>{description}</small>}
      </div>;
      return <details key={item.id} className={styles.service} open={current || active || undefined}>
        <summary className={styles.connectionRow} data-target={current || undefined}>
          {title}<ChevronRight size={14} aria-hidden />
        </summary>
        <div className={styles.reading}>
          {description && <p>{description}</p>}
          {live?.linked !== undefined &&
            <ManageConnection agent={def.id} role={role?.id} service={live} refresh={refresh} setNotice={setNotice}/>}
          {live?.checkedAt && <p>Dashboard tools checked {new Date(live.checkedAt).toLocaleString()}.</p>}
          {state === "not-configured" && live?.linked === undefined && <p>{live?.setup ?? "Ask an operator to configure this agent’s dashboard connection, then refresh tools."}</p>}
          {state === "unavailable" && <p>Refresh tools to try again. If this continues, ask an operator to check the connection.</p>}
          {state !== "not-configured" && live?.setup && <details className={styles.prompt}>
            <summary>View setup</summary><p>{live.setup}</p>
          </details>}
          {!!live?.contexts?.length && <div className={styles.contexts}>
            <h4>Other sessions · configuration only</h4>
            <dl>{live.contexts.map(context => (
              <div key={context.id}><dt>{context.name}</dt><dd>{connectionStates[context.status]}</dd></div>
            ))}</dl>
          </div>}
        </div>
      </details>;
    })}
    {dashboard && catalog?.notices.map(n => <p key={n} role="status">{n}</p>)}
    {!!actions.length && <div className={styles.agentLinks}>
      Connected actions for this role · {actions.length}
      {actions.sort((a,b) => alphabetical(a.label ?? a.name, b.label ?? b.name)).map(action => <a key={toolKey(action)} href={tabHash("Tools", role) + "/" + encodeURIComponent(toolKey(action))}>
        {action.label ?? action.name}
      </a>)}
    </div>}
    {dashboard && !actions.length && catalog?.connections?.some(item => item.status === "connected") &&
      <p className={styles.hint}>No connected actions reported for this role.</p>}
  </section>;
}
