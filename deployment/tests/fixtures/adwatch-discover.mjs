import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import assert from "node:assert/strict";
export async function smoke(work, root, ask) {
  const headers = { origin: root, "x-melon-workbench": "dashboard" };
  const start = Date.now();
  const answer = await ask(
    "Our website is https://www.pipedrive.com/. Research our business and find two credible alternatives for US buyers. Explore fresh public ads, show dated ad links, identify a testable opportunity and propose what to monitor. Save a sourced report as discovery.md in the shared workspace. Research only, no configuration changes.",
    0,
  );
  console.log("Website trial", Math.round((Date.now() - start) / 1000), answer);
  const readRows = () => {
    const db = new DatabaseSync(join(work, "workbench.sqlite"), { readOnly: true });
    try {
      return db.prepare("select id,body from adwatch_data order by id").all();
    } finally {
      db.close();
    }
  };
  const initial = readRows();
  const follow = await ask(
    "From the saved report only, what is the most important uncertainty? No fresh searches.",
    1,
  );
  console.log("Follow-up", follow);
  const get = (path) => fetch(root + path, { headers }).then((r) => r.json());
  const [chat] = await get("/api/conversations?agent=competitor-ad-monitor");
  const activity = await get("/api/conversations/" + chat.id + "?activity=1");
  const tools = activity.agents.flatMap((a) => a.tools);
  console.log(tools.map((t) => [t.name, t.status]));
  const rows = readRows();
  assert.deepEqual(rows, initial, "Saved follow-up changed collector state");
  assert.ok(
    rows.every((r) => r.id === "collector" || (r.id==="focus" && JSON.parse(r.body).migrated===true)),
    "Unexpected configuration or collection",
  );
  const job = JSON.parse(rows.find((r) => r.id === "collector").body);
  assert.ok(!job.last && !job.progress);
  assert.ok(tools.some((t) => t.name === "ad_library" && t.status === "completed"));
  const doc = await get("/api/workspaces/competitor-ad-monitor?view=shared&file=discovery.md");
  console.log("Report", doc.body?.slice(0, 2000));
  console.log("Saved bytes", doc.body?.length, "exploration starts", job.explorationStarts.length);
  assert.match(doc.body, /facebook\.com\/ads\/library|linkedin\.com\/ad-library/);
}
