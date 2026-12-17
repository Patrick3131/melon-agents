import { withWorkspace } from "@melon/agent-runtime/workspace";
import { systemPrompt } from "@melon/agent-runtime";
import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { AssessWithTools, Json, RunContext, WorkHost, Item } from "@melon/agent-contract";
import { delegationTool } from "@melon/agent-runtime";
import type { withWebTools } from "@melon/tool-providers/web";
import { coordinateAudit } from "../agent/lib/coordinate";
import { providerCapabilities } from "../agent/lib/tool-catalog";
import { auditItemKey } from "../agent/lib/results";
import audit from "../definition";

type Ask = Parameters<AssessWithTools>[0];
const list = z.array(
  z.object({
    target: z.string(),
    saved: z.string().optional(),
    landingObservationId: z.string().optional(),
    observations: z.array(z.object({ id: z.string() })).optional(),
  }),
);
function call(request: Ask, name: string, args: Record<string, unknown> = {}) {
  const tool = request.tools.find((t) => t.name === name);
  assert.ok(tool, name);
  return tool.execute(args);
}
function submit(target: string, observation: string, status = "healthy", issue: string | null = null) {
  return {
    target,
    issue,
    comparisons: [
      {
        references: [0],
        status,
        observedOffer: null,
        advertisedOffer: null,
        evidence: "Checked this page",
        observations: [observation],
      },
    ],
  };
}
function fixture(assess: AssessWithTools, queue?: Item[]) {
  const saved = new Map<string, Json>(),
    checkpoints = new Map<string, Json>();
  const events: Json[] = [];
  let active = true;
  const ctx: RunContext = {
    report: async (_id, _name, d) => {
      events.push(d);
    },
    assessWithTools: assess,
    isActive: async () => active,
    inspectPage: (_key, fetch) => fetch(),
  };
  const host: WorkHost = {
    discover: () =>
      queue ? Promise.resolve(queue) : audit.expand!(audit.prepare(audit.definition.example)[0], ctx),
    scope: () => ctx,
    task: () => ctx,
    restored: async (t) => saved.get(auditItemKey(t.input)),
    commit: async (t, o) => {
      assert.equal(auditItemKey(t.input), auditItemKey(o));
      const key = auditItemKey(o);
      if (!saved.has(key)) saved.set(key, o);
      return saved.get(key)!;
    },
    checkpoint: async (id, v) => {
      if (v !== undefined) checkpoints.set(id, v);
      return checkpoints.get(id);
    },
  };
  return {
    host,
    saved,
    events,
    stop: () => {
      active = false;
    },
  };
}
const offline: typeof withWebTools = async (_s, run) => run([]);
const done = { summary: "Completed" };
test("a successful fresh recheck replaces a failed landing and cannot be submitted as missing", async () => {
  for (const firstStatus of [404, 503]) {
    const url = "https://shop.example/item";
    const item = { label: "Offer", input: { ad: "Offer", advertiser: "Store", url } };
    const { host, saved } = fixture(async (req) => {
      const { targets: [{ target }] } = z.object({ targets: list }).parse(await call(req, "discover_ads"));
      const [row] = list.parse(await call(req, "inspect_pages", { targets: [target] }));
      const [first, second] = row.observations!;
      assert.equal(row.landingObservationId, second.id);
      const save = (value: unknown) => call(req, "submit_findings", { findings: [value] });
      const missing = submit(target, first.id, "confirmed broken", "missing_page");
      missing.comparisons[0].observations.push(second.id);
      assert.match(JSON.stringify(await save(missing)), /two matching fresh/);
      assert.match(JSON.stringify(await save(submit(target, first.id))), /landing receipt/);
      assert.equal(saved.size, 0);
      await save(submit(target, second.id));
      const result = z.object({
        primaryObservationId: z.string(), status: z.string(), landingStatus: z.string(), finalUrl: z.string(),
      }).parse(saved.get(auditItemKey(item.input)));
      assert.deepEqual(result, {
        primaryObservationId: second.id, status: "healthy", landingStatus: "reachable", finalUrl: url,
      });
      return done;
    }, [item]);
    let attempts = 0;
    await coordinateAudit({}, host, async (_key, run) => run([{
      name: "inspect_page", inputSchema: {}, description: "Check",
      async execute() {
        const statusCode = ++attempts === 1 ? firstStatus : 200;
        return { finalUrl: url, fresh: true, navigationSucceeded: true, statusCode,
          title: statusCode === 200 ? "Shop" : "Page not found" };
      },
    }]));
    assert.equal(attempts, 2);
  }
});
test("lead can finish directly, correct invalid evidence and resume committed targets", async () => {
  let inspected = 0;
  const { host, saved } = fixture(async (req) => {
    assert.match(req.submissionFeedback!(done)!, /discover_ads/);
    const { targets } = z.object({ targets: list }).parse(await call(req, "discover_ads"));
    if (targets.every((t) => t.saved)) return done;
    assert.ok(req.submissionFeedback!(done));
    const rows = list.parse(await call(req, "inspect_pages", { targets: targets.map((t) => t.target) }));
    inspected++;
    assert.equal(rows[1].saved, "confirmed broken");
    assert.equal(rows[2].saved, "unverified");
    const id = rows[0].target,
      receipt = rows[0].observations![0].id;
    const save = (value: unknown) => call(req, "submit_findings", { findings: [value] });
    assert.match(
      JSON.stringify(await save(submit(id, receipt, "confirmed broken", "missing_page"))),
      /landing did not return/,
    );
    assert.match(JSON.stringify(await save(submit(id, "wrong-target"))), /receipt/);
    const bad = submit(id, receipt);
    bad.comparisons[0].references = [1];
    assert.match(JSON.stringify(await save(bad)), /exactly once/);
    await save(submit(id, receipt));
    assert.equal(req.submissionFeedback!(done), undefined);
    return done;
  });
  await coordinateAudit({}, host, offline);
  await coordinateAudit({}, host, offline);
  assert.equal(saved.size, 4);
  assert.equal(inspected, 1);
});
test("child gets scoped tools, no other target's receipts, and can reuse previous inspection", async () => {
  let other = "",
    childCalls = 0;
  const { host, saved, events } = fixture(async (req) => {
    const role = audit.definition.roles?.find((r) => r.id === req.actor?.role);
    const hosted = systemPrompt({ ...req, instructions: withWorkspace(req.instructions) });
    assert.ok(role?.systemInstructions && hosted.startsWith(role.systemInstructions));
    assert.doesNotMatch(systemPrompt(req), /\/workspace\/documents/);
    const advertised = [...audit.definition.capabilities!, ...providerCapabilities([])]
      .filter((t) => t.roleIds?.includes(role.id));
    // The runtime adds submit_assessment after the agent supplies its tools.
    assert.deepEqual(advertised.map((t) => t.name).sort(),
      [...req.tools.map((t) => t.name), "submit_assessment"].sort());
    if (req.actor?.role === "delegate") {
      childCalls++;
      assert.ok(!req.tools.some((t) => t.name === "delegate" || t.name === "discover_ads"));
      const target = z.object({ targets: list }).parse(req.input).targets[0].target;
      assert.match(JSON.stringify(await call(req, "get_evidence", { target: other })), /Unknown target/);
      const [row] = list.parse(await call(req, "inspect_pages", { targets: [target] }));
      await call(req, "submit_findings", { findings: [submit(target, row.observations![0].id)] });
      return done;
    }
    assert.equal(
      req.tools.find((t) => t.name === "delegate")!.description,
      advertised.find((t) => t.name === "delegate")!.description,
    );
    const ids = z
      .object({ targets: list })
      .parse(await call(req, "discover_ads"))
      .targets.map((t) => t.target);
    other = ids[1];
    const [page] = list.parse(await call(req, "inspect_pages", { targets: ids }));
    const result = await call(req, "delegate", { targets: [ids[0]], objective: "Check the price" });
    assert.deepEqual(result, { ...done, counts: { healthy: 1, "confirmed broken": 0, unverified: 0 } });
    const observation = page.observations![0].id;
    const receipt = await call(req, "get_evidence", { target: ids[0] });
    assert.deepEqual(
      z.object({ saved: z.string(), sources: z.array(z.string()) }).parse(receipt),
      { saved: "healthy", sources: [observation] },
    );
    const detail = await call(req, "get_evidence", { target: ids[0], observation });
    assert.match(JSON.stringify(detail), /Trail bag/);
    assert.equal(req.submissionFeedback!(done), undefined);
    return done;
  });
  await coordinateAudit({}, host, offline);
  assert.equal(childCalls, 1);
  assert.equal(saved.size, 4);
  assert.match(JSON.stringify(events), /actor-lead/);
});
test("delegate counts automatic and submitted verdicts once and checkpoints only the summary and counts", async () => {
  let childId = "";
  const expected = {
    summary: "The members preview needs sign-in.",
    counts: { healthy: 1, "confirmed broken": 1, unverified: 1 },
  };
  const { host, saved, events } = fixture(async (req) => {
    if (req.actor?.role === "delegate") {
      childId = req.actor.id;
      const { targets } = z.object({ targets: list }).parse(req.input);
      const rows = list.parse(await call(req, "inspect_pages", { targets: targets.map((t) => t.target) }));
      const remaining = rows.filter((t) => !t.saved);
      assert.equal(remaining.length, 1);
      const [row] = remaining;
      assert.ok(req.submissionFeedback!(done));
      await call(req, "submit_findings", { findings: [submit(row.target, row.observations![0].id)] });
      return { summary: expected.summary };
    }
    const { targets } = z.object({ targets: list }).parse(await call(req, "discover_ads"));
    const ids = targets.map((t) => t.target);
    const result = await call(req, "delegate", { targets: [...ids, ids[0]], objective: "Verify these offers" });
    assert.deepEqual(result, expected);
    assert.equal(req.submissionFeedback!(done), undefined);
    return done;
  });
  await coordinateAudit(audit.definition.example, host, offline);
  assert.equal(saved.size, 4);
  assert.ok(childId);
  assert.deepEqual(await host.checkpoint!(childId), expected);
  const decisions = events.filter(e => e && typeof e === "object" && "kind" in e && e.kind === "decision");
  assert.equal(decisions.length, 3);
  assert.equal(decisions.filter(e => z.object({
    initiator: z.literal("automatic"), evidence: z.string().min(1),
  }).safeParse(e).success).length, 2);
  const end = events.find((e) => e && typeof e === "object" && "kind" in e && e.kind === "actor-end");
  assert.deepEqual(end, { kind: "actor-end", status: "completed", output: expected });
});
test("out of order checks preserve variant identity, failed navigation stays unverified", async () => {
  const second = Promise.withResolvers<void>();
  const queue = [1, 2, 3].map((i) => ({
    label: "Offer",
    input: { ad: "Offer", advertiser: "Store", url: "https://shop.example/item?variant=" + i },
  }));
  const { host, saved } = fixture(async (req) => {
    const ids = z
      .object({ targets: list })
      .parse(await call(req, "discover_ads"))
      .targets.map((t) => t.target);
    const rows = list.parse(await call(req, "inspect_pages", { targets: ids }));
    for (const row of rows)
      if (!row.saved)
        await call(req, "submit_findings", { findings: [submit(row.target, row.observations![0].id)] });
    return done;
  }, queue);
  await coordinateAudit({}, host, async (_key, run) =>
    run([
      {
        name: "inspect_page",
        inputSchema: {},
        description: "Check",
        async execute({ url }) {
          if (String(url).endsWith("1")) await second.promise;
          if (String(url).endsWith("2")) { second.resolve(); throw new Error("offline"); }
          return { finalUrl: url, title: "Shop", fresh: true, navigationSucceeded: true, statusCode: 200 };
        },
      },
    ]),
  );
  assert.deepEqual(
    queue.map((t) => z.object({ status: z.string() }).parse(saved.get(auditItemKey(t.input))).status),
    ["healthy", "unverified", "healthy"],
  );
});
test("shared delegation supports unrelated tasks, cancels, rejects overlaps and restores a completed assignment", async () => {
  const { host, stop } = fixture(async () => done);
  let count = 0;
  const tool = delegationTool(
    host,
    "minutes",
    (t) => t === "transcript",
    async () => {
      count++;
      return { notes: "Meeting summary" };
    },
  );
  const input = { targets: ["transcript"], objective: "Extract decisions" };
  const pending = tool.execute(input);
  assert.match(JSON.stringify(await tool.execute(input)), /Overlapping/);
  assert.deepEqual(await pending, { notes: "Meeting summary" });
  assert.deepEqual(await tool.execute(input), { notes: "Meeting summary" });
  assert.equal(count, 1);
  stop();
  assert.match(JSON.stringify(await tool.execute({ ...input, objective: "Next steps" })), /interrupted/);
  assert.equal(count, 1);
});

test("the synthetic example stays offline even when a live web provider is configured", async () => {
  const { host, saved } = fixture(async req => {
    assert.ok(!req.tools.some(t=>["crawl","inspect_page","shopify_product"].includes(t.name)));
    const { targets } = z.object({ targets: list }).parse(await call(req, "discover_ads"));
    const pages = await call(req, "inspect_pages", { targets: targets.map(t => t.target) });
    assert.match(JSON.stringify(pages), /includes the Trail bag at .*28/);
    const [page] = list.parse(pages);
    await call(req,"submit_findings",{findings:[submit(page.target,page.observations![0].id)]});
    return done;
  });
  await coordinateAudit(audit.definition.example, host, async () => assert.fail("Live provider opened"));
  assert.equal(saved.size,4);
});
