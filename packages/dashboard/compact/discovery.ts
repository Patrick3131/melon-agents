import { scopeKey, uuid, type Destination } from "./delivery";
export type Source = { name: string; url: string };
export type Summary = {
  key: string;
  id: string;
  subject?: string;
  createdAt: string;
};
export type Page = { targets: Destination[]; rows: Summary[]; next?: string };
export type Catalog = Page & {
  source: Source;
  error?: boolean;
  denied?: boolean;
};
export type Suggestion = { key: string; context?: Destination["context"] };

export async function discover(
  source: Source,
  signal: AbortSignal,
  previous?: Catalog,
): Promise<Catalog> {
  const empty = { source, targets: [], rows: [] };
  try {
    const url = new URL(source.url, location.origin);
    if (url.origin !== location.origin) throw Error();
    if (previous?.next) url.searchParams.set("cursor", previous.next);
    const res = await fetch(url.href, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(24000)]),
      cache: "no-store",
      redirect: "error",
    });
    const data = await res.json();
    if (!res.ok) {
      if (data?.error === "denied") return { ...empty, denied: true };
      throw Error();
    }
    const page: Page = data;
    const targets = page.targets.map((t) => {
      if (
        !t.key ||
        !t.agent ||
        !t.name ||
        !t.scope ||
        !t.endpoint?.startsWith("/") ||
        new URL(t.endpoint, location.origin).origin !== location.origin
      )
        throw Error();
      return { ...t, context: undefined, source: source.url };
    });
    const rows = page.rows.filter(
      (r) => uuid.test(r.id) && targets.some((t) => t.key === r.key),
    );
    const kept =
      previous?.rows.filter((r) =>
        previous.targets.some(
          (old) =>
            old.key === r.key &&
            targets.some((t) => scopeKey(t) === scopeKey(old)),
        ),
      ) ?? [];
    return {
      source,
      targets,
      rows: [...new Map([...kept, ...rows].map((r) => [r.id, r])).values()],
      next: page.next,
    };
  } catch {
    return { ...empty, error: true };
  }
}

export function resolveLink(targets: Destination[], params: URLSearchParams) {
  const key = params.get("chatScope");
  const id = params.get("chat");
  if (!key || !id || !uuid.test(id)) return;
  const matches = targets.filter(
    (t) => t.key === key || (uuid.test(key) && t.key.split(":")[1] === key),
  );
  if (matches.length === 1) return { target: matches[0], id };
}

export function linkedWorkspace(t: Destination, id: string) {
  const away = t.links?.find((link) => location.pathname.startsWith(link.from));
  if (!away) return;
  const url = new URL(away.href, location.origin);
  if (url.origin !== location.origin) return;
  url.searchParams.set("chat", id);
  url.searchParams.set("chatScope", t.key);
  return {
    href: url.href,
    label: away.label,
  };
}
