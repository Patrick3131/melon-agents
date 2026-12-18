import { test } from "node:test";
import assert from "node:assert/strict";
import { service, installationDB } from "../host/service";
import { ad, watch, memory, runtime, operator } from "./fixture";
import { checkReport, report } from "../agent/lib/evidence";
import { start, step, emptyHistory, finish } from "../agent/lib/collector";

process.env.DISCOVERY_BASE_URL = "https://example.com";
const signal = new AbortController().signal;
test("one edit serializes both resolutions and preserves unrelated watches", async () => {
  const sql = memory();
  let active = 0,
    peak = 0;
  const rt = runtime(async () => ({ ads: [], receipt: "abc" }));
  const host = service(sql, {
    ...rt,
    discovery: () => ({
      ...rt.discovery(signal),
      async resolve({ platform, country, company }) {
        peak = Math.max(peak, ++active);
        await Promise.resolve();
        active--;
        return { country, receipt: "abc", watch: { ...watch, platform, source: company } };
      },
    }),
  });
  await host.manage(
    operator,
    { action: "edit", add: [{ platform: "meta", keyword: "recruiting CRM" }] },
    signal,
  );
  await host.manage(
    operator,
    {
      action: "edit",
      add: [
        { platform: "meta", company: "example.com" },
        { platform: "linkedin", company: "linkedin.com/company/example" },
      ],
    },
    signal,
  );
  const settings = await installationDB(sql).settings();
  assert.equal(peak, 1);
  assert.deepEqual(
    settings.watches.map((w) => w.platform),
    ["meta", "meta", "linkedin"],
  );
  assert.equal(settings.revision, 2);
  await assert.rejects(host.manage(operator, { action: "edit", remove: ["meta:page:42"] }, signal));
  await host.manage(operator, { action: "edit", remove: ["meta:page:42"], revision: 2 }, signal);
  assert.equal((await installationDB(sql).settings()).watches.length, 2);
});
test("failed replacement preserves the previous list and offers an actionable gap", async () => {
  const sql = memory(),
    db = installationDB(sql);
  await db.change((s) => {
    s.watches = [watch];
  });
  const rt = runtime(async () => ({ ads: [], receipt: "abc" }));
  const host = service(sql, {
    ...rt,
    discovery: () => ({
      ...rt.discovery(signal),
      async resolve() {
        throw Object.assign(Error("sensitive"), { serverCode: "page_not_found" });
      },
    }),
  });
  const result = await host.manage(
    operator,
    {
      action: "edit",
      revision: 1,
      remove: ["meta:page:42"],
      add: [{ platform: "meta", company: "missing.example" }],
    },
    signal,
  );
  assert.match(JSON.stringify(result), /page_not_found/);
  assert.doesNotMatch(JSON.stringify(result), /sensitive/);
  assert.deepEqual((await db.settings()).watches, [watch]);
});
test("late evidence is discoverable without fetching every page, edits retain prior source dates", async () => {
  const history = emptyHistory();
  const sample = async (body: string, date: number) => {
    const progress = start("id", { country: "US", watches: [watch] }, history);
    const ads = Array.from({ length: 25 }, (_, i) => ({ ...ad, id: String(i) }));
    await step(
      progress,
      history,
      async () => ({
        ads: [
          ...ads,
          { ...ad, id: "99", fields: { headline: "Automatic setup", body, "card 0 body": body } },
        ],
        receipt: "a",
        gap: "sampled",
      }),
      {},
      date,
    );
    return finish(progress, history);
  };
  const first = await sample("Imports your contacts", 1000);
  assert.deepEqual(checkReport(first).headlines["meta:page:42"], ["Book a demo", "Automatic setup"]);
  const matches = report(first, { section: "ads", terms: ["migration", "CONTACTS"] });
  assert.equal(matches.total, 1);
  assert.equal(matches.rows[0].id, "99");
  assert.doesNotMatch(JSON.stringify(matches), /card 0/);
  assert.match(JSON.stringify(report(first, { adId: "99" })), /card 0 body/);
  const second = await sample("Setup assistance included", 2000);
  const edits = report(second, { terms: ["contacts"] });
  assert.equal(edits.total, 1);
  assert.match(JSON.stringify(edits), /1970-01-01T00:00:01/);
});
test("transient verification defers a network, then retries once before saving", async () => {
  const sql = memory(),
    calls: string[] = [];
  const rt = runtime(async () => ({ ads: [], receipt: "a" }));
  const host = service(sql, {
    ...rt,
    discovery: () => ({
      ...rt.discovery(signal),
      async resolve({ platform, country }) {
        calls.push(platform);
        if (calls.length === 1) throw { status: 429 };
        return { watch: { ...watch, platform }, country, receipt: "abc" };
      },
    }),
  });
  await host.manage(
    operator,
    {
      action: "edit",
      add: [
        { platform: "meta", company: "example.com" },
        { platform: "linkedin", company: "linkedin.com/company/example" },
      ],
    },
    signal,
  );
  assert.deepEqual(calls, ["meta", "linkedin", "meta"]);
  assert.equal((await installationDB(sql).settings()).watches.length, 2);
});
test("returning keyword matches stay visible in coverage without repeated alerts", async () => {
  const history = emptyHistory();
  for (const count of [1, 0]) {
    const p = start(
      "id",
      { country: "US", watches: [{ platform: "meta", kind: "keyword", value: "CRM" }] },
      history,
    );
    await step(p, history, async () => ({ ads: [ad], receipt: "a" }), {}, 1000);
    const report = checkReport(finish(p, history));
    assert.equal(report.newKeywordAdvertisers, count);
    assert.equal(report.verifiedPageAds, 0);
    assert.deepEqual(
      report.coverage.map((c) => "keywordHits" in c && c.keywordHits),
      [1],
    );
  }
});
