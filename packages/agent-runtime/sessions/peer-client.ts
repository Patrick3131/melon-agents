import { createHash, randomUUID } from "node:crypto";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { z } from "zod";
import type { Query } from "../host";
import { eveOrigin } from "./config";

const task = z.object({
  id: z.string(),
  contextId: z.string(),
  status: z.object({
    state: z.string(),
    message: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }).optional(),
  }),
  artifacts: z.array(z.object({ parts: z.array(z.object({ text: z.string().optional() })) })).optional(),
});
type PeerRequest = { lane?: number; resultId?: string } & (
  | { kind: "ask"; text: string }
  | { kind: "status"; offset?: number }
);
type PeerCall = {
  sql: Query;
  session: string;
  call: string;
  endpoint: string;
  authorization: string;
  messageId: string;
  request: PeerRequest;
  signal: AbortSignal;
  /** Trusted installation configuration for pre-existing storage. */
  tables?: { threads: string; answers: string; claims: string };
};

// Keep correlation local to the authenticated session and destination. The
// caller supplies the authorized projection, never a private conversation ID.
export async function callPeer({
  sql, session, call, endpoint, authorization, messageId, request, signal,
  tables = { threads: "melon_peer_threads", answers: "melon_peer_answers", claims: "melon_peer_claims" },
}: PeerCall) {
  const { threads, answers, claims } = tables;
  if (![threads, answers, claims].every(name => /^[a-z][a-z0-9_]*$/.test(name))) throw Error("Invalid peer storage");
  const caller = JSON.stringify([endpoint, session]);
  const reference = request.resultId;
  const post = async (method: string, params: unknown, abort = signal) => {
    const response = await fetch(
      eveOrigin() + "/eve/v1/studio/a2a/" + encodeURIComponent(endpoint),
      {
        method: "POST",
        headers: {
          authorization,
          "content-type": "application/json",
          "a2a-version": "1.0",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        redirect: "error",
        signal: AbortSignal.any([abort, AbortSignal.timeout(15000)]),
      },
    );
    if (!response.ok) throw Error("Peer unavailable");
    return response;
  };
  const rpc = async (method: string, params: unknown) => {
    const { result } = await (await post(method, params)).json();
    return task.parse(result?.task ?? result);
  };
  await sql(
    `CREATE TABLE IF NOT EXISTS ${threads}(session_id TEXT PRIMARY KEY, context_id TEXT NOT NULL,task_id TEXT NOT NULL,request_id TEXT NOT NULL)`,
  );
  await sql(
    `CREATE TABLE IF NOT EXISTS ${answers}(session_id TEXT NOT NULL, result_id TEXT NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY(session_id,result_id))`,
  );
  const lane = request.lane ?? 0;
  const slot = JSON.stringify([caller, lane]);
  const claimId = JSON.stringify([caller, reference ?? call]);
  const pending = (s: string) => /SUBMITTED|WORKING/.test(s);
  const page = async (answer: z.infer<typeof task>, resultId: string) => {
    if (pending(answer.status.state) && request.kind === "status") {
      // Listen in bounded steps. Eve checkpoints the result between subscriptions.
      try {
        const response = await post("SubscribeToTask", { id: answer.id });
        if (response.body && response.headers.get("content-type")?.includes("text/event-stream")) {
          const stream = response.body
            .pipeThrough(new TextDecoderStream())
            .pipeThrough(new EventSourceParserStream());
          for await (const event of stream) {
            const { result, error } = JSON.parse(event.data);
            const state = result?.statusUpdate?.status?.state ?? result?.task?.status?.state;
            if (error || (state && !pending(state))) break;
          }
        } else await response.body?.cancel();
      } catch {
        // A task can settle before subscription, or the stream can drop.
      }
      if (signal.aborted) {
        await post("CancelTask", { id: answer.id }, AbortSignal.timeout(5500))
          .then((r) => r.body?.cancel())
          .catch(() => undefined);
        signal.throwIfAborted();
      }
      answer = await rpc("GetTask", { id: answer.id, historyLength: 0 });
    }
    const evidence = answer.artifacts?.flatMap((a) => a.parts.map((p) => p.text)).join("\n") ?? "";
    const offset = request.kind === "status" ? (request.offset ?? 0) : 0;
    let end = offset + 8000;
    if (/[\uD800-\uDBFF]/.test(evidence.charAt(end - 1))) end--;
    return {
      status: answer.status.state,
      message: answer.status.message?.parts.map((p) => p.text).join("\n"),
      resultId,
      evidence: evidence.slice(offset, end),
      nextOffset: end < evidence.length ? end : undefined,
    };
  };
  if (request.kind === "status" && reference) {
    const [answer] = await sql(
      `SELECT task_id FROM ${answers} WHERE session_id=$1 AND result_id=$2`,
      [caller, reference],
    );
    if (!answer) return { status: "unknown result" };
    return page(await rpc("GetTask", { id: answer.task_id, historyLength: 0 }), reference);
  }
  const resultKey = (id: string) =>
    createHash("sha256")
      .update(JSON.stringify([caller, id]))
      .digest("hex");
  const remember = async (id: string, taskId: string) => {
    const resultId = resultKey(id);
    await sql(
      `INSERT INTO ${answers} VALUES($1,$2,$3) ON CONFLICT(session_id,result_id) DO NOTHING`,
      [caller, resultId, taskId],
    );
    return resultId;
  };
  // Serialize retries and two replies to the same result, independently of status lanes.
  await sql(
    `CREATE TABLE IF NOT EXISTS ${claims}(slot TEXT PRIMARY KEY, token TEXT NOT NULL, expires BIGINT NOT NULL)`,
  );
  const token = randomUUID();
  const now = Date.now();
  const claimSlot = async () =>
    (
      await sql(
        `INSERT INTO ${claims} VALUES($1,$2,$3) ON CONFLICT(slot) DO UPDATE SET token=excluded.token,expires=excluded.expires WHERE ${claims}.expires<$4 RETURNING token`,
        [claimId, token, now + 60000, now],
      )
    )[0];
  const claim = await claimSlot();
  if (!claim) return { status: "busy", submitted: false };
  try {
    if (request.kind === "status") {
      const [last] = await sql(`SELECT * FROM ${threads} WHERE session_id=$1`, [slot]);
      if (!last) return { status: "no task requested" };
      return page(await rpc("GetTask", { id: last.task_id, historyLength: 0 }), resultKey(String(last.request_id)));
    }
    const lookup = async (id: string) => {
      const [row] = await sql(
        `SELECT task_id FROM ${answers} WHERE session_id=$1 AND result_id=$2`, [caller, id],
      );
      return row && rpc("GetTask", { id: row.task_id, historyLength: 0 });
    };
    const prior = await lookup(resultKey(call));
    if (prior) return page(prior, resultKey(call));
    const previous = reference ? await lookup(reference) : undefined;
    if (reference && !previous) return { status: "unknown result" };
    if (previous && pending(previous.status.state)) return { status: "busy", submitted: false };
    const current = await rpc("SendMessage", {
      message: {
        role: "ROLE_USER",
        contextId: previous?.contextId,
        taskId: previous?.status.state === "TASK_STATE_INPUT_REQUIRED" ? previous.id : undefined,
        messageId,
        parts: [{ text: request.text }],
      },
      configuration: { returnImmediately: true, historyLength: 0 },
    });
    await sql(
      `INSERT INTO ${threads} VALUES($1,$2,$3,$4) ON CONFLICT(session_id) DO UPDATE SET context_id=excluded.context_id,task_id=excluded.task_id,request_id=excluded.request_id`,
      [slot, current.contextId, current.id, call],
    );

    return page(current, await remember(call, current.id));
  } finally {
    await sql(`DELETE FROM ${claims} WHERE slot=$1 AND token=$2`, [claimId, token]);
  }
}
