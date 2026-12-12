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
