import { test } from "node:test";
import assert from "node:assert/strict";
import { linkedinSource, type Post } from "@melon/tool-providers/linkedin";
import { assess, screen } from "../agent/lib/screen";

const now = Date.parse("2026-12-16T12:00Z");
const posts = (counts: (number | undefined)[], age = 1) => ({
  incomplete: false,
  skipped: 0,
  items: counts.map((reactions, i): Post => ({
    url: "https://www.linkedin.com/posts/demo-" + i,
    text: "test",
    reactions,
    published: new Date(now - (age + i) * 86400000).toISOString(),
  })),
});
test("90 day boundary, limited evidence, missing counts and outliers", () => {
  assert.equal(assess(posts([30], 91), now).status, "inactive");
  assert.equal(assess(posts([30], 90), now).status, "small_sample");
  assert.equal(assess(posts([3, 5, 4, 0, 500]), now).status, "low_engagement");
  assert.equal(assess(posts([undefined, undefined]), now).medianReactions, null);
  assert.equal(assess(posts([10, 14, 30, 40]), now).medianReactions, 22);
  assert.equal(assess(posts([]), now).status, "no_posts");
  const unknown = posts([10]);
  unknown.items[0].published = "";
  assert.equal(assess(unknown, now).status, "unknown_dates");
});
test("screening isolates failures and skips low-signal sources before paid participant calls", async () => {
  const source = {
    async posts(url: string) {
      if (url === "failed") throw Error("offline");
      if (url === "old") return posts([20], 91);
      return url === "quiet" ? posts([3, 4, 5]) : posts([15, 12, 30, 6, 9, 10]);
    },
    async events(): Promise<never> {
      throw Error("unexpected participant request");
    },
  };
  const names = ["old", "quiet", "failed", "active"];
  const { initial, checks } = await screen(source, names, () => true, false, now);
  assert.deepEqual([...initial.keys()], ["active"]);
  assert.equal(initial.get("active")?.items.length, 5);
  assert.deepEqual(
    checks.map((c) => c.status),
    ["inactive", "low_engagement", "unavailable", "active"],
  );
  const override = await screen(source, names, () => true, true, now);
  assert.equal(override.initial.get("old")?.items.length, 0);
  assert.ok(override.initial.has("quiet"));
  assert.ok(!override.initial.has("failed"));
});
test("Monid company and person payloads normalize nested dates, distinct activities and reactions", async () => {
  const link = "https://www.linkedin.com/posts/demo_topic-activity-1234-test";
  const api = linkedinSource({
    async run(_, endpoint) {
      return endpoint.endsWith("company-posts")
        ? {
            elements: [
              {
                linkedinUrl: link,
                postedAt: { timestamp: now },
                engagement: { likes: 0, comments: 3 },
              },
            ],
          }
        : {
            items: [
              {
                postUrl: link,
                publishedAt: new Date(now).toISOString(),
                reactionCount: 22,
                commentCount: 4,
              },
              { postUrl: link.replace("topic", "duplicate") },
              {
                postUrl: link.replace("demo", "other").replace("1234", "9999"),
                reactionCount: 5000,
              },
            ],
          };
    },
  });
  const company = await api.posts("https://www.linkedin.com/company/demo");
  assert.equal(company.items[0].published, new Date(now).toISOString());
  assert.equal(company.items[0].reactions, 0);
  assert.equal(company.items[0].comments, 3);
  const person = await api.posts("https://www.linkedin.com/in/demo");
  assert.equal(person.items.length, 1);
  assert.equal(person.items[0].reactions, 22);
});

test("screening stops at a rate limit and identifies the deferred profiles", async () => {
  let requests = 0;
  const result = await screen(
    {
      async posts() {
        if (++requests === 2) throw Error("Provider rate limited (HTTP 429)");
        return posts([20]);
      },
      async events() {
        throw Error("unexpected");
      },
    },
    ["active", "limited", "later"],
    () => true,
    false,
    now,
  );
  assert.equal(requests, 2);
  assert.equal(result.calls, 2);
  assert.equal(result.limited, true);
  assert.deepEqual(
    result.checks.map((c) => c.status),
    ["small_sample", "rate_limited", "deferred"],
  );
});
