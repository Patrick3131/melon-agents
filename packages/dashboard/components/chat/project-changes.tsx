"use client";
import { useEffect, useState } from "react";

interface Review {
  repository: string; commit: string; mode: string; branch: string | null; base: string;
  diff: string; truncated: boolean; digest: string; canPublish: boolean;
  events: { time: string; action: string; detail: string }[];
}
export function ProjectChanges({ url, settled }: { url: string; settled: boolean }) {
  const [rows, setRows] = useState<Review[]>();
  const [error,setError] = useState("");
  const [publishing,setPublishing] = useState(false);
  const [revision,refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    fetch(url,{signal:controller.signal,cache:"no-store"}).then(async response => {
      if (!response.ok) throw new Error("Couldn’t load repository activity.");
      const result = await response.json();
      if (!controller.signal.aborted) setRows(result);
    }).catch(e=>{ if (!controller.signal.aborted) setError(e.message); });
    return ()=>controller.abort();
  },[url,settled,revision]);
  async function publish(row: Review) {
    setPublishing(true); setError("");
    try {
      const response = await fetch(url+"/"+encodeURIComponent(row.repository)+"/publish",{
        method:"POST", headers:{"content-type":"application/json"},body:JSON.stringify({digest:row.digest}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t publish changes.");
      refresh(v=>v+1);
    } catch (e) {setError(e instanceof Error ? e.message : "Couldn’t publish changes.");}
    finally {setPublishing(false);}
  }
  return <section className="repository-review">
    <h2>Repository changes</h2>
    {error && <p role="alert">{error} <button onClick={()=>refresh(v=>v+1)}>Retry</button></p>}
    {!rows && !error && <p role="status">Loading…</p>}
    {rows?.length === 0 && <p>No repositories used in this conversation yet.</p>}
    {rows?.map(row=><section key={row.repository}>
      <h3>{row.repository}</h3>
      <p>{row.mode} · <code title={row.commit}>{row.commit.slice(0,12)}</code>{row.branch && <> · <code>{row.branch}</code></>}</p>
        {row.diff ? <pre>{row.diff}</pre> : <p>No changes.</p>}
        {row.truncated && <p>Diff truncated. Review the full worktree locally.</p>}
        {row.canPublish && !row.truncated && <button className="button" disabled={publishing} onClick={()=>publish(row)}>Push and open PR to {row.base}</button>}
        {row.events.filter(e=>e.action==="Pull request" && e.detail.startsWith("https://github.com/")).slice(-1).map(e=><a key={e.detail} className="button" href={e.detail}>View pull request</a>)}
      {row.events.length > 0 && <details><summary>Repository history</summary><ul>{row.events.slice().reverse().map((e,i)=><li key={i}>{e.action} · {e.detail}</li>)}</ul></details>}
    </section>)}
  </section>;
}
