import { codexModel } from "./codex";
import { customProvider, gateway, wrapLanguageModel } from "ai";
import { createHash, randomUUID } from "node:crypto";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { defineDynamic } from "eve/models";
import { codexEffort, compatibleEffort, contextWindowTokens, hasGatewayCredentials, openAICompatibleConfig } from "./config";

const gatewayModel = "openai/gpt-4.1-mini";
export function selectedModelId() {
  return openAICompatibleConfig()?.modelId ?? gatewayModel;
}

export function delegatedModel(parent: string, override?: string) {
  if (!override) return parent;
  return openAICompatibleConfig() ? "openai-compatible/" + override : override;
}

export function selectModel(sessionId: string, override?: string) {
  if (override?.startsWith("codex/")) {
    return { model: codexModel(override.slice("codex/".length), codexEffort()) };
  }
  const config = openAICompatibleConfig();
  if (!config) return override ?? gatewayModel;
  const modelId = override ?? config.modelId;

  return {
    model: compatibleModel({ ...config, modelId }, sessionId),
    ...(modelId === config.modelId && { modelContextWindowTokens: contextWindowTokens() }),
  };
}

function compatibleModel(config: NonNullable<ReturnType<typeof openAICompatibleConfig>>, sessionId?: string) {
  const model = createOpenAICompatible({
    name: "openai-compatible",
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    includeUsage: true,
  }).chatModel(config.modelId);
  if (new URL(config.baseURL).origin !== "https://opencode.ai") return model;

  // Direct models have a session ID. Delegated model IDs use Eve's conversation ID.
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async transformParams({ params }) {
        const effort = compatibleEffort();
        const conversation = params.providerOptions?.gateway?.sessionId;
        const id = sessionId ?? (typeof conversation === "string" ? conversation : randomUUID());
        const headers = {
          ...params.headers,
          "x-opencode-session": createHash("sha256").update(id).digest("hex"),
        };
        if (!effort) return { ...params, headers };
        return {
          ...params, headers,
          providerOptions: {
            ...params.providerOptions,
            openaiCompatible: { ...params.providerOptions?.openaiCompatible, reasoningEffort: effort },
          },
        };
      },
    },
  });
}

// Dynamic Eve subagents accept a model ID only. Resolve that ID through the
// AI SDK in this deployment, without redirecting unrelated Gateway models.
export function configureProvider(overrides: (string | undefined)[] = []) {
  const config = openAICompatibleConfig();
  if (!config) return;
  const ids = new Set([config.modelId, ...overrides.filter((id): id is string => !!id && !id.startsWith("codex/"))]);
  const sdk = globalThis as typeof globalThis & { AI_SDK_DEFAULT_PROVIDER?: typeof gateway };
  Object.assign(sdk, { AI_SDK_DEFAULT_PROVIDER: customProvider({
    languageModels: Object.fromEntries([...ids].map(modelId => [
      "openai-compatible/" + modelId, compatibleModel({ ...config, modelId }),
    ])),
    fallbackProvider: sdk.AI_SDK_DEFAULT_PROVIDER ?? gateway,
  }) });
}

export const model = defineDynamic((ctx) => selectModel(ctx.session.id));

export function checkModel() {
  if (!openAICompatibleConfig() && !hasGatewayCredentials())
    throw new Error("Set AI_GATEWAY_API_KEY or configure OPENAI_COMPATIBLE_BASE_URL, OPENAI_COMPATIBLE_API_KEY and OPENAI_COMPATIBLE_MODEL.");
}

export function configuredWindow(modelId?: string) {
  const config = openAICompatibleConfig();
  if (config && (modelId === config.modelId || modelId === "openai-compatible/" + config.modelId))
    return contextWindowTokens();
}
