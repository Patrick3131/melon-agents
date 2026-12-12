import type { Json } from "./index.js";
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
  if (typeof value === "string" && /^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      let changed = false;
      if (url.username || url.password) {
        url.username = "";
        url.password = "";
        changed = true;
      }
      for (const key of url.searchParams.keys())
        if (secret.test(key)) {
          url.searchParams.set(key, "[redacted]");
          changed = true;
        }
      if (changed) return url.href;
    } catch {
      return value;
    }
  }
  return value;
}
