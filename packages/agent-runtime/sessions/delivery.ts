import {
  Client,
  type ClientSession,
  type ClientSessionState,
} from "eve/client";
import { delivery, emptySessionView, foldEvents, reply } from "eve/events";
import { z } from "zod";

export function eveOrigin() {
  const port = process.env.PORT || "3211";
  if (!/^\d+$/.test(port)) throw Error("Invalid local Eve port");
  return "http://127.0.0.1:" + port;
}

// A dashboard run can stop outside Eve. Check ownership without overlapping
// database reads. The caller cancels its own Eve session or specific turn.
export function watchRun(active: (() => Promise<boolean>) | undefined, interval: number) {
  const controller = new AbortController();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function check() {
    try {
      const running = await active?.();
      if (stopped) return;
      if (!running) controller.abort();
      else timer = setTimeout(check, interval);
    } catch (error) {
      if (!stopped) controller.abort(error);
    }
  }
  if (active) timer = setTimeout(check, interval);
  return {
    signal: controller.signal,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

// Eve 1.11 exposes retry keys on its HTTP channel, but omits them from the
// typed JS client. Keep receipt submission here and use Eve's stream and
// selectors for all observation. Never retry by dispatching an unkeyed turn.
export function runSession(origin: string, bearer: string) {
  const client = new Client({ baseUrl: origin, auth: { bearer } });
  async function submit(suffix: string, payload: object, signal?: AbortSignal) {
    const response = await fetch(origin + "/eve/v1/session" + suffix, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + bearer,
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok)
      throw Error("Eve rejected session request (" + response.status + ")");
    return response.json();
  }
  return {
    async create(operationId: string) {
      const { sessionId, inbox } = z
        .object({ sessionId: z.string(), inbox: z.string().optional() })
        .parse(await submit("", { operationId }));
      return client.sessions.attach(sessionId, { inbox }).state;
    },
    attach(state: ClientSessionState) {
      return client.sessions.attach(state.sessionId, state);
    },
    async send(
      session: ClientSession,
      idempotencyKey: string,
      message: string,
      schema: z.ZodType,
      signal: AbortSignal,
      accepted?: string,
      record?: (deliveryId: string, turnId?: string) => Promise<void>,
    ) {
      const outputSchema = z.toJSONSchema(schema, { target: "draft-7" });
      delete outputSchema.$schema;
      const receipt = accepted
        ? { deliveryId: accepted }
        : z.object({ deliveryId: z.string() }).parse(
            await submit(
              "/" + encodeURIComponent(session.id),
              {
                message,
                idempotencyKey,
                outputSchema,
              },
              signal,
            ),
          );
      if (!accepted) await record?.(receipt.deliveryId);
      let view = emptySessionView();
      let observed: string | undefined;
      for await (const event of session.stream({ signal })) {
        view = foldEvents(view, [event]);
        const call = delivery(view, receipt.deliveryId);
        if (call?.turnId && !observed) {
          observed = call.turnId;
          await record?.(receipt.deliveryId, observed);
        }
        if (call?.status !== "settled") continue;
        if (call.outcome !== "handled" || !call.turnId)
          throw Error("Eve delivery did not finish");
        const result = reply(view, call.turnId).findLast(
          (part) => part.kind === "result",
        )?.value;
        return { result, view, turnId: call.turnId };
      }
      throw Error("Session ended before reply");
    },
  };
}
