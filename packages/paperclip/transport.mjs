import { timingSafeEqual, randomUUID } from "node:crypto";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function verifyWake(headers, body, grant) {
  if (typeof grant.webhookKey !== "string" || grant.webhookKey.length < 32 || !uuid.test(grant.agentId)) return false;
  const expected = Buffer.from("Bearer " + grant.webhookKey);
  const supplied = Buffer.from(headers.authorization ?? "");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied)
    && uuid.test(body?.runId) && headers["x-paperclip-run-id"] === body.runId
    && body.agentId === grant.agentId && uuid.test(body.context?.issueId);
}

export function paperclip({ origin, agentKey }) {
  const base = new URL(origin);
  if (!agentKey || base.origin !== origin || (base.protocol !== "https:" &&
      !(base.protocol === "http:" && ["localhost", "127.0.0.1"].includes(base.hostname))))
    throw Error("Invalid board configuration");
  return async function api(runId, path, method = "GET", data) {
    if (!uuid.test(runId)) throw Error("Invalid run");
    const response = await fetch(origin + "/api/" + path, {
      method, redirect: "error", signal: AbortSignal.timeout(6000),
      headers: { authorization: "Bearer " + agentKey, "x-paperclip-run-id": runId, "content-type": "application/json" },
      body: data && JSON.stringify(data),
    });
    if (!response.ok) throw Error("Paperclip " + method + " " + path.split("/")[0] + " HTTP " + response.status);
    return response.json();
  };
}

async function readWake(req, identity) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Paperclip includes two rendered task briefs and runtime metadata even for a short chat.
    if (size > 1024 * 1024) throw new RangeError("Oversized wake");
    chunks.push(chunk);
  }
  const wake = JSON.parse(Buffer.concat(chunks).toString());
  return verifyWake(req.headers, wake, identity) ? wake : null;
}

// Route and identity come from the installation. Never accept role or operator
// mappings from the webhook. Paperclip can redeliver the same wake after restart.
export function webhook(routes, deliver) {
  const busy = new Set();
  return async (req, res) => {
    const respond = status => res.writeHead(status).end();
    const route = routes.get(req.url);
    if (!route) return respond(404);
    if (req.method === "HEAD") return respond(204);
    if (req.method !== "POST") return respond(405);
    const { identity } = route;
    if (busy.has(identity.agentId)) return respond(409);
    busy.add(identity.agentId);
    try {
      const wake = await readWake(req, identity);
      if (!wake) return respond(403);
      respond(await deliver(route, wake, req.headers));
    } catch (error) {
      if (!res.headersSent) respond(error instanceof RangeError ? 413 : 403);
    } finally {
      busy.delete(identity.agentId);
    }
  };
}

export function eveClient({ endpoint: url, authorization, maxLength = 8000 }) {
  if (!authorization) throw Error("Missing Eve authorization");
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1"))
    throw Error("Use a private TLS origin or host loopback");
  async function rpc(method, params) {
    const id = randomUUID();
    const res = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { authorization, "a2a-version": "1.0", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (!res.ok) throw Error("Eve A2A HTTP " + res.status);
    const body = await res.json();
    if (body.id !== id || body.error) throw Error("Eve task unavailable");
    const task = body.result?.task ?? body.result;
    if (!task?.id || !task.contextId || !task.status?.state || (params.id && task.id !== params.id))
      throw Error("Invalid Eve receipt");
    return { taskId: task.id, contextId: task.contextId, state: task.status.state, artifacts: task.artifacts };
  }
  return {
    start(messageId, text, contextId) {
      if (!messageId || !text?.trim() || text.length > maxLength) throw Error("Missing message ID or invalid message");
      return rpc("SendMessage", {
        message: { role: "ROLE_USER", messageId, ...(contextId ? { contextId } : {}), parts: [{ text }] },
        configuration: { returnImmediately: true, historyLength: 0 },
      });
    },
    read: id => rpc("GetTask", { id, historyLength: 0 }),
    cancel: id => rpc("CancelTask", { id }),
  };
}
