import type { Job, Store } from "./store";
import type { Results } from "./capabilities";
import type { Run } from "./collector";

// Each run stands alone. A hit on two phrases and a verified page is one ad with three sources.
export function dataset(runs: Run[]) {
  const lines: string[] = [];
  let bytes = 0;
  function append(row: unknown) {
    const line = JSON.stringify(row);
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > 8 * 1024 * 1024) throw Error("Export exceeds 8 MiB. Try a single smaller run.");
    lines.push(line);
  }
  const summaries = runs.map((run) => {
    const rows = new Map<string, { ad: Run["ads"][number]; queries: Set<string> }>();
    for (const ad of [...run.ads, ...(run.keywordAds ?? run.candidates)]) {
      const id = ad.platform + ":" + ad.id;
      const row = rows.get(id) ?? { ad, queries: new Set<string>() };
      row.queries.add(ad.watch);
      rows.set(id, row);
    }
    const summary = {
      run: run.id,
      country: run.country,
      date: run.date,
      uniqueAds: rows.size,
      verifiedPageAds: run.ads.length,
      keywordSightings: run.keywordAds?.length ?? null,
    };
    append({ type: "coverage", ...summary, coverage: run.coverage });
    for (const { ad, queries } of rows.values()) {
      const { id, owner, platform, name, date, url, fields } = ad;
      append({
        type: "ad",
        run: run.id,
        id,
        owner,
        platform,
        name,
        date,
        url,
        fields,
        queries: [...queries],
        missingCopy: !Object.entries(fields).some(
          ([k, v]) => v && /headline|body|description|carousel/.test(k),
        ),
      });
    }
    return summary;
  });
  return { body: lines.join("\n") + "\n", summaries, bytes };
}

export async function loadRuns(db: Store, input: Results) {
  const primary = input.run ?? (await db.get<Job>("collector"))?.last?.id;
  if (!primary || primary === input.compareRun) throw Error("Choose distinct saved runs from history.");
  return Promise.all(
    [primary, ...(input.compareRun ? [input.compareRun] : [])].map(async (id) => {
      const run = await db.run(id);
      if (!run) throw Error("Unknown run. Check history.");
      return run;
    }),
  );
}
