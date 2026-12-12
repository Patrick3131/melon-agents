import assert from "node:assert/strict";
import test from "node:test";
import type { Json, RunContext } from "@melon/agent-contract";
import type { NativeWebTool } from "@melon/tool-providers/web";
import { auditItem } from "../agent/lib/audit-destination";
import { shopifyProduct } from "../agent/lib/shopify";

const url = "https://shop.example/en-us/collections/kids/products/dress?variant=42&utm_source=ad";
const endpoint = "https://shop.example/en-us/products/dress.js";
const shopify = {
  shop: "kids.myshopify.com", root: "/en-us/", country: "US", currency: "USD",
  productId: "123", selected: { id: "42", label: "Sold Out" },
};
const page = { statusCode: 200, finalUrl: url, fresh: true, navigationSucceeded: true, shopify };
const product = {
  id: 123, title: "Dress", handle: "dress", available: true, description: "Not needed",
  variants: [
    { id: 42, title: "7", available: false, price: 1800 },
    { id: "43", title: "8", available: true, requires_selling_plan: true },
  ],
};
const response = { ...page, finalUrl: endpoint, text: "```\n" + JSON.stringify(product) + "\n```\n" };
const report = async () => {};
function inspector(execute: NativeWebTool["execute"]): NativeWebTool {
  return { name: "inspect_page", inputSchema: {}, description: "Visit page", execute };
}

test("only a fresh verified Shopify product enables the additional lookup", () => {
  const never = inspector(async () => assert.fail());
  for (const patch of [
    { shopify: null, text: "Powered by Shopify" },
    { shopify: { ...shopify, shop: "unrelated.example" } },
    { shopify: { ...shopify, root: "//other.example/" } },
    { fresh: false }, { statusCode: 403 }, { title: "Just a moment" },
    { finalUrl: url.replace("shop.example", "other.example") },
    { finalUrl: url.replace("dress", "another") },
    { finalUrl: "https://shop.example/en-us/collections/kids" },
  ]) assert.equal(shopifyProduct(url, { ...page, ...patch }, never, { report }), undefined);
});

test("variants share a locale-scoped product receipt, never each other's stock status", async () => {
  const cache = new Map<string, Promise<Json>>();
  const context: RunContext = { report, inspectPage(key, fetch) {
    if (!cache.has(key)) cache.set(key, fetch());
    return cache.get(key)!;
  } };
  const requests: unknown[] = [];
  const inspect = inspector(async input => { requests.push(input); return response; });
  const a = shopifyProduct(url, page, inspect, context)!;
  const second = url.replace("42", "43");
  const b = shopifyProduct(second, { ...page, finalUrl: second, shopify: { ...shopify, selected: null } }, inspect, context)!;
  const [first, next] = await Promise.all([a.execute({}), b.execute({})]);
  assert.deepEqual(requests, [{ url: endpoint }]);
  assert.doesNotMatch(JSON.stringify(first), /Not needed/);
  assert.partialDeepStrictEqual(first, { variantTitle: "7", variantPriceSubunits: 1800,
    productAvailable: true, variantAvailable: false, purchaseButton: "Sold Out", availability: "unavailable", reused: false });
  assert.partialDeepStrictEqual(next, { variantTitle: "8", variantAvailable: true,
    requiresSellingPlan: true, availability: "available", reused: true });
  await a.execute({ refresh: true });
  await shopifyProduct(url, { ...page, shopify: { ...shopify, country: "CA" } }, inspect, context)!.execute({});
  assert.equal(requests.length, 3);
});

test("missing, malformed and redirected selections never inherit another size's status", async () => {
  const variants = Array.from({ length: 250 }, (_, n) => ({ id: n + 100, title: String(n), available: false }));
  const cases = [
    { target: url, finalUrl: url, data: { ...product, variants } },
    { target: url, finalUrl: url, data: { ...product, variants: variants.slice(0, 5) } },
    { target: url.replace("42", "42?utm_source=x"), finalUrl: url.replace("42", "42?utm_source=x"), data: product },
    { target: url + "&variant=43", finalUrl: url, data: product },
    { target: url, finalUrl: url.replace("42", "43"), data: product },
  ];
  for (const { target, finalUrl, data } of cases) {
    const inspect = inspector(async () => ({ ...response, text: JSON.stringify(data) }));
    const result = await shopifyProduct(target, { ...page, finalUrl }, inspect, { report })!.execute({});
    assert.equal((result as { availability: string }).availability, "unknown");
    if (data.variants.length === 250) assert.match(JSON.stringify(result), /truncated/);
  }
  const changed = { ...page, shopify: { ...shopify, selected: { id: "43", label: "Add to cart" } } };
  const result = await shopifyProduct(url, changed, inspector(async () => response), { report })!.execute({});
  assert.partialDeepStrictEqual(result, { availability: "unknown", variantAvailable: false,
    alternateVariant: { id: "43", title: "8", available: true } });
  const conflict = { ...page, shopify: { ...shopify, selected: { id: "42", label: "Add to Bag" } } };
  const disagree = await shopifyProduct(url, conflict, inspector(async () => response), { report })!.execute({});
  assert.partialDeepStrictEqual(disagree, { availability: "unknown", variantAvailable: false });
});

test("an Ajax error, challenge, unrelated product or invalid data cannot prove a stock-out", async () => {
  for (const change of [
    { statusCode: 404 }, { statusCode: 429 }, { fresh: false }, { text: "<html>Not found</html>" },
    { finalUrl: endpoint + "?redirect=yes" }, { text: JSON.stringify({ ...product, id: 987 }) },
    { text: JSON.stringify({ ...product, handle: "unrelated" }) },
    { text: JSON.stringify({ ...product, variants: [product.variants[0], product.variants[0]] }) },
  ]) {
    const tool = shopifyProduct(url, page, inspector(async () => ({ ...response, ...change })), { report })!;
    const result = await tool.execute({});
    assert.equal((result as { availability: string }).availability, "unknown");
  }
});

test("agent receives citable Shopify evidence only for detected stores and retains the actual navigation", async () => {
  for (const detected of [true, false]) {
    const calls: string[] = [];
    const inspect = inspector(async input => {
      calls.push(String(input.url));
      if (input.url === url) return { ...page, shopify: detected ? shopify : undefined };
      return response;
    });
    const row = await auditItem({ advertiser: "Shop", ad: "Dress", url }, {
      report, inspectPage: (_key, read) => read(),
      assessWithTools: async ({ input, tools, instructions }) => {
        assert.equal(tools.some(t => t.name === "shopify_product"), detected);
        assert.equal(instructions.includes("Shopify"), detected);
        assert.equal(JSON.stringify(input).includes("variantAvailable"), detected);
        const status = detected ? "confirmed broken" : "unverified";
        return { status, primaryObservationId: "observation-1", evidence: "Checked the advertised size.",
          issue: detected ? "unavailable" : null,
          offerComparisons: [{ referenceIndex: 0, status, evidence: "Checked", advertisedOffer: null,
            observedOffer: null, observationIds: detected ? ["observation-1", "observation-2"] : ["observation-1"] }] };
      },
    }, { web: async (_scope, run) => run([inspect]) });
    assert.deepEqual(calls, detected ? [url, endpoint] : [url]);
    assert.equal(row.finalUrl, url);
    if (detected) {
      assert.equal(row.observations?.[1].tool, "shopify_product");
      assert.equal(row.observations?.[1].requestedUrl, undefined);
    }
  }
});

test("an unqualified product link reports product availability without guessing a size", async () => {
  const link = url.split("?")[0];
  const tool = shopifyProduct(link, { ...page, finalUrl: link }, inspector(async () => response), { report })!;
  assert.partialDeepStrictEqual(await tool.execute({}), {
    productAvailable: true, requestedVariantId: null, variantAvailable: null, availability: "available",
  });
});

test("a failed product request doesn't suppress the normal agent review", async () => {
  const inspect = inspector(async input => {
    if (input.url === url) return page;
    throw new Error("private provider error");
  });
  const result = await auditItem({ advertiser: "Shop", ad: "Dress", url }, {
    report, assessWithTools: async ({ input }) => {
      assert.match(JSON.stringify(input), /"availability":"unknown"/);
      assert.doesNotMatch(JSON.stringify(input), /private provider error/);
      return { status: "unverified", primaryObservationId: "observation-1", evidence: "Conflicting evidence",
        issue: null, offerComparisons: [{ referenceIndex: 0, status: "unverified", evidence: "Unclear",
          advertisedOffer: null, observedOffer: null, observationIds: ["observation-1"] }] };
    },
  }, { web: async (_scope, run) => run([inspect]) });
  assert.equal(result.status, "unverified");
});
