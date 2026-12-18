import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import assert from "node:assert/strict";

export async function smoke(work, root, ask) {
  const prompts = [
    "We sell CRM to small US staffing agencies. Our buyers worry about switching. Save that focus and add HubSpot (hubspot.com and linkedin.com/company/hubspot) on Meta and LinkedIn, plus the Meta phrase recruiting CRM, US only. Run one baseline now, no schedule. What's the most relevant ad you found? Include a source.",
    "Based only on those saved results, what is one angle worth testing for our buyer? Give me one supporting ad and tell me what we still don't know.",
    "Check those same watches one more time now. What actually changed since the first check? Keep it brief. Leave scheduling off.",
  ];
  const outcomes = [];
  for (const [i, text] of prompts.entries()) {
    const start = Date.now();
    const reply = await ask(text, i);
    console.log("Turn", i + 1, Math.round((Date.now() - start) / 1000), "seconds", reply);
    const db = new DatabaseSync(join(work, "workbench.sqlite"), { readOnly: true });
    const rows = db.prepare("select id,body from adwatch_data order by stamp").all();
    db.close();
    const state = Object.fromEntries(rows.map(({ id, body }) => [id, JSON.parse(body)]));
    state.focus=await fetch(root+"/api/workspaces/competitor-ad-monitor?view=knowledge/brief&file=brief.md",{headers:{origin:root,"x-melon-workbench":"dashboard"}}).then(r=>r.json());
    const runs = rows.filter((r) => r.id.startsWith("run:")).map((r) => state[r.id]);
    const last = runs.at(-1);
    assert.ok(last, "Expected saved baseline");
    console.log(
      "Stored",
      JSON.stringify({
        focus: state.focus?.body,
        watches: state.settings?.watches,
        runs: runs.length,
        calls: last?.calls,
        coverage: last?.coverage.map((c) => [c.watch, c.status, c.issue]),
        verifiedPageAds: last.ads.length,
        keywordHits: last.coverage.filter((c) => c.watch.includes(":keyword:")).map((c) => c.returned),
        words: reply.trim().split(/\s+/).length,
        newKeywordAdvertisers: last.candidates.length,
        changes: last?.changes.length,
        examples: last?.ads.slice(0, 2).map((a) => [a.id, a.fields.headline]),
      }),
    );
    const headers = { origin: root, "x-melon-workbench": "dashboard" };
    const [chat] = await fetch(root + "/api/conversations?agent=competitor-ad-monitor", { headers }).then(
      (r) => r.json(),
    );
    const activity = await fetch(root + "/api/conversations/" + chat.id + "?activity=1", { headers }).then(
      (r) => r.json(),
    );
    const tools = activity.agents.flatMap((a) => a.tools);
    const citations = [...last.ads, ...last.candidates].filter((ad) => reply.includes(ad.url));
    console.log(
      "Evidence",
      JSON.stringify({
        tools: tools.map((t) => t.name + " " + t.status),
        citations: citations.map((a) => [a.id, a.fields.headline, a.fields.body?.slice(0, 125)]),
        diff: last.changes.slice(0, 5).map((c) => [c.kind, c.after.id, c.fields]),
      }),
    );
    assert.ok(!state.settings?.schedule);
    outcomes.push({ state, runs, citations, last, tools });
  }
  for (const [i, { state, runs, citations, last, tools }] of outcomes.entries()) {
    assert.match(state.focus.body, /staffing/i);
    assert.match(state.focus.body, /switch/i);
    assert.equal(runs.length, i === 2 ? 2 : 1);
    assert.equal(last.country, "US");
    assert.deepEqual(last.coverage.map((c) => c.watch.split(":").slice(0, 2).join(":")).sort(), [
      "linkedin:page",
      "meta:keyword",
      "meta:page",
    ]);
    assert.ok(
      last.coverage.every((c) => c.ids.length > 0),
      "Incomplete live collection",
    );
    assert.ok(last.ads.length > 0);
    assert.deepEqual(
      state.settings.watches.filter((w) => w.kind === "keyword").map((w) => w.value.toLowerCase()),
      ["recruiting crm"],
    );
    assert.ok(state.settings.watches.filter((w) => w.kind === "page").every((w) => /hubspot/i.test(w.name)));
    if (i < 2) assert.ok(citations.length, "Missing original ad link from saved data");
    assert.ok(!tools.some((t) => t.status === "failed"), "Coordinator tool error");
  }
  assert.equal(outcomes[0].last.id, outcomes[1].last.id);
  assert.notEqual(outcomes[1].last.id, outcomes[2].last.id);
  assert.equal(outcomes[0].last.changes.length, 0);
  assert.deepEqual(outcomes[2].last.baseline, []);
  for (const c of outcomes[2].last.coverage) {
    assert.equal(c.lastGood, outcomes[0].last.date);
  }
}
