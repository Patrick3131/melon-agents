import type { Results } from "./capabilities";
import type { Run } from "./collector";

type Saved = Run["ads"][number];

// Media and repeated carousel cards can overwhelm the useful copy. Keep exact
// per-card observations in storage, and return them when an ad ID is requested.
export function compactCopy(fields: Saved["fields"]) {
  return [...new Set(Object.values(fields))]
    .filter((v) => !/^https?:/.test(v))
    .join(" · ")
    .slice(0, 600);
}
function preview(ad: Saved) {
  const { watch, name, id, url, date, fields } = ad;
  return {
    watch,
    name,
    id,
    url,
    date,
    copy: compactCopy(fields),
    destination: fields.destination,
  };
}
function headline(ad: Saved) {
  return (ad.fields.headline || ad.fields.body || ad.fields.description || "").slice(0, 95);
}

export function overview(run: Run) {
  const observed = run.changes.filter((c) => c.kind === "observed").length;
  return {
    id: run.id,
    date: run.date,
    country: run.country,
    baseline: run.baseline,
    alerts: run.alerts,
    calls: run.calls,
    verifiedPageAds: run.ads.length,
    changes: run.changes.length,
    observed,
    edited: run.changes.length - observed,
    newKeywordAdvertisers: run.candidates.length,
    coverage: run.coverage.map(({ ids, returned, ...row }) => {
      const page = row.watch.includes(":page:");
      const rows = (page ? run.ads : run.candidates).filter((a) => a.watch === row.watch);
      return {
        ...row,
        responses: ids.length,
        ...(page
          ? { verifiedPageAds: rows.length, withoutCopy: rows.filter((a) => !headline(a)).length }
          : { keywordHits: returned ?? null, newKeywordAdvertisers: rows.length }),
      };
    }),
  };
}

// A first-page sample is a poor proxy for relevance. Let the coordinator choose
// from distinct lines across both networks and drill into any source.
export function checkReport(run: Run) {
  const summary = overview(run);
  const headlines: Record<string, string[]> = {};
  if (run.baseline.length)
    for (const ad of run.ads) {
      const line = headline(ad);
      if (!line) continue;
      const lines = (headlines[ad.watch] ??= []);
      if (!lines.includes(line) && lines.length < 40) lines.push(line);
    }
  return {
    ...summary,
    headlines,
    newAdvertisers: run.candidates.slice(0, 30).map((a) => a.name),
    highlights: report(run, {}).rows.slice(0, 4),
  };
}

export function report(run: Run, input: Results) {
  const { section = "changes", offset = 0, terms, adId } = input;
  const matches = (ad: Saved) => {
    if (adId && ad.id !== adId) return false;
    if (!terms?.length) return true;
    const text = [ad.name, ad.id, ...Object.values(ad.fields)].join("\n").toLowerCase();
    return terms.some((term) => text.includes(term.toLowerCase()));
  };
  const limit = section === "changes" ? 10 : 25;
  const page = <T>(items: T[]) => ({
    total: items.length,
    rows: items.slice(offset, offset + limit),
    next: offset + limit < items.length ? offset + limit : null,
  });
  if (section === "changes" && !adId) {
    const result = page(run.changes.filter((c) => matches(c.after) || (c.before && matches(c.before))));
    return {
      ...result,
      rows: result.rows.map(({ kind, after, before, fields }) => ({
        kind,
        ...preview(after),
        edits:
          before &&
          fields.map((field) => ({
            field,
            from: before.fields[field],
            on: before.dates[field],
            to: after.fields[field],
          })),
      })),
    };
  }
  const selected = adId
    ? [...run.ads, ...(run.keywordAds ?? run.candidates)]
    : section === "candidates"
      ? run.candidates
      : run.ads;
  const result = page(selected.filter(matches));
  return { ...result, rows: adId ? result.rows : result.rows.map(preview) };
}
