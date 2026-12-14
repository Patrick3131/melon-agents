import { useState } from "react";
import { api } from "../../lib/api";
import type { ContextEntry } from "../../lib/call-context";

export function CallContext({ load }: { load: () => ContextEntry[] | Promise<ContextEntry[]> }) {
  const [rows, setRows] = useState<ContextEntry[]>();
  const [error, setError] = useState(false);
  return <details onToggle={async event => {
    if (!event.currentTarget.open || rows) return;
    setError(false);
    try { setRows(await load()); } catch { setError(true); }
  }}><summary>Context through this tool call</summary>
    <p className="muted">Up to 40 visible session entries through this result. Long entries are shortened. Eve can compact or transform these before sending the prompt.</p>
    {error ? <p role="alert">Couldn’t load context. Reopen to retry.</p> : !rows ? <p>Loading context…</p> :
      rows.length ? rows.map((row,i) => <div key={i}><strong>{row.role}</strong><pre>{row.text}</pre></div>) : <p>No visible entries recorded.</p>}
  </details>;
}
export function loadRunContext(runId: string, callId: string) {
  return api<ContextEntry[]>("runs/" + encodeURIComponent(runId) + "/context/" + encodeURIComponent(callId));
}
