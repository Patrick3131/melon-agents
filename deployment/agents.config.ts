import { installation as adwatch } from "../agents/competitor-ad-monitor/host";
import { installation as tracker } from "../agents/linkedin-competitor-tracker/host";
import { installation as audit } from "../agents/ad-destination-audit/host";
import { install as partner } from "../agents/brand-partner/host";
import type { Installation, Query } from "@melon/agent-runtime/host";

export function install(query: Query): Installation[] {
  return [audit, partner(query), tracker, adwatch];
}
