import { accessBarrier } from "@melon/tool-providers/web";
import type { Json } from "@melon/agent-contract";

export const accessReasons = {
  bot_protection: "A browser challenge prevented verification of the offer.",
  restricted: "Access was restricted. The offer could not be verified.",
  rate_limited: "The site rate limited the check. Try again later.",
  unavailable: "The page could not be loaded reliably. Try again later.",
};

export function verifyPage(value: Json, url: string) {
  const barrier = accessBarrier(value);
  if (barrier) return { barrier };
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.fresh !== true ||
    value.navigationSucceeded !== true ||
    value.finalUrl !== url
  )
    return {};
  const title = String(value.title ?? "");
  if (value.statusCode === 404 && /\b404\b|page not found/i.test(title)) return { missing: 404 };
  if (value.statusCode === 410 && /\b410\b|permanently removed|^gone$/i.test(title)) return { missing: 410 };
  return {};
}
