import test from "node:test";
import assert from "node:assert/strict";
import type { AssessWithTools, Json } from "@melon/agent-contract";
import type { BrowserPage, withWebTools } from "@melon/tool-providers/web";
import { auditResult } from "../contracts/audit-result";
import audit from "@melon/ad-destination-audit";
import { recordEvidence } from "../agent/lib/observations";
import { auditItem } from "../agent/lib/audit-destination";

const report = async () => {};
const url = "https://shop.example/item?variant=42";
const manual = { advertiser: "Field Supply", ad: "Summer sale", url, offer: "Save 30% on red shoes" };
const browser = async (requested: string, opts?: { screenshot?: boolean }): Promise<BrowserPage> => ({
  provider: "melon-data",
  statusCode: 200,
  finalUrl: requested,
  title: "Summer promotion",
  text:
    requested === url
      ? "Red shoes $90. Summer promotion applies."
      : "Summer sale offers 10% off all red shoes.",
  navigationSucceeded: true,
  fresh: true,
  ...(opts?.screenshot ? { screenshot: "image-bytes" } : {}),
});

const web: typeof withWebTools = async (_scope, run) =>
  run([
    ...["web_search_searxng", "web_answer", "firecrawl_search"].map(name => ({
      name, description: name, inputSchema: {}, execute: async () => assert.fail("Unexpected search"),
    })),
    {
      name: "inspect_page",
      description: "Page observation",
      inputSchema: { type: "object" },
      execute: async ({ url, screenshot }) => browser(String(url), { screenshot: screenshot === true }),
    },
    {
      name: "crawl",
      description: "Read linked promotion terms",
      inputSchema: { type: "object" },
      execute: async () => ({ termsUrl: "https://shop.example/terms" }),
    },
  ]);

function inspection(execute: () => Promise<unknown>) {
  const web: typeof withWebTools = async (_scope, run) =>
    run([{ name: "inspect_page", description: "Browser", inputSchema: {}, execute }]);
  return { web };
}

function judgment(
  status: "healthy" | "confirmed broken" | "unverified",
  primary: string | null,
  ids: string[],
) {
  return {
    status,
    primaryObservationId: primary,
    evidence: "Compared the original ad and promotion terms.",
    offerComparisons: [
      {
        referenceIndex: 0,
        advertisedOffer: "30% off",
        observedOffer: "10% off",
        status,
        evidence: "The terms list 10% off red shoes.",
        observationIds: ids,
      },
    ],
  };
}
test("the model can inspect linked terms and capture evidence without web search", async () => {
  for (const decision of ["confirmed broken", "unverified"] as const) {
    const assessWithTools: AssessWithTools = async ({ input, tools }) => {
      assert.equal((input as typeof manual).offer, manual.offer);
      assert.deepEqual(
        tools.map((t) => t.name),
        ["inspect_page", "crawl"],
      );
      const [inspect, crawl] = tools;
      const landing = (await inspect.execute({ url, screenshot: true })) as {
        observationId: string;
        result: { statusCode: number };
      };
      assert.equal(landing.result.statusCode, 200);
      const lookup = (await crawl.execute({ urls: [url] })) as { result: { termsUrl: string } };
      const terms = (await inspect.execute({ url: lookup.result.termsUrl })) as {
        observationId: string;
        result: { text: string };
      };
      assert.match(terms.result.text, /10%/);
      return judgment(decision, landing.observationId, [landing.observationId, terms.observationId]);
    };
    const result = await auditItem(
      manual,
      {
        report,
        assessWithTools,
        saveScreenshot: async (id, bytes) => {
          assert.equal(bytes, "image-bytes");
          return "/api/runs/example/evidence/" + id;
        },
      },
      { web },
    );
    assert.equal(result.status, decision);
    assert.equal(result.attempts, 3);
    assert.equal(result.finalUrl, url);
    assert.equal(result.screenshotUrl, "/api/runs/example/evidence/observation-1");
    assert.equal(result.offerComparisons![0].observedOffer, "10% off");
    assert.equal(result.observations![2].tool, "inspect_page");
  }
});

test("observation IDs and reference indexes come from this investigation", async () => {
  await assert.rejects(
    auditItem(
      manual,
      { report, assessWithTools: async () => judgment("unverified", "fabricated", []) },
      { web },
    ),
    /not recorded/,
  );
  const dislocated = judgment("healthy", null, []);
  dislocated.offerComparisons[0].referenceIndex = 99;
  await assert.rejects(
    auditItem(manual, { report, assessWithTools: async () => dislocated }, { web }),
    /reference exactly once/,
  );
});

test("the public audit and Eve tool accept only advertiser domains", () => {
  const definition = audit.definition;
  assert.deepEqual(definition.example, { domains: ["example.invalid"] });
  assert.deepEqual(Object.keys(definition.inputSchema.properties ?? {}), ["domains"]);
  assert.deepEqual(
    definition.capabilities?.find((t) => t.name === "run_audit")?.schema,
    definition.inputSchema,
  );
  assert.throws(() => audit.validate({ destinations: [manual] }));
  assert.throws(() => audit.validate({ domains: ["shop.example"], destinations: [manual] }));
  assert.throws(() => audit.validate({ domains: [url] }));
  assert.throws(() => audit.validate({ domains: [] }));
});

test("the bundled audit verifies missing and restricted pages without asking the model", async () => {
  const [seed] = audit.prepare(audit.definition.example);
  const [coverage, ...items] = await audit.expand!(seed, { report });
  let calls = 0;
  const results = [coverage.input];
  for (const item of items) {
    results.push(
      await auditItem(
        item.input,
        {
          report,
          inspectPage: (_key, fetch) => fetch(),
          assessWithTools: async ({ input }) => {
            calls++;
            assert.match(JSON.stringify(input), /Trail bag/);
            return judgment("healthy", "observation-1", ["observation-1"]);
          },
        },
        { web },
      ),
    );
  }
  const result = auditResult.parse(audit.finish(results));
  const rows = result.advertisers.flatMap((group) => group.findings);
  assert.equal(calls, 1);
  assert.deepEqual(
    rows.map((row) => row.status),
    ["healthy", "confirmed broken", "unverified"],
  );
  assert.equal(rows[1].attempts, 2);
  assert.equal(rows[2].accessibility, "restricted");
  assert.equal(rows[2].offerComparisons?.[0].observedOffer, null);
  assert.equal(result.coverage?.[0].destinationsChecked, 3);
});

test("a missing web provider cannot yield an invented verdict", async () => {
  const result = await auditItem(
    manual,
    { report, assessWithTools: async () => assert.fail() },
    { web: async (_scope, run) => run([]) },
  );
  assert.equal(result.status, "unverified");
  assert.equal(result.primaryObservationId, null);
  assert.match(result.evidence, /web provider/);
});

test("a failed browser call leaves a recorded error and no landing URL", async () => {
  const result = await auditItem(
    manual,
    {
      report,
      assessWithTools: async ({ tools }) => {
        const observation = (await tools[0].execute({ url })) as {
          observationId: string;
          result: { error: string };
        };
        assert.match(observation.result.error, /unavailable/);
        return judgment("unverified", null, [observation.observationId]);
      },
    },
    inspection(async () => { throw new Error("Page unavailable"); }),
  );
  assert.equal(result.attempts, 1);
  assert.equal(result.status, "unverified");
  assert.equal(result.finalUrl, null);
});

test("native multi-page crawl contributes only the advertised URL’s navigation receipt", async () => {
  const terms = "https://shop.example/terms";
  const redirected = "https://shop.example/collections/summer?variant=42";
  for (const includeLanding of [true, false]) {
    const native: typeof withWebTools = async (_scope, run) =>
      run([
        {
          name: "crawl",
          description: "Native multi-page crawl",
          inputSchema: {},
          execute: async () => ({
            text: "Promotion evidence",
            evidence: {
              pages: [
                { url: terms, finalUrl: "https://shop.example/legal" },
                ...(includeLanding ? [{ url, finalUrl: redirected }] : []),
              ],
            },
          }),
        },
      ]);
    const finding = await auditItem(
      manual,
      {
        report,
        assessWithTools: async ({ tools }) => {
          const result = (await tools[0].execute({ urls: [terms, url] })) as { observationId: string };
          return judgment("healthy", result.observationId, [result.observationId]);
        },
      },
      { web: native },
    );
    assert.equal(finding.finalUrl, includeLanding ? redirected : null);
    assert.equal(finding.status, includeLanding ? "healthy" : "unverified");
  }
});

test("a repeat 404 bypasses the model only for a matching, fresh destination", async () => {
  for (const second of [404, 200]) {
    let calls = 0;
    let assessed = false;
    const result = await auditItem(
      manual,
      {
        report,
        inspectPage: (_key, fetch) => fetch(),
        assessWithTools: async () => {
          assessed = true;
          return judgment("unverified", "observation-1", ["observation-1"]);
        },
      },
      inspection(async () => ({
        statusCode: ++calls === 1 ? 404 : second,
        title: "Page not found",
        finalUrl: url,
        fresh: true,
        navigationSucceeded: true,
      })),
    );
    assert.equal(calls, 2);
    assert.equal(assessed, second === 200);
    assert.equal(result.status, second === 404 ? "confirmed broken" : "unverified");
  }
});

test("budget counts uncached input and output, preserving the original observation on exhaustion", async () => {
  const { budgetTokens, AssessmentLimitError } = await import("@melon/agent-runtime");
  assert.equal(
    budgetTokens({
      inputTokens: 170688,
      outputTokens: 10000,
      totalTokens: 180688,
      inputTokenDetails: { cacheReadTokens: 144000 },
    }),
    36688,
  );
  assert.equal(budgetTokens({ inputTokens: 100, outputTokens: 12 }), 112);
  assert.equal(
    budgetTokens({ inputTokens: 100, outputTokens: 12, inputTokenDetails: { cacheReadTokens: 999 } }),
    12,
  );
  const review = (error: Error) =>
    auditItem(
      manual,
      {
        report,
        inspectPage: (_key, fetch) => fetch(),
        assessWithTools: async () => {
          throw error;
        },
      },
      { web },
    );
  const result = await review(new AssessmentLimitError("Assessment budget reached"));
  assert.equal(result.status, "unverified");
  assert.equal(result.primaryObservationId, "observation-1");
  assert.match(result.evidence, /budget/);
  await assert.rejects(review(new Error("network")), /network/);
});

test("parallel review respects the worker limit and preserves input order", async () => {
  const { pipeline } = await import("@melon/agent-contract/pipeline");
  const release = Promise.withResolvers<void>();
  let active = 0,
    peak = 0;
  const order: number[] = [];
  const result = await pipeline(
    5,
    2,
    async (i) => i,
    async (i, inspected) => {
      peak = Math.max(peak, ++active);
      if (i === 0) await release.promise;
      if (i === 1) release.resolve();
      order.push(i);
      active--;
      return inspected;
    },
  );
  assert.equal(peak, 2);
  assert.equal(order[0], 1);
  assert.deepEqual(result, [0, 1, 2, 3, 4]);
});

test("access barriers override misleading 404 titles and cannot become offer failures", async () => {
  for (const [page, reason] of [
    [{ statusCode: 404, text: "Verify you are human" }, "bot_protection"],
    [{ statusCode: 200, title: "Just a moment..." }, "bot_protection"],
    [{ statusCode: 401 }, "restricted"],
    [{ statusCode: 403 }, "restricted"],
    [{ statusCode: 429 }, "rate_limited"],
    [{ statusCode: 503 }, "unavailable"],
    [{ statusCode: 404, navigationSucceeded: false }, "unavailable"],
  ] as const) {
    let calls = 0;
    const finding = await auditItem(
      manual,
      {
        report,
        inspectPage: (_key, fetch) => fetch(),
        assessWithTools: async () => assert.fail("barriers do not need a model"),
      },
      inspection(async () => {
        calls++;
        return { finalUrl: url, fresh: true, navigationSucceeded: true, title: "Page not found", ...page };
      }),
    );
    assert.equal(finding.status, "unverified");
    assert.equal(finding.accessibility, reason);
    assert.equal(calls, reason === "unavailable" ? 2 : 1);
  }
});

test("only fresh, exact missing pages qualify for automatic verification", async () => {
  const { verifyPage } = await import("../agent/lib/verification");
  const gone = { finalUrl: url, fresh: true, navigationSucceeded: true, title: "Gone", statusCode: 410 };
  assert.equal(verifyPage(gone, url).missing, 410);
  for (const change of [
    { fresh: false },
    { finalUrl: url + "1" },
    { title: "Catalog" },
    { title: "Store", statusCode: 200, text: "Protected by reCAPTCHA" },
  ] as Record<string, Json>[])
    assert.deepEqual(verifyPage({ ...gone, ...change }, url), {});
});

test("identical reads share evidence, failed reads can be retried", async () => {
  const { tracked, observations } = recordEvidence(url, { report });
  let calls = 0;
  const crawl = tracked({
    name: "crawl", description: "", inputSchema: {},
    execute: async () => ++calls === 1 ? { status: "error" } : { text: "Catalog" },
  });
  const read = (target: string) => crawl.execute({ urls: [target] });
  await read(url);
  const [, duplicate] = await Promise.all([read(url), read(url), read(url + "1")]);
  assert.equal(calls, 3);
  assert.equal(observations.length, 3);
  assert.match(JSON.stringify(duplicate), /"samePageAs":"observation-2"/);
});
