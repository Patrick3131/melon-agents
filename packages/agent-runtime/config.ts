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
  if (legacyKey)
    return {
      apiKey: legacyKey,
      baseURL: "https://opencode.ai/zen/go/v1",
      modelId: process.env.OPENCODE_MODEL?.trim() || "deepseek-v4.1-flash",
    };
}

export function eveOrigin() {
  const port = process.env.PORT || "3211";
  if (!/^\d+$/.test(port)) throw Error("Invalid local Eve port");
  return "http://127.0.0.1:" + port;
}

// OpenAI-compatible endpoints may proxy models with different window sizes.
// Leave compaction to Eve and use the deployment's actual limit when supplied.
export function contextWindowTokens() {
  const value = Number(process.env.OPENAI_COMPATIBLE_CONTEXT_WINDOW ?? 64000);
  if (!Number.isSafeInteger(value) || value <= 0)
    throw Error("OPENAI_COMPATIBLE_CONTEXT_WINDOW must be a positive token count.");
  const endpoint = openAICompatibleConfig();
  if (value > 1_000_000 && endpoint?.modelId === "deepseek-v4.1-flash" &&
      new URL(endpoint.baseURL).origin === "https://opencode.ai")
    throw Error("The OpenCode Go DeepSeek V4.1 Flash window cannot exceed 1,000,000 tokens.");
  return value;
}
