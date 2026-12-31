import { codexModel } from "./codex";
import { bashDescription, scriptGuide, scriptLanguages } from "../tools/sandbox/capabilities";
import { workflowDescription, workflowGuide, workflowInput } from "../tools/workflow-help";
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
  return !override.startsWith("codex/") && openAICompatibleConfig() ? "openai-compatible/" + override : override;
}

export function toolProfile(tools: readonly {
  name: string; description?: string; inputSchema?: { properties?: Record<string, unknown> };
}[]) {
  const delegates = tools.some(tool => tool.name === "agent" ||
    (tool.inputSchema?.properties?.message && tool.inputSchema.properties.taskId));
  const names = new Set(tools.map(tool => tool.name.split("__").at(-1)));
  const discovery = tools.some(tool => tool.name === "eve__search");
  const skills = tools.some(tool => tool.name === "eve__skill");
  const scripts = tools.some(tool =>
    tool.name.split("__").at(-1) === "bash" && tool.description?.includes(bashDescription));
  const guidance = [
    "Choose the simplest effective approach. Verify important results and answer concisely.",
    names.has("read_file") && "Read relevant sections. Session scratch files are temporary.",
    (names.has("grep") || names.has("glob")) && "Find existing work before creating a copy.",
    scripts && scriptGuide && `Use small scripts with ${scriptGuide} for extraction or repeated checks. Inspect unfamiliar scripts first.`,
    names.has("workflow") && workflowGuide,
    names.has("workspace_database") && "Use managed SQLite for structured datasets.",
    discovery && "Discover additional tools on demand.",
    skills && "Consult relevant skills as needed.",
    delegates && "Delegate distinct tasks when helpful. Request concise findings and evidence links, never private scratch paths.",
  ].filter(Boolean).join(" ");
  return { guidance, discovery, delegates, ...(scripts && { scripts: scriptLanguages }) };
}

// Eve rebuilds the Code Mode description after registration. Reflect only
// the resolved catalog in the model request. Never change tool admission.
function visibleTools(transports?: ReadonlySet<string>): LanguageModelMiddleware {
  return {
    specificationVersion: "v4",
    async transformParams({ params }) {
      const tools = params.tools?.filter(tool => !transports?.has(tool.name));
      // Eve's dynamic instructions run before it finalises the per-call tool list.
      // Use that final list without making another discovery or permission request.
      const choice = params.toolChoice;
      const available = tools?.filter(tool => tool.type === "function" && choice?.type !== "none" &&
        (choice?.type !== "tool" || choice.toolName === tool.name)) ?? [];
      const { guidance, discovery, delegates } = toolProfile(available.filter(tool => tool.type === "function"));
      const prompt = [...params.prompt];
      const first = prompt[0];
      if (first?.role === "system") prompt[0] = { ...first, content: first.content + "\n\n" + guidance };
      else prompt.unshift({ role: "system", content: guidance });
      return { ...params, prompt, tools: tools?.map(tool => {
        if (tool.type !== "function" || tool.name.split("__").at(-1) !== "workflow") return tool;
        const { properties } = tool.inputSchema;
        if (!properties?.js || typeof properties.js !== "object") return tool;
        return {
          ...tool, description: workflowDescription(delegates, discovery),
          inputSchema: { ...tool.inputSchema, properties: {
            ...properties, js: { ...properties.js, description: workflowInput },
          } },
        };
      }) };
    },
  };
}

export function selectModel(sessionId: string, override?: string, transports?: ReadonlySet<string>) {
  const resolved = resolveModel(sessionId, override);
  return { ...resolved, model: wrapLanguageModel({ model: resolved.model, middleware: visibleTools(transports) }) };
}

function resolveModel(sessionId?: string, override?: string) {
  if (override?.startsWith("codex/")) {
    return { model: codexModel(override.slice("codex/".length), codexEffort().value), modelContextWindowTokens: codexWindow() };
  }
  const config = openAICompatibleConfig();
  if (!config) return { model: gateway(override ?? gatewayModel), modelContextWindowTokens: undefined };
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
  const ids = new Set([config?.modelId ?? gatewayModel, ...overrides.filter((id): id is string => !!id)]);
  const summary = config && summaryId(config);
  const sdk = globalThis as typeof globalThis & { AI_SDK_DEFAULT_PROVIDER?: typeof gateway };
  Object.assign(sdk, { AI_SDK_DEFAULT_PROVIDER: customProvider({
    languageModels: {
      ...Object.fromEntries([...ids].map(modelId => {
        const id = delegatedModel(modelId, modelId);
        const { model } = resolveModel(undefined, modelId);
        return [id, wrapLanguageModel({ model, middleware: visibleTools() })];
      })),
      ...(config && summary && { [summary]: compatibleModel(config, undefined, true) }),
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
