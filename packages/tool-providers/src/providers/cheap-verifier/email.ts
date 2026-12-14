import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { ResearchTool } from "../../research/types";
import { nativeSchema } from "../../schema";

const endpoint = "https://api.cheapverifier.com/v1/email-validation";
const input = z.strictObject({ email: z.email().max(254) });
const verdict = z.object({
  email: z.email(),
  outcome: z.enum(["valid", "invalid", "catch_all", "unknown"]),
  isCatchAll: z.boolean().nullish(),
});

async function lookup(email: string, key: string, signal: AbortSignal) {
  let url = new URL(endpoint);
  url.searchParams.set("email", email);
  url.searchParams.set("mode", "advanced");
  let polling = false;
  while (true) {
    signal.throwIfAborted();
    const response = await fetch(url, {
      headers: { "X-API-KEY": key, Accept: "application/json" },
      redirect: "error",
      signal,
    });
    if (!response.ok) return;
    const body = await response.json().catch(() => null);
    if (response.status !== 202 && body?.status !== "pending" && body?.code !== "VALIDATION_PENDING") {
      const result = verdict.safeParse(body?.data);
      if (!result.success || result.data.email.toLowerCase() !== email.toLowerCase()) return;
      const { outcome, isCatchAll } = result.data;
      return outcome === "valid" && isCatchAll ? "catch_all" : outcome;
    }
    if (!polling) {
      const id = body?.fileId ?? body?.data?.fileId;
      if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(id)) return;
      url = new URL(endpoint + "/status/" + id);
      polling = true;
    }
    await delay(1000, undefined, { signal });
  }
}

export function cheapVerifier(key: string): ResearchTool {
  return {
    name: "verify_email",
    group: "contact",
    requiresEvidence: true,
    description: "Check deliverability of one published business email from your research evidence via Cheap Verifier. Costs credits. Never submit guesses, private addresses or inbound sender details.",
    inputSchema: nativeSchema(z.toJSONSchema(input)),
    async run(args, signal, evidence = [], _scope, reserveCharge) {
      const parsed = input.safeParse(args);
      if (!parsed.success) return { rows: [], note: "Supply one published business email." };
      const { email } = parsed.data;
      const source = evidence.find(row =>
        row.excerpt.split(/[^a-zA-Z0-9.!#$%&'*+/=?^_\x60{|}~@-]+/)
          .some(token => token.replace(/\.$/, "").toLowerCase() === email.toLowerCase()));
      if (!source) return { rows: [], note: "Find the exact address in public research evidence first." };
      if (reserveCharge && !await reserveCharge(email.toLowerCase()))
        return { rows: [], note: "Verification already requested. Reuse earlier results." };
      const status = await lookup(email, key, AbortSignal.any([signal, AbortSignal.timeout(25000)]));
      if (!status) return { rows: [], note: "Email verification unavailable. Leave the address unverified." };
      const guidance = status === "valid" ? "Mailbox appears deliverable. Identity and role are unconfirmed."
        : status === "invalid" ? "Do not recommend this address."
        : "Deliverability is uncertain. Prefer LinkedIn or an official program.";
      return {
        provider: "cheapverifier",
        rows: [{
          url: source.url,
          title: "Cheap Verifier · " + status,
          excerpt: email + " — Cheap Verifier: " + status + ". " + guidance,
        }],
      };
    },
  };
}
