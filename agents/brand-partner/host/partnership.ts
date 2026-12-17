import { investigate } from "@melon/brand-partner/run";
import type { Launch } from "@melon/brand-partner/contracts";
import type { RunContext } from "@melon/agent-contract";
import { partnershipConfig } from "../config";
import { credential } from "./partnership-auth";
import type { Host } from "../agent/extension";

export function runPartner(request: Launch, context: RunContext, sql: Host["sql"]) {
  return investigate(request, context, { sql, credential, origin: partnershipConfig().origin });
}
