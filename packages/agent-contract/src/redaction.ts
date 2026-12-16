import type { Json } from "./catalog.ts";

const secret =
  /password|authorization|cookie|secret|credential|(?:access|refresh)[_-]?token|api[_-]?key|^token$|signature/i;
export function canPersistUrl(value: string) {
  const url = URL.parse(value);
  return Boolean(url && !url.username && !url.password &&
    !Array.from(url.searchParams.keys()).some((key) => secret.test(key)));
}
export function redact(value: Json): Json {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        secret.test(key) ? "[redacted]" : redact(v),
      ]),
    );
  if (typeof value !== "string") return value;
  // A chat message can contain several links alongside ordinary prose.
  return value.replace(/https?:\/\/[^\s<>"']+/gi, match => {
    const url = URL.parse(match);
    if (!url) return match;
    const keys = [...url.searchParams.keys()].filter(key => secret.test(key));
    if (!url.username && !url.password && !keys.length) return match;
    url.username = "";
    url.password = "";
    for (const key of keys) url.searchParams.set(key, "[redacted]");
    return url.href;
  });
}
