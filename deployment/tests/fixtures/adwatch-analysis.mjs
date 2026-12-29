import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import assert from "node:assert/strict";

export function seed(work, team) {
  const db = new DatabaseSync(join(work, "workbench.sqlite"));
  db.exec(
    "CREATE TABLE adwatch_data (scope TEXT, id TEXT, body TEXT, stamp BIGINT, lease TEXT, expires BIGINT DEFAULT 0, PRIMARY KEY(scope,id))",
  );
  let previous;
  for (const [index, id] of ["before", "after"].entries()) {
    const date = "2026-12-0" + (1 + index) + "T10:00:00Z";
    const ads = Array.from({ length: 500 }, (_, i) => {
      const owner = i % 2 ? "10" : "20";
      return {
        id: String(1000 + i),
        owner,
        name: i % 2 ? "Beacon" : "Northwind",
        platform: "meta",
        watch: "meta:page:" + owner,
        date,
        dates: { headline: date },
        fields:
          i === 0 ? {} : { headline: i % 2 && i < (index ? 200 : 40) ? "Free migration" : "Book a demo" },
        url: "https://www.facebook.com/ads/library/?id=" + (1000 + i),
      };
    });
    const coverage = ["meta:page:10", "meta:page:20", "meta:keyword:CRM", "linkedin:keyword:CRM"].map(
      (watch, i) => ({
        watch,
        ids: i === 3 ? [] : ["receipt" + i],
        status: i === 3 ? "failed" : "sampled",
        returned: i === 3 ? 0 : i === 2 ? 10 : 250,
      }),
    );
    const run = {
      id,
      country: "US",
      date,
      coverage,
      ads,
      keywordAds: ads.slice(0, 10).map((ad) => ({ ...ad, watch: "meta:keyword:CRM" })),
      changes: previous
        ? ads.flatMap((after, i) =>
            previous[i].fields.headline === after.fields.headline
              ? []
              : [{ kind: "edited", before: previous[i], after, fields: ["headline"] }],
          )
        : [],
      candidates: [],
      alerts: [],
      baseline: previous ? [] : coverage.filter((c) => c.status !== "failed").map((c) => c.watch),
      calls: 4,
    };
    assert.equal(run.changes.length, index ? 80 : 0);
    previous = ads;
    db.prepare("INSERT INTO adwatch_data(scope,id,body,stamp) VALUES (?, ?, ?, ?)").run(
      "adwatch:" + team,
      "run:" + id,
      JSON.stringify(run),
      index + 1,
    );
  }
  db.close();
}
export function later(work) {
  const db = new DatabaseSync(join(work, "workbench.sqlite"));
  const { scope, body } = db.prepare("SELECT scope,body FROM adwatch_data WHERE id='run:after'").get();
  const run = JSON.parse(body);
  run.id = "later";
  run.date = "2026-12-03T10:00:00Z";
  run.ads[101].fields.headline = "Demo";
  db.prepare("INSERT INTO adwatch_data(scope,id,body,stamp) VALUES (?, ?, ?, ?)").run(
    scope,
    "run:later",
    JSON.stringify(run),
    3,
  );
  db.close();
}
export const page = {
  provider: "meta_ad_library",
  id: "receipt",
  mode: "keyword",
  query: "staffing",
  country: "US",
  active_only: true,
  ads: [{ archive_id: "123", page_id: "42", page_name: "Beacon", headline: "Migration included" }],
  pages: [],
  failed_pages: [],
  truncation: [],
  partial: false,
  truncated: false,
  resolved_page: null,
  timings: { queue_ms: 0, upstream_ms: 1, total_ms: 1 },
  complete: true,
};
export function scripted() {
  const loaded = new Set();
  let step = 0,
    briefSaved = false,
    isolationChecked = false,
    webStarted = false,
    analystStarted = false,
    focusRead = false;
  return (messages, names) => {
    const bash = names.find((n) => n === "bash" || n === "adwatch__bash");
    assert.ok(bash, names.join(","));
    const result = messages.at(-1).content;
    const role = names.includes("adwatch__manage") ? "lead" : "analyst";
    const hasResults = names.includes(role === "lead" ? "adwatch__results" : "results");
    if (hasResults && !loaded.has(role)) {
      loaded.add(role);
      const name = role === "lead" ? "adwatch__analyze" : "analyze";
      assert.ok(JSON.stringify(messages).includes("/skills/" + name + "/SKILL.md"));
      return ["eve__skill", { name }];
    }
    if (!hasResults) {
      assert.doesNotMatch(JSON.stringify(messages), /Profile exported ads/);
      const web = names.find((n) => n.endsWith("web_answer"));
      assert.ok(web, names.join(","));
      assert.ok(!names.some((n) => /ad_library|manage|schedule|focus|results/.test(n)));
      if (!isolationChecked) {
        isolationChecked = true;
        return [bash, { command: "cat documents/brief.md" }];
      }
      if (!String(result).includes("device-makers-812")) {
        assert.doesNotMatch(result, /analyst-brief-142/);
        assert.match(result, /No workspace grant|No such file or directory/);
        assert.ok(names.includes("workflow"), names.join(","));
        return ["workflow", {
          js: `const page = await tools.${web}({query: "example.com target audience"}); return JSON.stringify(page).includes("device-makers-812") ? "device-makers-812" : "missing evidence";`,
        }];
      }
      assert.match(result, /device-makers-812/);
      return "Verified public research.";
    }
    if (names.includes("adwatch__manage")) {
      assert.ok(names.includes("adwatch__ad_analyst"), names.join(","));
      if (!briefSaved) {
        briefSaved = true;
        return [
          bash,
          {
            command:
              "echo strategy.md > documents/CONTEXT.md && echo Beacon switching costs > documents/strategy.md && echo analyst-brief-142 > documents/brief.md && cat documents/brief.md",
          },
        ];
      }
      if (!webStarted) {
        assert.match(result, /analyst-brief-142/);
        webStarted = true;
        return ["adwatch__web_researcher", { message: "Research https://example.com" }];
      }
      if (!analystStarted) {
        if (!JSON.stringify(messages).includes("Verified public research.")) return ["eve__task_wait", {}];
        analystStarted = true;
        return [
          "adwatch__ad_analyst",
          { message: "Explore staffing and compare before and after. Save a report and script." },
        ];
      }
      if (step < 4) return ["eve__task_wait", {}];
      if (step === 4 && JSON.stringify(messages).includes("Comparison saved.")) return "Comparison saved.";
    } else {
      assert.ok(
        !names.some((n) =>
          /manage|schedule|web_researcher|ad_analyst|no_reply|web_answer|web_search|web_fetch|workflow/.test(
            n,
          ),
        ),
        names.join(","),
      );
      for (const name of ["focus", "results", "ad_library"]) assert.ok(names.includes(name), names.join(","));
      if (!focusRead) {
        focusRead = true;
        return ["focus", {}];
      }
      if (!step) assert.match(JSON.parse(result).revision, /^[a-f0-9]{64}$/);
    }
    switch (step++) {
      case 0:
        return ["ad_library", { platform: "meta", country: "US", keyword: "staffing" }];
      case 1:
        assert.match(result, /Migration included/);
        return ["results", { section: "export", run: "before", compareRun: "after" }];
      case 2: {
        const data = JSON.parse(result);
        assert.match(data.path, /^\/workspace\/ads-[a-f0-9-]+\.jsonl$/);
        assert.deepEqual(
          data.summaries.map((r) => r.uniqueAds),
          [500, 500],
        );
        return [
          bash,
          {
            command: `set -e
grep -q analyst-brief-142 documents/brief.md
mv documents/brief.md documents/shadow.md
rm documents/shadow.md
sed 's/^phrase=""$/phrase="free migration"/' "/workspace/skills/analyze/scripts/analyze.sh" > documents/compare.sh
bash documents/compare.sh ${data.path} > documents/report.md
jq -c '{matchedCopyEdits,periods:[.periods[]|{groups:[.groups[]|{name,known,matches}]}]}' documents/report.md`,
          },
        ];
      }
      case 3: {
        const analysis = JSON.parse(result);
        assert.equal(analysis.matchedCopyEdits, 80);
        assert.deepEqual(
          analysis.periods.map((p) => p.groups.find((g) => g.name === "Beacon").matches),
          [20, 100],
        );
        assert.equal(analysis.periods[1].groups.find((g) => g.name === "Northwind").known, 249);
        return "Comparison saved.";
      }
      case 4:
        return ["adwatch__focus", {}];
      case 5:
        assert.equal(JSON.parse(result).body, "Staffing agencies");
        return ["adwatch__results", { section: "export", run: "later" }];
      case 6: {
        const path = JSON.parse(result).path;
        return [
          bash,
          {
            command: `set -e
grep -q switching documents/strategy.md
grep -q strategy documents/CONTEXT.md
grep -q Reviewed documents/report.md
bash documents/compare.sh ${path} > variant.json
bash "/workspace/skills/adwatch__analyze/scripts/analyze.sh" ${path} "free migration" > original.json
diff original.json variant.json
cat variant.json`,
          },
        ];
      }
      case 7:
        assert.equal(JSON.parse(result).periods[0].groups.find((g) => g.name === "Beacon").matches, 99);
        return "Report reopened.";
      default:
        throw Error("Unexpected model request");
    }
  };
}
export async function verifyDocs(root) {
  const headers = { origin: root, "x-melon-workbench": "dashboard", "content-type": "application/json" };
  const catalog = await fetch(root + "/api/catalog", { headers }).then((r) => r.json());
  const def = catalog.find((d) => d.id === "competitor-ad-monitor");
  const [skill] = def.skillBundles;
  assert.equal(skill.name, "Analyze");
  assert.deepEqual(Object.keys(skill.guides).sort(), ["ad_analyst", "coordinator"]);
  assert.match(skill.guides.ad_analyst, /skills\/analyze\/scripts/);
  assert.match(skill.guides.coordinator, /skills\/adwatch__analyze\/scripts/);
  assert.match(skill.files["scripts/analyze.sh"], /matchedCopyEdits/);
  const roles = (name) =>
    def.capabilities
      .find((t) => t.name === name)
      ?.roleIds?.slice()
      .sort();
  for (const name of ["manage", "schedule", "ad_analyst", "focus", "results", "ad_library"])
    assert.deepEqual(roles("adwatch__" + name), ["coordinator"]);
  for (const name of ["focus", "results", "ad_library"]) assert.deepEqual(roles(name), ["ad_analyst"]);
  assert.deepEqual(roles("web_answer"), ["web_researcher"]);
  assert.match(def.roles.find((r) => r.id === "ad_analyst").systemInstructions, /denominators/);
  assert.match(def.roles.find((r) => r.id === "coordinator").runtimeContext, /digest/);
  const path = root + "/api/workspaces/competitor-ad-monitor?view=shared";
  assert.equal(def.scheduling.state, "checks_only");
  assert.ok(def.hasResults);
  const tables = [];
  for (const resource of def.resources.filter(r => !r.folder)) {
    const url = root + "/api/conversations?agent=competitor-ad-monitor&results=1&resource=" + resource.id;
    const [table] = await fetch(url, { headers }).then(r => r.json());
    assert.equal(table.id, resource.id);
    tables.push(table);
  }
  assert.deepEqual(
    tables.map((t) => t.id),
    ["watches", "checks", "changes"],
  );
  assert.equal(tables[1].rows.length, 2);
  assert.equal(tables[2].rows.length, 80);
  assert.match(tables[2].rows[0][3].href, /facebook.com/);
  assert.match(JSON.stringify(tables[1]), /failed/);
  const brief = path.replace("view=shared", "view=knowledge/brief");
  const current = await fetch(brief + "&file=brief.md", { headers }).then((r) => r.json());
  assert.equal(current.body, "");
  const update = (body, path = "brief.md") =>
    fetch(brief, { method: "POST", headers, body: JSON.stringify({ body, path, parent: current.revision }) });
  assert.equal((await update("Staffing agencies")).status, 200);
  assert.equal((await update("stale")).status, 409);
  assert.equal((await update("x".repeat(4001))).status, 413);
  assert.equal((await update("x", "other.md")).status, 403);
  const doc = await fetch(path + "&file=report.md", { headers }).then((r) => r.json());
  assert.match(doc.body, /100/);
  assert.equal(
    (await fetch(path.replace("view=shared", "view=other") + "&file=report.md", { headers })).status,
    403,
  );
  const edit = (suffix) =>
    fetch(path, {
      method: "POST",
      headers,
      body: JSON.stringify({ path: "report.md", parent: doc.revision, body: doc.body + suffix }),
    });
  assert.ok((await edit("Reviewed")).ok);
  assert.equal((await edit("Stale")).status, 409);
}

export async function prepareStrategy(root) {
  const headers = { origin: root, "x-melon-workbench": "dashboard", "content-type": "application/json" };
  const base = root + "/api/workspaces/competitor-ad-monitor?view=";
  for (const [view, path, body] of [
    [
      "knowledge/brief",
      "brief.md",
      "Our buyers are staffing agencies. Their biggest worry is losing candidate history.",
    ],
    ["shared", "CONTEXT.md", "[Decisions](strategy.md)"],
    [
      "shared",
      "strategy.md",
      "We selected Beacon for its white-glove onboarding, which may address switching risk. Review saved checks before and after before making claims.",
    ],
  ]) {
    const current = await fetch(base + view + "&file=" + path, { headers });
    const parent = current.ok ? (await current.json()).revision : null;
    assert.ok(
      (await fetch(base + view, { headers, method: "POST", body: JSON.stringify({ path, parent, body }) }))
        .ok,
    );
  }
}
export async function smoke(work, root, ask) {
  if (process.argv.includes("--strategy")) {
    const revision = async (path) => {
      const headers = {origin:root,"x-melon-workbench":"dashboard"};
      const response=await fetch(root+"/api/workspaces/competitor-ad-monitor?view=shared&file="+path,{headers});
      assert.ok(response.ok);
      return (await response.json()).revision;
    };
    const snapshot=()=>Promise.all(["strategy.md","CONTEXT.md"].map(revision));
    const prior=await snapshot();
    const answer = await ask(
      "Why did we select Beacon? Use saved runs before and after. What changed and what should we test for our buyers? Cite an ad and a limitation. No external searches or changes.",
      0,
    );
    console.log("Strategy", answer);
    assert.deepEqual(await snapshot(),prior,"Read-only request changed team notes");
    for (const pattern of [
      /white.glove|onboarding/i,
      /candidate|staffing/i,
      /migration/i,
      /facebook\.com\/ads\/library/i,
      /sampl|coverage|partial|incomplete/i,
    ])
      assert.match(answer, pattern);
    return;
  }
  const delegate = process.argv.includes("--delegate");
  const direct = process.argv.includes("--direct");
  assert.ok(!(direct && delegate), "Choose one routing mode");
  const spot = process.argv.includes("--spot-check");
  const routing = delegate
    ? "Use the ad_analyst tool first. Have that analyst perform the entire comparison. Wait for the result and relay it. Do not analyze the data yourself. "
    : direct
      ? "Do this yourself without delegation. "
      : "";
  const start = Date.now();
  const task = spot
    ? "Look up ad ID 1199 in saved runs before and after. What exact wording changed and does it prove a new campaign launched? Cite the original ad URL. Reply in two sentences. No external searches, saved files or monitoring changes."
    : "Use only saved runs before and after. Compare how often Beacon and Northwind mention free migration in their ads across these two periods. Calculate counts and denominators from exported data, account for duplicates and missing coverage. Save a reproducible script as compare.sh and a brief report as report.md under /workspace/documents. No external searches or changes to monitoring.";
  const answer = await ask(routing + task, 0);
  console.log("Comparison", Math.round((Date.now() - start) / 1000), answer);
  const repeatStart = Date.now();
  const follow = spot
    ? undefined
    : await ask(
        "Rerun the saved script using the same two datasets. What changed for Beacon? Be concise.",
        1,
      );
  if (!spot) console.log("Repeat", Math.round((Date.now() - repeatStart) / 1000), follow);
  const headers = { origin: root, "x-melon-workbench": "dashboard" };
  const get = (path) => fetch(root + path, { headers }).then((r) => r.json());
  const [chat] = await get("/api/conversations?agent=competitor-ad-monitor");
  const activity = await get("/api/conversations/" + chat.id + "?activity=1");
  const tools = activity.agents.flatMap((a) => a.tools);
  console.log(
    "Calls",
    tools.map((t) => [t.name, t.status]),
    "usage",
    activity.usage,
  );
  console.log(
    "Tools per session",
    activity.agents.map((a) => a.tools.length),
  );
  if (delegate || direct) {
    assert.equal(
      tools.some((t) => t.name === "ad_analyst" && t.status === "completed"),
      delegate,
    );
    if (delegate)
      assert.ok(
        activity.agents
          .slice(1)
          .some((a) => a.tools.some((t) => t.name === "results" && t.status === "completed")),
      );
  }
  assert.ok(!tools.some((t) => ["ad_library", "manage", "schedule", "web_researcher"].includes(t.name)));
  if (spot) {
    assert.match(answer, /book a demo/i);
    assert.match(answer, /free migration/i);
    assert.match(answer, /facebook\.com\/ads\/library\/\?id=1199/);
    assert.ok(!tools.some((t) => ["write_file", "edit_file"].includes(t.name)));
    return;
  }
  for (const name of ["report.md", "compare.sh"]) {
    const doc = await get("/api/workspaces/competitor-ad-monitor?view=shared&file=" + name);
    assert.ok(doc.body?.length);
    console.log(name, doc.body.slice(0, 1600));
    if (name === "report.md") {
      for (const count of [20, 100, 250, 249]) assert.match(doc.body, new RegExp("\\b" + count + "\\b"));
    }
  }
  assert.match(follow, /\b100\b/);
}
