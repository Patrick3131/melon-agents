import type { AssessWithTools, RunContext } from "@melon/agent-contract";
import { systemPrompt } from "@melon/agent-runtime";
import { invoke, type State } from "@melon/agent-runtime/assessment";

// Exercise the same call and submission gates as the Eve tools. The loopback
// Eve integration suite separately covers model streaming and child sessions.
export function scriptedAssessment(
  calls: { name: string; args: Record<string, unknown> }[],
  report: RunContext["report"],
  transcript: string[],
): AssessWithTools {
  return async (request) => {
    transcript.push(systemPrompt(request));
    const state: State = {
      request,
      report,
      active: async () => true,
      attempt: "fixture",
      step: 0,
    };
    for (const { name, args } of calls) {
      const result = await invoke(state, String(++state.step), name, args);
      transcript.push(JSON.stringify(result));
      if (state.failure) throw state.failure;
      if (state.accepted !== undefined) return state.accepted;
    }
    throw Error("No accepted assessment");
  };
}
