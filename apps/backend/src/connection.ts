import { z } from "zod";
import type { Installation } from "@melon/agent-runtime/host";
import { operator } from "./operator";

const value = z.string().min(1).max(2048);
const input = z.discriminatedUnion("action", [
  z.strictObject({action: z.literal("connect"), browser: value}),
  z.strictObject({action: z.literal("disconnect")}),
  z.strictObject({action: z.literal("callback"), browser: value, state: value,
    code: value.optional(), issuer: value.optional()}),
]);

export async function manageConnection(req: Request, id: string, entries: Installation[]) {
  const headers = {"cache-control": "private, no-store"};
  const unavailable = () => Response.json({error: "Connection unavailable"}, {status: 404, headers});
  if (operator(req) !== "local" || req.method !== "POST" ||
    req.headers.get("content-type") !== "application/json") return unavailable();
  const body = await req.json().catch(() => null);
  const entry = entries.find(e => e.agent.definition.id === body?.agent);
  const provider = entry?.connections;
  if (!provider?.manage || provider.integration?.id !== id) return unavailable();
  const command = input.safeParse(body?.command);
  if (!command.success) return unavailable();
  try {
    return Response.json(await provider.manage(command.data), {headers});
  } catch {
    return Response.json({error: "Could not update connection. Try connecting again."}, {status: 400, headers});
  }
}
