import agent from "../definition";
import { layout } from "../agent/lib/workspace";
import { activeAssessmentRun, isAssessment, assessmentAuth } from "@melon/agent-runtime";
import type { Installation } from "@melon/agent-runtime/host";

export const installation: Installation = {
  agent, layout,
  legacyActivityRoots: { "1.0.0": "audit" },
  authenticate: async request => {
    const auth = assessmentAuth(request);
    return auth && { ...auth, attributes: { melonMount: "audit" } };
  },
  async access(session) {
    if (!isAssessment(session)) return null;
    const run = await activeAssessmentRun(session);
    return run ? { run } : null;
  },
};
