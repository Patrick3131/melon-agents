import {
  Client,
  type ClientSession,
  type ClientSessionState,
} from "eve/client";
import { delivery, emptySessionView, foldEvents, reply } from "eve/events";
import { z } from "zod";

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
        return reply(view, call.turnId).findLast(
          (part) => part.kind === "result",
        )?.value;
      }
      throw Error("Session ended before reply");
    },
  };
}
