import { parse, type DefaultTreeAdapterTypes as Tree } from "parse5";

export function productPath(url: string) {
  const path = new URL(url).pathname;
  return /\/products\/[^/]+\/?$/.test(path) && !path.endsWith(".js");
}

function* elements(root: Tree.ParentNode): Generator<Tree.Element> {
  const stack = [...root.childNodes];
  while (stack.length) {
    const node = stack.pop()!;
    if (!("tagName" in node)) continue;
    yield node;
    for (const child of node.childNodes) stack.push(child);
  }
}

const attr = (node: Tree.Element, name: string) => node.attrs.find(a => a.name === name)?.value;
const text = (node: Tree.Element) => node.childNodes.map(n => "value" in n ? n.value : "").join(" ");

// Only use Shopify's storefront bootstrap, never a mention in copy, a CDN link
// or a product-shaped URL. No script is evaluated or included in the receipt.
export function shopifyPage(html: string, url: string) {
  if (!productPath(url) || !html.includes("Shopify.shop") || html.length > 8_000_000) return;
  const scripts: string[] = [];
  const forms: Tree.Element[] = [];
  for (const el of elements(parse(html))) {
    if (el.tagName === "script" && !attr(el, "src")) {
      const body = text(el);
      if (body.includes("Shopify.") || body.includes("var meta =")) scripts.push(body);
    }
    if (el.tagName === "form" && /\/cart\/add\/?$/.test(attr(el, "action") ?? "")) forms.push(el);
  }
  const bootstrap = scripts.find(s => s.includes("Shopify.shop") && s.includes("Shopify.routes.root"));
  const shop = bootstrap?.match(/\bShopify\.shop\s*=\s*["']([a-z0-9-]+\.myshopify\.com)["']/i)?.[1];
  const root = bootstrap?.match(/\bShopify\.routes\.root\s*=\s*["'](\/(?:[a-z0-9-]+\/)?)["']/i)?.[1];
  if (!bootstrap || !shop || !root) return;
  const country = bootstrap.match(/\bShopify\.country\s*=\s*["']([A-Z]{2})["']/)?.[1] ?? null;
  const currency = bootstrap.match(/Shopify\.currency\s*=\s*\{\s*"active"\s*:\s*"([A-Z]{3})"/)?.[1] ?? null;
  const productId = scripts.join("\n").match(/\bvar meta\s*=\s*\{\s*"product"\s*:\s*\{\s*"id"\s*:\s*"?(\d+)/)?.[1] ?? null;

  // Ignore recommendations and quick-add forms for other products. Ambiguous
  // selections are left unknown instead of guessing the first size.
  const selections = [];
  for (const form of forms) {
    const fields = [...elements(form)];
    const owner = fields.find(f => attr(f, "name") === "product-id");
    if (owner && productId && attr(owner, "value") !== productId) continue;
    const ids = new Set<string>();
    for (const field of fields) {
      if (attr(field, "name") !== "id") continue;
      if (field.tagName === "input" && attr(field, "type") === "hidden") ids.add(attr(field, "value") ?? "");
      if (field.tagName === "select") {
        for (const option of elements(field)) {
          if (option.tagName === "option" && attr(option, "selected") !== undefined) ids.add(attr(option, "value") ?? "");
        }
      }
    }
    const [id] = ids;
    if (ids.size !== 1 || !/^\d+$/.test(id)) continue;
    const button = fields.find(f => f.tagName === "button" && attr(f, "name") === "add");
    const label = button && [button, ...elements(button)].filter(n => !["style", "script"].includes(n.tagName))
      .map(text).join(" ").replace(/\s+/g, " ").trim().slice(0, 100);
    selections.push({ id, label: label || null });
  }
  const selected = new Set(selections.map(s => s.id)).size === 1 ? selections[0] : null;
  return { shop, root, country, currency, productId, selected };
}
