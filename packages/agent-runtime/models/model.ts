import { codexModel } from "./codex";
import { workflowDescription, workflowInput } from "../tools/workflow-help";
import { customProvider, gateway, wrapLanguageModel, type LanguageModelMiddleware } from "ai";
import { createHash, randomUUID } from "node:crypto";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { defineDynamic } from "eve/models";
import type { AgentModels, ModelSettings } from "@melon/agent-contract";
import { codexWindow, codexEffort, compatibleEffort, contextWindowTokens, hasGatewayCredentials, openAICompatibleConfig } from "./config";

const gatewayModel = "openai/gpt-4.1-mini";
export function selectedModelId() {
  return openAICompatibleConfig()?.modelId ?? gatewayModel;
}

export function delegatedModel(parent: string, override?: string) {
  if (!override) return parent;
  return openAICompatibleConfig() ? "openai-compatible/" + override : override;
}

// Eve rebuilds the Code Mode description after registration. Reflect only
// the resolved catalog in the model request. Never change tool admission.
function visibleTools(transports?: ReadonlySet<string>): LanguageModelMiddleware {
  return {
    specificationVersion: "v4",
    async transformParams({ params }) {
      const tools = params.tools?.filter(tool => !transports?.has(tool.name));
      const discovery = tools?.some(tool => tool.name === "eve__search");
      return { ...params, tools: tools?.map(tool => {
        if (tool.type !== "function" || tool.name !== "workflow") return tool;
        const { properties } = tool.inputSchema;
        if (!properties?.js || typeof properties.js !== "object") return tool;
        return {
          ...tool, description: workflowDescription(!!transports, discovery),
          inputSchema: { ...tool.inputSchema, properties: {
            ...properties, js: { ...properties.js, description: workflowInput },
          } },
        };
      }) };
    },
  };
}

export function selectModel(sessionId: string, override?: string, transports?: ReadonlySet<string>) {
  const selection = resolveModel(sessionId, override);
  if (!transports && typeof selection === "string") return selection;
  const resolved = typeof selection === "string" ? { model: gateway(selection) } : selection;
  return { ...resolved, model: wrapLanguageModel({ model: resolved.model, middleware: visibleTools(transports) }) };
}

function resolveModel(sessionId: string, override?: string) {
  if (override?.startsWith("codex/")) {
    return { model: codexModel(override.slice("codex/".length), codexEffort().value), modelContextWindowTokens: codexWindow() };
  }
  const config = openAICompatibleConfig();
  if (!config) return override ?? gatewayModel;
  const modelId = override ?? config.modelId;

  return {
    model: compatibleModel({ ...config, modelId }, sessionId),
    ...(modelId === config.modelId && { modelContextWindowTokens: contextWindowTokens() }),
  };
}

function isOpenCode(config: { baseURL: string }) {
  return new URL(config.baseURL).origin === "https://opencode.ai";
}

function compatibleModel(config: NonNullable<ReturnType<typeof openAICompatibleConfig>>, sessionId?: string, summary = false) {
  const model = createOpenAICompatible({
    name: "openai-compatible",
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    includeUsage: true,
  }).chatModel(config.modelId);
  if (!isOpenCode(config)) return model;

  // Direct models have a session ID. Delegated model IDs use Eve's conversation ID.
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async transformParams({ params }) {
        const effort = summary ? "low" : compatibleEffort();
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

// Durable Eve subagents can only save model IDs. Register a separate
// OpenCode binding so summary calls do not inherit maximum reasoning effort.
function summaryId(config: NonNullable<ReturnType<typeof openAICompatibleConfig>>) {
  if (isOpenCode(config) && config.modelId.startsWith("deepseek-v4"))
    return "melon-summary/" + config.modelId;
}

export function webCompaction(model: string) {
  const config = openAICompatibleConfig();
  if (!config || model !== "openai-compatible/" + config.modelId) return {};
  const id = summaryId(config);
  return id ? { compaction: { model: id, modelContextWindowTokens: contextWindowTokens() } } : {};
}

// Resolve dynamic subagent IDs without redirecting unrelated Gateway models.
export function configureProvider(overrides: (string | undefined)[] = []) {
  const config = openAICompatibleConfig();
  if (!config) return;
  const ids = new Set([config.modelId, ...overrides.filter((id): id is string => !!id && !id.startsWith("codex/"))]);
  const summary = summaryId(config);
  const sdk = globalThis as typeof globalThis & { AI_SDK_DEFAULT_PROVIDER?: typeof gateway };
  Object.assign(sdk, { AI_SDK_DEFAULT_PROVIDER: customProvider({
    languageModels: {
      ...Object.fromEntries([...ids].map(modelId => [
        "openai-compatible/" + modelId, wrapLanguageModel({
          model: compatibleModel({ ...config, modelId }), middleware: visibleTools(),
        }),
      ])),
      ...(summary && { [summary]: compatibleModel(config, undefined, true) }),
    },
    fallbackProvider: sdk.AI_SDK_DEFAULT_PROVIDER ?? gateway,
  }) });
}

export const model = defineDynamic((ctx) => selectModel(ctx.session.id));

export function checkModel() {
  if (!openAICompatibleConfig() && !hasGatewayCredentials())
    throw new Error("Set AI_GATEWAY_API_KEY or configure OPENAI_COMPATIBLE_BASE_URL, OPENAI_COMPATIBLE_API_KEY and OPENAI_COMPATIBLE_MODEL.");
}

export function configuredWindow(modelId?: string) {
  if (modelId?.startsWith("codex/")) return codexWindow();
  const config = openAICompatibleConfig();
  if (config && (modelId === config.modelId || modelId === "openai-compatible/" + config.modelId))
    return contextWindowTokens();
}

// A delegate on a different provider cannot inherit the lead's context budget.
export function delegatedSelection(parent: string, override?: string) {
  const model = delegatedModel(parent, override);
  const tokens = configuredWindow(model);
  return { model, ...(tokens && { modelContextWindowTokens: tokens }) };
}

/** Project the host's actual model choices without creating a session, contacting a
 * provider, or inspecting any generated reasoning. Only registered overrides (even
 * an explicit undefined) identify children using this host's delegatedSelection. */
export function roleSettings(models: AgentModels, child?: string): ModelSettings | undefined {
  if (child && !Object.hasOwn(models.subagents, child)) return;
  try {
    const parent = models.lead ?? selectedModelId();
    const override = child ? models.subagents[child] : models.lead;
    const selection = child ? delegatedSelection(parent, override) : undefined;
    const model = override ?? parent;
    const codex = model.startsWith("codex/") ? codexEffort() : undefined;
    const config = codex ? undefined : openAICompatibleConfig();
    const reasoning = codex?.value ?? (config && isOpenCode(config) ? compatibleEffort() : undefined);
    const inherited = !!child && !override;
    return {
      model,
      modelSource: inherited ? "inherited" : override ? "explicit" : "default",
      ...(reasoning && { reasoning }),
      reasoningSource: !reasoning ? "default" : inherited ? "inherited" : codex?.explicit === false ? "default" : "explicit",
      contextWindow: selection ? selection.modelContextWindowTokens : configuredWindow(parent),
    };
  } catch {
    // Invalid provider configuration has no effective settings. Keep the rest of the catalog usable.
    return;
  }
}
