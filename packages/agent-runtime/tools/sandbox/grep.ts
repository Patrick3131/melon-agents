import { defineTool } from "eve/tools";
import grep from "eve/tools/grep";
import readFile from "eve/tools/read_file";

// Just Bash 3.6.4 rejects rg --context and drops surrounding lines with
// rg --json -C. Keep Eve's path checks and matching, then read bounded windows
// through the same sandbox grant. Remove once its JSON mode emits context.
export default defineTool({
  ...grep,
  async execute(input, ctx) {
    const context = !input.outputMode || input.outputMode === "content" ? input.context : 0;
    const matches = await grep.execute(context ? { ...input, context: 0, outputMode: "content" } : input, ctx);
    if (Symbol.asyncIterator in matches) throw Error("Unexpected streaming grep result");
    if (!context || !matches.matchCount) return matches;

    const limit = Math.min(input.limit ?? 50, 200);
    const radius = Math.min(context, limit);
    const files = new Map<string, Set<number>>();
    for (const row of matches.content.split("\n")) {
      const match = /^(.+?):(\d+):/.exec(row);
      if (!match) continue;
      const [, path, line] = match;
      if (path !== matches.path && !path.startsWith(matches.path + "/")) continue;
      const numbers = files.get(path) ?? new Set<number>();
      numbers.add(Number(line));
      files.set(path, numbers);
    }
    const rows: string[] = [];
    let bytes = 0, matchCount = 0, truncated = matches.truncated;
    outer: for (const [filePath, lines] of files) {
      let last = 0;
      for (const line of lines) {
        ctx.abortSignal.throwIfAborted();
        const offset = Math.max(last + 1, line - radius);
        const page = await readFile.execute({ filePath, offset, limit: line + radius - offset + 1 }, ctx);
        if (Symbol.asyncIterator in page || !page.content) return matches;
        last = offset - 1;
        for (const entry of page.content.split("\n")) {
          last++;
          const mark = lines.has(last) ? ":" : "-";
          const row = filePath + mark + last + mark + entry.replace(/^\d+: /, "");
          bytes += Buffer.byteLength(row) + 1;
          if (bytes > 65536 || rows.length >= limit) {
            truncated = true;
            break outer;
          }
          if (mark === ":") matchCount++;
          rows.push(row);
        }
        if (last === page.totalLines) break;
      }
    }
    if (!matchCount) return matches;
    return { ...matches, content: rows.join("\n"), truncated, matchCount };
  },
});
