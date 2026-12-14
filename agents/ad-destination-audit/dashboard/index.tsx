"use client";
import { useState, type ReactNode } from "react";
import "./audit.css";
import type { z } from "zod";

type Json = z.core.util.JSONType;

type RecordValue = { [key: string]: Json };
const labels = {
  "confirmed broken": "Confirmed broken",
  unverified: "Unverified",
  failed: "Review failed",
  healthy: "Healthy",
} as const;
type Status = keyof typeof labels;

function record(value: Json | undefined): value is RecordValue {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function records(value: Json | undefined) {
  return Array.isArray(value) ? value.filter(record) : [];
}

function destinationName(url: Json) {
  try {
    const { hostname, pathname } = new URL(String(url));
    const slug = pathname.split("/").filter(Boolean).at(-1);
    return slug ? decodeURIComponent(slug).replaceAll("-", " ") : hostname;
  } catch {
    return String(url ?? "Destination");
  }
}

function discoverySummary(row: RecordValue) {
  if (row.status === "error") return "Discovery failed";
  if (row.status === "unresolved") return "Advertiser unresolved";
  if (row.partial || row.truncated || row.complete === false) return "Partial inventory";
  return row.complete === true ? "Complete inventory" : "Inventory coverage unknown";
}

export function Results({ value, detail }: { value: Json; detail: (value: Json, path?: Json) => ReactNode }) {
  const [groupBy, setGroupBy] = useState("issue");
  const [filter, setFilter] = useState<Status>();
  const [expanded, setExpanded] = useState<string>();
  const [showCoverage, setShowCoverage] = useState(false);

  if (!record(value) || !Array.isArray(value.advertisers)) return detail(value);
  const groups: Record<Status, RecordValue[]> = {
    "confirmed broken": [], unverified: [], failed: records(value.failedReviews), healthy: [],
  };
  let unresolvedClaims = 0;
  const adsWithBrokenOffers = new Set<string>();
  for (const advertiser of value.advertisers) {
    if (!record(advertiser) || !Array.isArray(advertiser.findings)) return detail(value);
    for (const row of advertiser.findings) {
      if (!record(row) || (row.status !== "confirmed broken" && row.status !== "healthy" && row.status !== "unverified")) return detail(value);
      groups[row.status].push(row);
      if (Array.isArray(row.references)) {
        for (const comparison of records(row.offerComparisons)) {
          if (comparison.status === "unverified") unresolvedClaims++;
          if (comparison.status !== "confirmed broken" || typeof comparison.referenceIndex !== "number") continue;
          const ref = row.references[comparison.referenceIndex];
          if (record(ref) && typeof ref.adId === "string") adsWithBrokenOffers.add(ref.adId);
        }
      }
    }
  }
  const statuses = Object.keys(labels) as Status[];
  const active = filter ?? statuses.find(status => groups[status].length > 0) ?? "confirmed broken";
  const verdicts = groups["confirmed broken"].length + groups.unverified.length + groups.healthy.length;
  const coverage = records(value.coverage);
  const unfinished = coverage.some(row => typeof row.destinationsPending === "number" && row.destinationsPending > 0);

  const grouped = new Map<string, RecordValue[]>();
  for (const row of groups[active]) {
    const primary = records(row.observations).find(o => o.id === row.primaryObservationId);
    const code = row.statusCode ?? (primary && record(primary.result) ? primary.result.statusCode : undefined);
    let issue: string = labels[active];
    if (active === "failed" && row.reason) issue = String(row.reason);
    if (active === "unverified" && row.accessibility) issue = String(row.accessibility).replaceAll("_", " ");
    if (active === "confirmed broken") {
      issue = code === 404 || code === 410 ? "Missing page" : String(row.issue ?? "Other findings").replaceAll("_", " ");
    }
    let keys = [groupBy === "product" ? destinationName(row.url) : issue];
    if (groupBy === "ad") {
      const comparisons = records(row.offerComparisons);
      const ids = records(row.references).filter((_, index) =>
        !comparisons.length || comparisons.some(c => c.referenceIndex === index && c.status === active)
      ).map(ref => String(ref.adId ?? ref.ad));
      keys = [...new Set(ids.length ? ids : [String(row.ad)])];
    }
    for (const key of keys) {
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(row);
    }
  }

  return <section className="audit-outcome" aria-label="Audit outcome">
    <h3>{unfinished ? "Partial audit results" : "Audit outcome"}</h3>
    <p>{verdicts} destination{verdicts === 1 ? "" : "s"} assessed{groups.failed.length > 0 && ` · ${groups.failed.length} without a verdict due to review failure`}</p>
    {unresolvedClaims > 0 && <p>{unresolvedClaims} unresolved ad or card {unresolvedClaims === 1 ? "claim" : "claims"} across all destinations</p>}
    {adsWithBrokenOffers.size > 0 && <p><strong>{adsWithBrokenOffers.size} {adsWithBrokenOffers.size === 1 ? "ad has" : "ads have"} at least one confirmed broken offer.</strong></p>}
    {coverage.length > 0 && <div className="audit-coverage">
      {coverage.map((row, i) => <div key={i}>
        <strong>{String(row.domain ?? "Discovery")}</strong>{typeof row.country === "string" ? " · " + row.country : ""} · {discoverySummary(row)}
        {Array.isArray(row.activeAdIds) && ` · ${row.activeAdIds.length} active ads`}
        {typeof row.destinationsSelected === "number" && ` · ${row.destinationsSelected} destinations selected`}
        {typeof row.destinationsPending === "number" && row.destinationsPending > 0 && ` · ${row.destinationsPending} pending`}
        {Array.isArray(row.reasons) && row.reasons.length > 0 && <small className="audit-url">{row.reasons.join(" · ")}</small>}
      </div>)}
      <button className="result-link" aria-expanded={showCoverage} onClick={() => setShowCoverage(!showCoverage)}>Discovery details</button>
      {showCoverage && detail(value.coverage)}
    </div>}
    <div className="audit-filters" role="group" aria-label="Filter destinations by outcome">
      {statuses.map(status => <button key={status} aria-pressed={active === status} onClick={() => {
        setFilter(status);
        setExpanded(undefined);
      }}><strong>{groups[status].length}</strong> {labels[status]}</button>)}
    </div>
    {!groups[active].length && <p>No destinations in this group.</p>}
    <label>Group by <select value={groupBy} onChange={event => { setGroupBy(event.target.value); setExpanded(undefined); }}>
      <option value="issue">Issue</option><option value="product">Product</option><option value="ad">Ad</option>
    </select></label>
    {Array.from(grouped, ([name, rows]) => <section key={name}>
      <h4>{name} · {rows.length}</h4>
      {rows.map((row, i) => {
      const rowKey = JSON.stringify([name, i]);
      const primary = records(row.observations).find(o => o.id === row.primaryObservationId);
      const code = row.statusCode ?? (primary && record(primary.result) ? primary.result.statusCode : undefined);
      const refs = records(row.references);
      const preview = active === "failed" ? row.reason : records(row.offerComparisons).find(c => c.status === active && typeof c.observedOffer === "string")?.observedOffer ?? row.evidence;
      return <div className="audit-finding" key={i}>
        <button className="audit-finding-toggle" aria-expanded={expanded === rowKey} onClick={() => setExpanded(expanded === rowKey ? undefined : rowKey)}>
          <span>
            <strong>{destinationName(row.url)}</strong>
            <small>{[row.advertiser, row.landingStatus && "Page " + row.landingStatus, typeof code === "number" && `HTTP ${code}`, refs.length > 0 && `${refs.length} ad/card reference${refs.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</small>
            <small className="audit-url">{String(row.url ?? "")}</small>
          </span>
          <span className="audit-chevron" aria-hidden="true">›</span>
        </button>
        {typeof preview === "string" && preview !== name && <p className="audit-preview">{preview}</p>}
        {expanded === rowKey && detail(row, row.detailPath)}
      </div>;
    })}
    </section>)}
  </section>;
}

export function describeItem(v: Json, i: number, field?: string) {
  const item = v && typeof v === "object" && !Array.isArray(v) ? v : {};
  let label = item.ad ?? item.domain ?? item.advertiser ?? item.name;
  let detail = typeof item.status === "string" ? item.status : "";
  if (typeof item.destinationsChecked === "number") {
    detail = `${item.destinationsChecked} destination${item.destinationsChecked === 1 ? "" : "s"} checked`;
    if (Array.isArray(item.activeAdIds)) detail += ` · ${item.activeAdIds.length} active ads`;
    if (typeof item.destinationsFailed === "number" && item.destinationsFailed) detail += ` · ${item.destinationsFailed} failed`;
    if (typeof item.destinationsPending === "number" && item.destinationsPending) detail += ` · ${item.destinationsPending} pending`;
    if (item.status === "error") detail += " · Discovery failed";
    else if (item.status === "unresolved") detail += " · Advertiser unresolved";
    else if (item.partial || item.truncated || item.complete === false ||
      (typeof item.destinationsOverCap === "number" && item.destinationsOverCap > 0)) {
      detail += " · Partial coverage";
    } else if (item.complete === null) detail += " · Coverage unknown";
  } else if (Array.isArray(item.findings)) {
    detail = `${item.findings.length} finding${item.findings.length === 1 ? "" : "s"}`;
  } else if (field === "offerComparisons" && typeof item.referenceIndex === "number") {
    label = item.advertisedOffer || `Ad reference ${item.referenceIndex + 1}`;
  } else if (field === "observations" && typeof item.id === "string" && typeof item.tool === "string") {
    label = item.id;
    detail = item.tool;
  } else if (field === "pages" && typeof item.tool === "string") {
    label = `Page ${i + 1} · ${item.tool}`;
    if (typeof item.adsReturned === "number") {
      const count = `${item.adsReturned} ad${item.adsReturned === 1 ? "" : "s"} returned`;
      detail = item.status === "ok" ? count : [detail, count].filter(Boolean).join(" · ");
    }
  } else if (field === "gaps" && typeof item.reason === "string") {
    label = item.reason;
    if (typeof item.adId === "string") detail = `Ad ${item.adId}`;
  } else if (field === "observationIds" && typeof v === "string") {
    label = v;
  } else if (field === "references" && item.reconfirmed === true &&
    item.cardIndex !== item.reconfirmedCardIndex && item.reconfirmedCardIndex !== undefined) {
    const original = typeof item.cardIndex === "number" ? `Card ${item.cardIndex + 1}` : "Main destination";
    const current = typeof item.reconfirmedCardIndex === "number" ? `card ${item.reconfirmedCardIndex + 1}` : "main destination";
    detail = `${original} at discovery → ${current} at recheck`;
  }
  return { label: String(label ?? "Item " + (i + 1)), detail };
}
