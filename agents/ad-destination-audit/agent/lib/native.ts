import { delegateCapability } from "@melon/agent-runtime";
export {
  beginAssignment,
  finishAssignment,
  canDelegate,
  delegateInput,
  isAssessment,
} from "@melon/agent-runtime";
export const delegate = {
  ...delegateCapability,
  description:
    "Assign an independent investigation, such as a multi-page offer or conflicting evidence. Supply a short question and the unsaved target IDs that share it. Returns a summary and verdict counts after the subagent saves its findings.",
};
