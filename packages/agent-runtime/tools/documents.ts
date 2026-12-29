import { defineTool, type ToolContext } from "eve/tools";
import { z } from "zod";

const revision = z.string().regex(/^[a-f0-9]{64}$/);

export const documentDescriptor = {
  description: "Save one authorized workspace document. Use its exact /workspace/knowledge path and the revision returned by read_file. On conflict, read the latest document and preserve newer edits.",
  inputSchema: z.strictObject({ path: z.string().max(512), revision, body: z.string() }),
};

type Save = (input: z.infer<typeof documentDescriptor.inputSchema>, context: ToolContext) => Promise<{ revision: string }>;
export function documentTool(save: Save) {
  return defineTool({ ...documentDescriptor, execute: save });
}
