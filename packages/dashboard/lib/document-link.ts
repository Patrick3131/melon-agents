// Markdown links are relative to their document inside a single collection.
export function documentLink(current: string, href: string, route: (path: string) => string) {
  if (!href || /^(?:[a-z][a-z0-9+.-]*:|[/?#])/i.test(href)) return href;
  const parts = current.split("/").slice(0, -1);
  try {
    for (const raw of href.split(/[?#]/, 1)[0].split("/")) {
      const part = decodeURIComponent(raw);
      if (part === ".") continue;
      if (part === "..") {
        if (!parts.length) return undefined;
        parts.pop();
      } else {
        if (!part || /[/\\\0]/.test(part)) return undefined;
        parts.push(part);
      }
    }
  } catch { return undefined; }
  return parts.length ? route(parts.join("/")) + (href.match(/#.*$/)?.[0] ?? "") : undefined;
}
