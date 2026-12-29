import { defineTool, offloadContent } from "eve/tools";
import { canPersistUrl, redact } from "@melon/agent-contract";
import type { ResearchTool } from "@melon/tool-providers/research";
import type { Access } from "../../host";

export type ResearchAccess = (session: Parameters<Access>[0]) => boolean;

export function bindWebTool(
  tool: ResearchTool,
  allowed: ResearchAccess,
  failureNote = "Source unavailable. Try another public source or report the gap.",
) {
  return defineTool({
    description: tool.description,
    inputSchema: tool.inputSchema,
    toModelOutput: offloadContent({ fallback: "summary" }),
    async execute(input: Record<string, unknown>, context) {
      const { session, abortSignal } = context;
      if (!allowed(session)) throw Error("Research access denied");
      abortSignal.throwIfAborted();
      let result;
      try {
        result = await tool.run(input, abortSignal, undefined, session.id);
      } catch {
        abortSignal.throwIfAborted();
        return {
          rows: [],
          note: failureNote,
        };
      }
      abortSignal.throwIfAborted();
      if (!allowed(session)) throw Error("Research access changed");
      return redact({
        rows: result.rows
          .filter((row) => /^https?:\/\//i.test(row.url) && canPersistUrl(row.url))
          .map((row) => ({ ...row })),
        content: result.content ?? "",
        next: result.next ?? "",
        note: result.note ?? "",
      });
    },
  });
}
