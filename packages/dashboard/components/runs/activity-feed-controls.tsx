"use client";

import { useId, useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { humanize } from "../../lib/activity";
import s from "./activity-feed.module.css";

// Keep the view switch visible. Narrowing by owner and status is optional,
// and clearing either always leaves the sidebar's team selection intact.
export function ActivityControls({ label, children, names, agent, fixedAgent, status, statuses, change, query }: {
  label: string;
  children: ReactNode;
  names: Map<string, string>;
  agent: string;
  fixedAgent?: boolean;
  status: string;
  statuses: string[];
  change: (agent: string, status: string) => void;
  query?: { text: string; clear: () => void };
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <div className={s.filters}>
    <div role="group" aria-label={label} className={s.switcher}>{children}</div>
    <button className={s.toggle} aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
      <SlidersHorizontal size={14} aria-hidden /> Filters
    </button>
    <div hidden={!expanded} className={s.selects} id={id}>
      {!fixedAgent && (names.size > 1 || agent) && <select aria-label="Filter by agent" value={agent}
        onChange={event => change(event.target.value, status)}>
        <option value="">All agents</option>
        {agent && !names.has(agent) && <option value={agent}>Unavailable</option>}
        {Array.from(names, ([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>}
      <select aria-label="Filter by status" value={status} onChange={event => change(agent, event.target.value)}>
        <option value="">All statuses</option>
        {statuses.map(value => <option key={value} value={value}>{humanize(value)}</option>)}
      </select>
    </div>
    {query && <button className={s.tag} aria-label={"Clear search for " + query.text} onClick={query.clear}>
      “{query.text}” <X size={14} aria-hidden />
    </button>}
    {fixedAgent && agent && <span className={s.tag}>{names.get(agent) ?? "Unavailable"}</span>}
    {!fixedAgent && !expanded && agent && <button className={s.tag} aria-label="Clear agent filter" onClick={() => change("", status)}>
      {names.get(agent) ?? "Unavailable"} <X size={14} aria-hidden />
    </button>}
    {!expanded && status && <button className={s.tag} aria-label="Clear status filter" onClick={() => change(agent, "")}>
      {humanize(status)} <X size={14} aria-hidden />
    </button>}
  </div>;
}
