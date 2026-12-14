import type { Assignment } from "@melon/agent-contract";

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function assignment(name: string, text: string, result: unknown): Assignment {
  return {
    title: name.replaceAll("_", " "),
    question: text,
    answer: typeof result === "string" ? result : undefined,
  };
}

export function tool(name: string, input: unknown, output: unknown) {
  const args = fields(input),
    data = fields(output);
  if (
    [
      "roster",
      "contact_enrichment",
      "verify_email",
    ].includes(name)
  )
    return { summary: "Restricted details" };
  const keys = [
    "name",
    "kind",
    "topic",
    "brand",
    "creator",
    "query",
    "domain",
    "username",
    "url",
    "urls",
    "profile",
    "market",
    "region",
    "platform",
    "action",
    "focus",
    "roles",
    "videoId",
    "channelId",
    "path",
  ];
  const entries = keys.filter((k) => args[k]).map((k) => [k, args[k]]);
  const sources = Array.isArray(data.sources)
    ? data.sources.slice(0, 8).map((item) => {
        const { title, url, excerpt } = fields(item);
        return [
          title,
          url,
          typeof excerpt === "string" && excerpt.slice(0, 350),
        ]
          .filter(Boolean)
          .join("\n");
      })
    : [];
  const summary = entries[0]?.[1];
  return {
    summary: summary ? String(summary) : undefined,
    request: entries.length
      ? entries
          .map(
            ([key, value]) =>
              String(key) +
              ": " +
              (Array.isArray(value) ? value.join(", ") : String(value)),
          )
          .join("\n")
      : undefined,
    result:
      [
        ...(typeof data.content === "string" && name === "web_answer" ? [data.content] : []),
        ...sources,
        ...(Array.isArray(data.gaps)
          ? data.gaps.filter((g) => typeof g === "string")
          : []),
      ].join("\n\n") || undefined,
  };
}
