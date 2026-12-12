// Look for blocking interstitials, not ordinary store copy or a CAPTCHA footer.
export function accessBarrier(value: unknown): "rate_limited" | "bot_protection" | "restricted" | "unavailable" | undefined {
  if (!value || typeof value !== "object") return;
  const page = value as Record<string, unknown>;
  const title = String(page.title ?? "").trim();
  const text = String(page.text ?? "").slice(0, 1200);
  if (page.statusCode === 429) return "rate_limited";
  if (page.blocked === true || page.captcha === true || page.botProtection === true ||
      /^(just a moment|attention required|security check|robot check|captcha|checking your browser|verify you are human)\b/i.test(title) ||
      /verify (?:that )?you(?: are|'re) (?:a )?human|checking (?:your )?browser before|complete (?:the |this )?(?:security check|captcha)|enable javascript and cookies to continue|unusual traffic from your/i.test(text))
    return "bot_protection";
  if (page.statusCode === 401 || page.statusCode === 403 || /^access denied\b/i.test(title))
    return "restricted";
  if (page.navigationSucceeded === false || page.error || Number(page.statusCode) >= 500) return "unavailable";
}
