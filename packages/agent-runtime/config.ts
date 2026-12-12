export function hasGatewayCredentials() {
  return Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN);
}

export function openAICompatibleConfig() {
  for (const prefix of ["OPENAI_COMPATIBLE", "LLM"]) {
    const apiKey = process.env[`${prefix}_API_KEY`]?.trim();
    if (!apiKey) continue;
    const baseURL = process.env[`${prefix}_BASE_URL`]?.trim();
    const modelId = process.env[`${prefix}_MODEL`]?.trim();
    if (!baseURL || !modelId) {
      throw new Error(`Set ${prefix}_BASE_URL and ${prefix}_MODEL alongside ${prefix}_API_KEY.`);
    }
    return { apiKey, baseURL, modelId };
  }
  const legacyKey = process.env.OPENCODE_API_KEY?.trim();
  if (legacyKey) return {
    apiKey: legacyKey,
    baseURL: "https://opencode.ai/zen/go/v1",
    modelId: process.env.OPENCODE_MODEL?.trim() || "deepseek-v4.1-flash",
  };
}

function limit(name: string, fallback: number) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(name + " must be a positive integer.");
  return value;
}

export function assessmentLimits() {
  return {
    steps: limit("MELON_MAX_STEPS", 12),
    tokens: limit("MELON_MAX_TOKENS", 150000),
    timeoutMs: limit("MELON_TIMEOUT_MS", 240000),
  };
}

// USD per million tokens, keyed by the exact model ID reported by the provider.
export function estimateCost(model: string, input: number | undefined, cached: number | undefined, output: number | undefined) {
  const config = process.env.MELON_MODEL_PRICING;
  if (!config || input == null || cached == null || output == null) return;
  try {
    const rates = JSON.parse(config)?.[model];
    if (!rates || !["input", "cached", "output"].every(k => Number.isFinite(rates[k]) && rates[k] >= 0)) return;
    const read = Math.min(input, Math.max(0, cached));
    return ((input - read) * rates.input + read * rates.cached + output * rates.output) / 1e6;
  } catch { return; }
}
