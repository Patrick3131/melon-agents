import type { Json } from "@melon/agent-contract";
import type { State } from "../assessment/invoke";

export const submissionDescription =
  "Submit the final assessment. Correct any rejected submission before finishing.";

export function submitAssessment(state: State, answer: Json): Json {
  const feedback = state.request.submissionFeedback?.(answer);
  if (feedback) return { accepted: false, feedback };
  state.accepted ??= answer;
  return { accepted: true };
}
