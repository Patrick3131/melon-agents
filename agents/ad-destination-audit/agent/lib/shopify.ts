import { canPersistUrl, type RunContext } from "@melon/agent-contract";
import { accessBarrier, type NativeWebTool } from "@melon/tool-providers/web";
import { z } from "zod";
import { evidenceJson } from "./evidence";

const id = z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/)]).transform(String);
const landingSchema = z.object({
  navigationSucceeded: z.literal(true),
  fresh: z.literal(true),
  statusCode: z.number().int().min(200).max(399),
  finalUrl: z.httpUrl(),
  shopify: z.object({
    shop: z.string().regex(/^[a-z0-9-]+\.myshopify\.com$/i),
    root: z.string().regex(/^\/(?:[a-z0-9-]+\/)?$/i),
    country: z.string().nullable(),
    currency: z.string().nullable(),
    productId: id.nullable(),
    selected: z.object({ id, label: z.string().nullable() }).nullable(),
  }),
});

// Keep only public product facts in the run cache. Never retain scripts,
// product descriptions or the complete Ajax response as model context.
const productSchema = z.object({
  id, handle: z.string(), title: z.string().max(512), available: z.boolean(),
  variants: z.array(z.object({
    id, title: z.string().max(512), available: z.boolean(),
    price: z.number().int().nonnegative().optional(),
    requires_selling_plan: z.boolean().optional(),
  })).max(250),
});
const productResponse = z.object({
  statusCode: z.number(), navigationSucceeded: z.literal(true),
  fresh: z.literal(true), finalUrl: z.string(), text: z.string(),
});
const receiptSchema = z.object({
  fresh: z.literal(true), navigationSucceeded: z.literal(true),
  observedAt: z.string(), product: productSchema,
});

export const shopifyCapability = {
  name: "shopify_product",
  description: "For a detected Shopify product only, recheck its storefront availability and the exact advertised variant. Set refresh to bypass the shared product observation.",
  inputSchema: z.toJSONSchema(z.strictObject({ refresh: z.boolean().optional() })),
};

function variantId(params: string[]) {
  return params.length === 1 && /^[1-9]\d*$/.test(params[0]) ? params[0] : null;
}

function productHandle(path: string) {
  const handle = path.match(/\/products\/([^/]+)\/?$/)?.[1];
  if (!handle) return;
  try {
    const decoded = decodeURIComponent(handle);
    if (/^[\p{L}\p{M}\p{N}_-]+$/u.test(decoded)) return decoded;
  } catch { /* Invalid percent encoding. */ }
}

export function shopifyProduct(
  destination: string, landing: unknown, inspect: NativeWebTool, context: RunContext,
): NativeWebTool | undefined {
  const page = landingSchema.safeParse(landing).data;
  if (!page || accessBarrier(landing) || !canPersistUrl(page.finalUrl)) return;
  if (!canPersistUrl(destination)) return;
  const requested = new URL(destination);
  const final = new URL(page.finalUrl);
  const { shop, root, country, currency, productId, selected } = page.shopify;
  const handle = productHandle(final.pathname);
  if (!handle || handle !== productHandle(requested.pathname) || final.protocol !== "https:" || final.port ||
      final.hostname.replace(/^www\./, "") !== requested.hostname.replace(/^www\./, "") ||
      !final.pathname.startsWith(root)) return;

  // Build this from the verified landing origin, never a URL supplied by the
  // model or an alternate domain from the page. Drop tracking and variant args.
  const endpoint = final.origin + root + "products/" + encodeURIComponent(handle) + ".js";
  const cacheKey = JSON.stringify({ shop, endpoint, country, currency, productId });
  const params = requested.searchParams.getAll("variant");
  const requestedId = variantId(params);
  const finalParams = final.searchParams.getAll("variant");
  const finalId = variantId(finalParams);
  const ambiguous = (params.length > 0 && !requestedId) || requested.searchParams.has("option_values");
  const target = {
    endpoint, shop, country, currency, requestedVariantId: requestedId,
    finalUrlVariantId: finalId, selectedVariantId: selected?.id ?? null, purchaseButton: selected?.label ?? null,
    variantParameterChanged: JSON.stringify(params) !== JSON.stringify(finalParams),
  };

  async function fetchProduct() {
    const raw = await inspect.execute({ url: endpoint });
    const result = productResponse.safeParse(raw).data;
    if (!result || result.finalUrl !== endpoint || accessBarrier(raw)) throw new Error("Unverified product response.");
    if (result.statusCode !== 200) return { statusCode: result.statusCode };
    // Browser providers can wrap a JSON document in a Markdown code fence.
    const text = result.text.trim();
    const json = text.match(/^```(?:json|javascript)?\s*\n([\s\S]*)\n```$/i)?.[1] ?? text;
    const product = productSchema.parse(JSON.parse(json));
    if (product.handle !== handle || (productId && product.id !== productId) ||
        new Set(product.variants.map(v => v.id)).size !== product.variants.length)
      throw new Error("Unverified product identity.");
    return { fresh: true, navigationSucceeded: true, observedAt: new Date().toISOString(), product };
  }

  return {
    ...shopifyCapability,
    async execute(input) {
      let reused = true;
      const read = async () => {
        reused = false;
        return evidenceJson(await fetchProduct());
      };
      try {
        const response = context.inspectPage && !input.refresh ? await context.inspectPage(cacheKey, read) : await read();
        const receipt = receiptSchema.safeParse(response).data;
        if (!receipt) {
          const statusCode = z.object({ statusCode: z.number() }).safeParse(response).data?.statusCode;
          return { ...target, statusCode, availability: "unknown", reason: "Product API unavailable. Verify the landing page." };
        }
        const { product, observedAt } = receipt;
        const variant = product.variants.find(v => v.id === requestedId);
        const mismatch = requestedId && selected && selected.id !== requestedId;
        const alternateId = selected?.id ?? finalId;
        const alternate = alternateId && alternateId !== requestedId
          ? product.variants.find(v => v.id === alternateId) : undefined;
        const button = selected?.label?.trim() ?? "";
        const conflict = variant && selected?.id === requestedId && (variant.available
          ? /^(?:sold out|out of stock)$/i.test(button)
          : /^add to (?:cart|bag|basket)\b/i.test(button));
        const truncated = product.variants.length === 250;
        const reason = ambiguous ? "Ambiguous or unsupported variant selection."
          : requestedId && !variant ? (truncated ? "Variant absent from a possibly truncated list." : "Variant ID not found on this product.")
          : mismatch || target.variantParameterChanged ? "The landing selection differs from the requested variant."
          : conflict ? "The purchase button conflicts with Shopify availability."
          : undefined;
        const available = variant?.available ?? product.available;
        return {
          ...target, observedAt, reused, productId: product.id, productTitle: product.title,
          productAvailable: product.available, variantCountReturned: product.variants.length,
          possiblyTruncated: truncated, variantTitle: variant?.title ?? null,
          variantAvailable: variant?.available ?? null, variantPriceSubunits: variant?.price ?? null,
          requiresSellingPlan: variant?.requires_selling_plan ?? null,
          ...(alternate && { alternateVariant: { id: alternate.id, title: alternate.title, available: alternate.available } }),
          availability: reason ? "unknown" : available ? "available" : "unavailable",
          ...(reason && { reason }),
        };
      } catch {
        return { ...target, availability: "unknown", reason: "Could not verify the Shopify product response." };
      }
    },
  };
}
