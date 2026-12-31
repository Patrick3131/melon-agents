import { roleContext } from "@melon/agent-contract";
import role from "../../agent.generated.json";

export function researchPrompt(guidance?: string) {
  return [roleContext(role).systemInstructions, guidance].filter(Boolean).join("\n\n");
}
