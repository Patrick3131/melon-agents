import {
  Client,
  type ClientSession,
  type ClientSessionState,
} from "eve/client";
import { delivery, emptySessionView, foldEvents, reply } from "eve/events";
import type { z } from "zod";

export { eveOrigin } from "./config";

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

// Session creation and turn delivery have separate retry keys in Eve.
export function runSession(origin: string, bearer: string) {
  const client = new Client({ baseUrl: origin, auth: { bearer } });
  return {
    async create(operationId: string) {
      const { session } = await client.sessions.create({ operationId });
      return session.state;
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
      const deliveryId = accepted ?? (await session.send(message, {
        idempotencyKey, outputSchema: schema, signal,
      })).deliveryId;
      if (!accepted) await record?.(deliveryId);
      // A report may refer to a specialist from a previous turn. Read the
      // complete session even when resuming an already accepted delivery.
      let view = emptySessionView();
      let observed: string | undefined;
      for await (const event of session.stream({ signal })) {
        view = foldEvents(view, [event]);
        const call = delivery(view, deliveryId);
        if (call?.turnId && !observed) {
          observed = call.turnId;
          await record?.(deliveryId, observed);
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
