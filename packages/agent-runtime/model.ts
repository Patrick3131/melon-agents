import { createHash } from "node:crypto";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { defineDynamic } from "eve/models";
import { contextWindowTokens, hasGatewayCredentials, openAICompatibleConfig } from "./config";

const gatewayModel = "openai/gpt-4.1-mini";
export function selectedModelId() {
  return openAICompatibleConfig()?.modelId ?? gatewayModel;
}

export function selectModel(sessionId: string) {
  const config = openAICompatibleConfig();
  if (!config) return gatewayModel;

  const provider = createOpenAICompatible({
    name: "openai-compatible",
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    includeUsage: true,
    headers: new URL(config.baseURL).origin === "https://opencode.ai"
      ? { "x-opencode-session": createHash("sha256").update(sessionId).digest("hex") }
      : undefined,
  });
  return {
    model: provider.chatModel(config.modelId),
    modelContextWindowTokens: contextWindowTokens(),
  };
}

export const model = defineDynamic((ctx) => selectModel(ctx.session.id));

export function checkModel() {
  if (!openAICompatibleConfig() && !hasGatewayCredentials())
    throw new Error("Set AI_GATEWAY_API_KEY or configure OPENAI_COMPATIBLE_BASE_URL, OPENAI_COMPATIBLE_API_KEY and OPENAI_COMPATIBLE_MODEL.");
}
