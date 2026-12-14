import agent from "../definition";
import { layout } from "../agent/lib/workspace";
import { activeAssessmentRun, isAssessment, assessmentAuth } from "@melon/agent-runtime";
import type { Installation } from "@melon/agent-runtime/host";

export const installation: Installation = {
  agent, layout, delegates: ["delegate"],
  legacyActivityRoots: { "1.0.0": "audit" },
  authenticate: async request => assessmentAuth(request),
  async access(session) {
    if (!isAssessment(session)) return null;
    const run = await activeAssessmentRun(session);
    return run ? { run } : null;
  },
};
