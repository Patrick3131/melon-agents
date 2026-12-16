import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { Engagement, Source } from "@melon/tool-providers/linkedin";
import { empty, monitor } from "../agent/lib/monitor";

function database() {
  const db = new DatabaseSync(":memory:");
  return monitor(async (statement, args = []) => {
    const values: (string | number)[] = [];
    const q = statement.replace(/\$(\d+)/g, (_, n) => {
      values.push(args[Number(n) - 1]);
      return "?";
    });
    return db.prepare(q).all(...values);
  }, "T1/C1");
}

const profile = (name: string) => "https://www.linkedin.com/in/" + name;
const post = (n: number) => "https://www.linkedin.com/posts/fixture-" + n;
function event(name: string, comment = ""): Engagement {
  return {
    actor: name,
    profile: profile(name),
    name,
    headline: "Regulatory affairs",
    kind: comment ? "comment" : "reaction",
    evidence: comment || "LIKE",
    occurred: "",
    key: comment || "reaction",
  };
}

test("rank all matching people before paging and count unique people across overlapping groups", async () => {
  const db = database();
  const profiles = [profile("one"), profile("two")];
  await db.configure({ ...empty, profiles });
  const crowd = Array.from({ length: 25 }, (_, i) => event("p" + i));
  const source: Source = {
    async posts(watch) {
      return {
        items: (watch === profiles[0] ? [1, 2] : [3]).map((n) => ({
          url: post(n),
          text: "",
          published: "",
        })),
        incomplete: false,
        skipped: 0,
      };
    },
    async events(url, kind) {
      const items =
        url === post(1)
          ? [
              ...crowd,
              event("multiple"),
              event("cross"),
              event("quick", "Great"),
              event("expert", "How do you validate the search?"),
              { ...event("expert"), actor: "alternate-id" },
            ]
          : [event(url === post(2) ? "multiple" : "cross")];
      return { items: items.filter((e) => e.kind === kind), incomplete: true, skipped: 1 };
    },
  };
  await db.refresh(source, () => true);
  const result = await db.report();
  assert.equal(result.total, 29);
  assert.deepEqual(
    result.people.slice(0, 4).map((p) => p.name),
    ["cross", "multiple", "expert", "quick"],
  );
  assert.equal(result.people[2].events[0].kind, "comment");
  assert.deepEqual(result.stats, {
    commenters: 2,
    reactors: 28,
    onMultiplePosts: 2,
    acrossProfiles: 1,
  });
  const next = await db.report({ offset: 20 });
  assert.equal(next.people.length, 9);
  assert.deepEqual(next.stats, result.stats);
  assert.equal(new Set([...result.people, ...next.people].map((p) => p.name)).size, 29);
  const filtered = await db.report({ minProfiles: 2 });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.stats.reactors, 1);
  assert.equal(filtered.stats.commenters, 0);
  const preview = await db.preview(source, profiles[0], () => true);
  assert.equal(preview.total, 29);
  assert.equal(preview.people[0].name, "multiple");
  assert.equal(preview.stats.commenters, 2);
  assert.equal(preview.issues.length, 4);
  assert.equal(preview.calls, 5);
});

test("returning participants precede one-off reactors, without carrying old evidence into a digest", async () => {
  const db = database();
  await db.configure({ ...empty, profiles: [profile("one")] });
  let first = true;
  const source: Source = {
    async posts() {
      return {
        items: [{ url: post(1), text: "", published: "" }],
        incomplete: false,
        skipped: 0,
      };
    },
    async events(_url, kind) {
      const current = first
        ? [{ ...event("zed", "An earlier question about monitoring"), headline: "Old role" }]
        : [event("alex"), { ...event("zed"), headline: "New role" }];
      return { items: current.filter((e) => e.kind === kind), incomplete: false, skipped: 0 };
    },
  };
  const now = Date.now();
  await db.refresh(source, () => true, undefined, now);
  first = false;
  const run = await db.refresh(source, () => true, undefined, now + 1);
  const digest = await db.report({ run: run?.id });
  assert.equal(digest.people[0].name, "zed");
  assert.equal(digest.stats.commenters, 0);
  assert.equal(digest.run?.returning, 1);
  assert.equal(digest.run?.added, 1);
  assert.equal((await db.report()).people[0].headline, "New role");
});
