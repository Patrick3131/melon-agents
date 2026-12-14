interface Counts {
  inputTokens?: unknown; outputTokens?: unknown; cacheReadTokens?: unknown; cacheWriteTokens?: unknown;
}

export function RequestUsage({ counts, title }: { counts: Counts; title: string }) {
  const { inputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write } = counts;
  const hit = typeof read === "number" && typeof input === "number" && input > 0
    ? (100 * Math.max(0, Math.min(input, read)) / input).toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%" : undefined;
  const format = (n: unknown) => typeof n === "number" ? n.toLocaleString() : "Unavailable";
  return <section className="request-usage" aria-label={title}><strong>{title}</strong><dl>
    <div><dt>Input context</dt><dd>{format(input)}</dd></div>
    <div><dt>Uncached input</dt><dd>{format(typeof read === "number" && typeof input === "number" ? Math.max(0, input - read) : undefined)}</dd></div>
    <div><dt>Output tokens</dt><dd>{format(output)}</dd></div>
    <div><dt>Cache read</dt><dd>{format(read)}{hit && " · " + hit}</dd></div>
    <div><dt>Cache write</dt><dd>{format(write)}</dd></div>
  </dl></section>;
}
