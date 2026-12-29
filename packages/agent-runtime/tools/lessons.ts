import { defineTool, type ToolContext } from "eve/tools";
import { z } from "zod";

export const lessonDescriptor = {
  description: "Replace this role's lessons after a verified correction. Keep the situation, reason, default and exception. Use the supplied revision. On conflict read the latest guidance next turn.",
  inputSchema: z.strictObject({ revision: z.string().regex(/^[a-f0-9]{64}$/), body: z.string().max(2500) }),
};

type Save = (input: z.infer<typeof lessonDescriptor.inputSchema>, context: ToolContext) => Promise<{ revision: string }>;
export function lessonTool(save: Save) {
  return defineTool({ ...lessonDescriptor, execute: save });
}
