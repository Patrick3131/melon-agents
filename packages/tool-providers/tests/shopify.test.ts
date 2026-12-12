import { strict as assert } from "node:assert";
import test from "node:test";
import { shopifyPage } from "../src/web/shopify";
import { firecrawlObservation } from "../src/providers/firecrawl/web";
import { browserVerification } from "../src/web";
import { providerConfig } from "../src/config";

const url = "https://93.184.216.34/products/item?variant=42";
const bootstrap = `<script>
  Shopify.shop = "demo.myshopify.com";
  Shopify.country = "US";
  Shopify.currency = {"active":"USD","rate":"1.0"};
  Shopify.routes.root = "/";
  var meta = {"product":{"id":123}};
</script>`;
const html = bootstrap + `
  <form action="/cart/add"><select name="id"><option value="41">S</option>
    <option selected disabled value="42">M</option></select>
    <button name="add"><span>Sold Out</span></button></form>
  <form action="/cart/add"><input name="product-id" value="456">
    <input type="hidden" name="id" value="99"></form>`;
const expected = {
  shop: "demo.myshopify.com", root: "/", country: "US", currency: "USD",
  productId: "123", selected: { id: "42", label: "Sold Out" },
};

test("only Shopify storefront scripts on product pages enable detection", () => {
  for (const body of [
    '<a href="https://cdn.shopify.com/">Powered by Shopify</a>',
    bootstrap.replaceAll(/<\/?script>/g, ""),
    bootstrap.replace("demo.myshopify.com", "other.example"),
    bootstrap.replace('root = "/"', 'root = "//other.example/"'),
    bootstrap.replace('root = "/"', 'root = "/../../"'),
  ]) assert.equal(shopifyPage(body, url), undefined);
  assert.equal(shopifyPage(html, "https://shop.example/collections/all"), undefined);
  assert.deepEqual(shopifyPage(html, url), expected);
  assert.equal(shopifyPage(html + '<form action="/cart/add"><input type="hidden" name="id" value="81"></form>', url)?.selected, null);
});

test("Melon Data and Firecrawl retain compact storefront signals without storing page HTML", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    success: true, results: [{ url, success: true, status_code: 200, cache_status: "miss",
      metadata: { title: "Test" }, markdown: "Item", html }],
  }));
  const capture = browserVerification(providerConfig({ CRAWL4AI_BASE_URL: "https://crawler.example" }))!;
  const melon = await capture(url);
  const firecrawl = await firecrawlObservation(url, {
    content: [], structuredContent: { markdown: "Item", rawHtml: html,
      metadata: { sourceURL: url, url, statusCode: 200, title: "Test" } },
  }, false, AbortSignal.timeout(10000));
  for (const page of [melon, firecrawl]) {
    assert.deepEqual(page.shopify, expected);
    assert.doesNotMatch(JSON.stringify(page), /<script>|<form/);
  }
});
