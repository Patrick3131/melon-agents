import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export function codexEnvironment() {
  const { PATH, HOME, CODEX_HOME, TMPDIR } = process.env;
  return { PATH, HOME, CODEX_HOME, TMPDIR };
}

export function codexExecutable() {
  return process.env.MELON_CODEX_CLI?.trim() || "codex";
}

export function codexEffort() {
  const effort = process.env.MELON_CODEX_EFFORT?.trim();
  return { value: effort || "medium", explicit: !!effort };
}

export function compatibleEffort() {
  return process.env.OPENAI_COMPATIBLE_REASONING_EFFORT?.trim();
}

export function hasGatewayCredentials() {
  return Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN);
}

function modelSettings() {
  const file = process.env.MELON_MODEL_ENV;
  return file ? parseEnv(readFileSync(file, "utf8")) : undefined;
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
  const values = modelSettings();
  if (values) {
    const apiKey = values.OPENAI_COMPATIBLE_API_KEY?.trim();
    const modelId = values.OPENAI_COMPATIBLE_MODEL?.trim();
    const baseURL = values.OPENAI_COMPATIBLE_BASE_URL?.trim();
    if (!apiKey || !baseURL || !modelId) throw Error("Incomplete MELON_MODEL_ENV model settings.");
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

// OpenAI-compatible endpoints may proxy models with different window sizes.
// Leave compaction to Eve and use the deployment's actual limit when supplied.
export function contextWindowTokens() {
  const value = Number(process.env.OPENAI_COMPATIBLE_CONTEXT_WINDOW ?? modelSettings()?.OPENAI_COMPATIBLE_CONTEXT_WINDOW ?? 64000);
  if (!Number.isSafeInteger(value) || value <= 0)
    throw Error("OPENAI_COMPATIBLE_CONTEXT_WINDOW must be a positive token count.");
  const endpoint = openAICompatibleConfig();
  if (value > 1_000_000 && endpoint?.modelId === "deepseek-v4.1-flash" &&
      new URL(endpoint.baseURL).origin === "https://opencode.ai")
    throw Error("The OpenCode Go DeepSeek V4.1 Flash window cannot exceed 1,000,000 tokens.");
  return value;
}

// Local CLI model IDs have no Gateway catalog entry. Use a conservative
// compaction budget independent of the delegated provider.
export function codexWindow() {
  const tokens = Number(process.env.MELON_CODEX_CONTEXT_WINDOW ?? 64000);
  if (!Number.isSafeInteger(tokens) || tokens <= 0)
    throw Error("MELON_CODEX_CONTEXT_WINDOW must be a positive token count.");
  return tokens;
}
