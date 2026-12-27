// Removable compatibility boundary. Eve handles MCP transport and A2A state.
// No authored agent tool is exposed by this channel.
import { randomUUID } from "node:crypto";
import type { Installation } from "@melon/agent-runtime/host";
import { mcpChannel } from "eve/channels/mcp";
import type { AgentToolDescription, HttpRouteDefinition, InvokeToolFn } from "eve/channels";
import { z } from "zod";
import { grants, skills, type Grant } from "./delegation";
import { dashboardTurnUrl } from "./conversation-access";

type Handler = HttpRouteDefinition["handler"];
const id = z.string().trim().min(1).max(1024);
const task = z.strictObject({ agent: id, taskId: id });
const operations = {
  send_message: {
    description: "Start a conversation with agent and save contextId. Send contextId alone with later messages after completion. For a working task or requested input, use taskId instead, then poll get_task by contextId for the latest answer. Reuse messageId on retries. Do not retry a lost first response automatically.",
    schema: z.strictObject({ agent: id, message: z.string().trim().min(1).max(16000),
      contextId: id.optional(), taskId: id.optional(), messageId: z.uuid().optional() }),
  },
  get_task: {
    description: "Read the latest turn by contextId, or a specific turn by taskId. Supply exactly one. Check the latest message after steering. Poll working tasks at most once every 3 seconds. Present dashboardUrl, when available, as Open in dashboard.",
    schema: z.strictObject({ agent: id, taskId: id.optional(), contextId: id.optional() }),
  },
  cancel_task: { description: "Request cancellation of a running task. Check status until terminal.", schema: task },
};

function catalog(allowed: Grant[]): AgentToolDescription[] {
  const agents = skills(allowed);
  return Object.entries(operations).map(([name, op]) => {
    const schema = z.toJSONSchema(op.schema);
    return { name, approval: false,
      description: name === "send_message" ? [op.description, ...agents.map(a => a.id + " — " + a.name + ". " + a.description)].join("\n") : op.description,
      inputSchema: { ...schema, properties: { ...schema.properties, agent: { type: "string", enum: agents.map(a => a.id) } } } as unknown as AgentToolDescription["inputSchema"],
    };
  });
}

function command(name: string, input: unknown) {
  if (name === "send_message") {
    const parsed = operations.send_message.schema.safeParse(input);
    if (!parsed.success) return;
    const { agent, message, contextId, taskId, messageId } = parsed.data;
    if (contextId && taskId) return;
    return { agent, method: "SendMessage", params: {
      message: { role: "ROLE_USER", parts: [{ text: message }], messageId: messageId ?? randomUUID(), contextId, taskId },
      configuration: { returnImmediately: true, historyLength: 0 },
    } };
  }
  if (name === "get_task") {
    const read = operations.get_task.schema.safeParse(input);
    if (!read.success || !!read.data.contextId === !!read.data.taskId) return;
    if (read.data.contextId) return { agent: read.data.agent, method: "ListTasks", params: {
      contextId: read.data.contextId, pageSize: 1, historyLength: 1, includeArtifacts: true,
    } };
  }
  const parsed = task.safeParse(input);
  if (!parsed.success || (name !== "get_task" && name !== "cancel_task")) return;
  return { agent: parsed.data.agent, method: name === "get_task" ? "GetTask" : "CancelTask",
    params: { id: parsed.data.taskId, ...(name === "get_task" && { historyLength: 0 }) } };
}

export function conversationMcp(entries: Installation[], dispatch: (grant: Grant) => Handler): Handler {
  return async (request, ctx) => {
    let allowed: Grant[] = [];
    const channel = mcpChannel({
      agent: false, tools: true,
      auth: async req => {
        allowed = await grants(entries, req);
        return allowed[0]?.auth ?? null;
      },
    });
    const route = channel.routes.find(r => r.transport === "http" && r.method === request.method);
    if (!route || route.transport !== "http") return new Response(null, { status: 405 });
    const invokeTool: InvokeToolFn = async (name, input, { signal }) => {
      const call = command(name, input);
      const grant = allowed.find(g => g.entry.agent.definition.id === call?.agent);
      if (!call || !grant) return { outcome: "rejected", reason: "Invalid request or inaccessible agent." };
      const { method, params } = call;
      const url = new URL("/eve/v1/studio/a2a/" + call.agent, request.url);
      const rpc = new Request(url, { method: "POST", signal,
        headers: { host: url.host, "content-type": "application/json", "a2a-version": "1.0" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const response = await dispatch(grant)(rpc, ctx);
      const body = await response.json();
      const result = method === "ListTasks" ? body.result?.tasks?.[0] : body.result?.task ?? body.result;
      if (!response.ok || body.error || !result?.id) {
        const value = body.error?.message ?? "Could not read the task. Check its status before retrying.";
        return { outcome: "completed", output: { error: value }, modelOutput: { type: "error-text", value } };
      }
      const dashboardUrl = await dashboardTurnUrl(grant.entry, result, signal ?? request.signal);
      const output = {
        contextId: result.contextId, taskId: result.id, status: result.status,
        latestMessageId: result.history?.at(-1)?.messageId ?? ("message" in params ? params.message?.messageId : null) ?? null,
        artifacts: result.artifacts ?? [], ...(dashboardUrl && { dashboardUrl }),
      };
      return { outcome: "completed", output, modelOutput: { type: "json", value: output } };
    };
    // Inherit Eve's request-scoped channel context, overriding only the two
    // public tool callbacks. Never fall through to the host's internal tools.
    const args = Object.assign(Object.create(ctx), {
      describe: async () => ({ name: "Melon Agents", tools: catalog(allowed), skills: [] }),
      invokeTool,
    });
    return route.handler(request, args);
  };
}
