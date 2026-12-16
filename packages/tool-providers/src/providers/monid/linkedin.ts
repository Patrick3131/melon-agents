import { providerConfig } from "../../config";
import { monid, record } from "./client";

export type Post = {
  url: string;
  text: string;
  published: string;
  reactions?: number;
  comments?: number;
};
export type Engagement = {
  actor: string;
  profile: string;
  name: string;
  headline: string;
  kind: "reaction" | "comment";
  key: string;
  evidence: string;
  occurred: string;
};
export type Page<T> = { items: T[]; incomplete: boolean; skipped: number };
export interface Source {
  posts(url: string): Promise<Page<Post>>;
  events(url: string, kind: Engagement["kind"]): Promise<Page<Engagement>>;
}

// One collection (including screening) shares a counter and a rate-limit stop.
// Count attempted provider runs, not polling GETs or reused pages.
export function collection(source: Source) {
  let calls = 0;
  let limited = false;
  async function read<T>(request: () => Promise<T>) {
    if (limited) throw Error("Collection deferred (HTTP 429).");
    calls++;
    try {
      return await request();
    } catch (error) {
      if (error instanceof Error && error.message.includes("HTTP 429")) limited = true;
      throw error;
    }
  }
  return {
    get calls() {
      return calls;
    },
    get limited() {
      return limited;
    },
    posts: (url: string) => read(() => source.posts(url)),
    events: (url: string, kind: Engagement["kind"]) => read(() => source.events(url, kind)),
  };
}

export function linkedinUrl(value: unknown, type: "watch" | "post" | "actor") {
  if (typeof value !== "string") return "";
  const u = URL.parse(value);
  if (
    !u ||
    u.protocol !== "https:" ||
    !/^([a-z]{2}\.|www\.)?linkedin\.com$/.test(u.hostname) ||
    u.username ||
    u.password ||
    u.port
  )
    return "";
  const path = u.pathname.replace(/\/+$/, "");
  const valid =
    type === "watch"
      ? /^\/(in|company)\/[\w%.-]+$/
      : type === "actor"
        ? /^\/in\/[\w%.-]+$/
        : /^\/(posts\/[^/]+|feed\/update\/urn:li:(activity|share|ugcPost):\d+)$/;
  return valid.test(path) && !path.includes("groupPost") ? "https://www.linkedin.com" + path : "";
}

const str = (v: unknown) =>
  typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
function count(v: unknown) {
  const raw = str(v);
  return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined;
}
function date(v: unknown) {
  const raw = str(v);
  if (!raw) return "";
  const time = /^\d+$/.test(raw) ? Number(raw) * (raw.length <= 10 ? 1000 : 1) : Date.parse(raw);
  return Number.isFinite(time) && Math.abs(time) < 8.64e15 ? new Date(time).toISOString() : "";
}
function page<T>(
  data: unknown,
  limit: number,
  parse: (r: Record<string, unknown>) => T | null,
): Page<T> {
  const body = record(record(data).data ?? data);
  const rows = body.items ?? body.elements;
  if (!Array.isArray(rows)) throw Error("Unrecognized LinkedIn result");
  const items = rows.map((r) => parse(record(r))).filter((r): r is T => r !== null);
  return {
    items,
    incomplete: rows.length >= limit || !!body.cursor || !!record(body.pagination).paginationToken,
    skipped: rows.length - items.length,
  };
}

export function linkedinSource(
  client: Pick<ReturnType<typeof monid>, "run"> = monid(providerConfig()),
): Source {
  return {
    async posts(url) {
      if (!linkedinUrl(url, "watch")) throw Error("Invalid watch profile");
      const company = url.includes("/company/");
      const data = await client.run(
        "ploid",
        company ? "/linkedin/company-posts" : "/linkedin/posts",
        {
          queryParams: company ? { company: url } : { identifier: url, limit: 20 },
        },
      );
      const seen = new Set<string>();
      const slug = linkedinUrl(url, "watch").split("/").at(-1)?.toLowerCase();
      return page<Post>(data, company ? 50 : 20, (r) => {
        const link = linkedinUrl(r.linkedinUrl ?? r.url ?? r.postUrl, "post");
        // A personal feed includes other authors’ popular posts and duplicate activities.
        const author = link.match(/\/posts\/([^_/]+)_/)?.[1];
        if (
          author &&
          author.toLowerCase() !== slug &&
          (!company || author.toLowerCase() !== str(record(r.author).universalName).toLowerCase())
        )
          return null;
        const id = link.match(/(?:activity-|activity:)(\d+)/)?.[1] ?? link;
        if (!link || seen.has(id)) return null;
        seen.add(id);
        const at = record(r.postedAt);
        const engagement = record(r.engagement);
        return {
          url: link,
          text: str(r.content ?? r.text).slice(0, 5000),
          published: date(at.timestamp ?? at.date ?? r.publishedAt ?? r.postedAt),
          reactions: count(r.reactionCount ?? engagement.likes),
          comments: count(r.commentCount ?? engagement.comments),
        };
      });
    },
    async events(url, kind) {
      if (!linkedinUrl(url, "post")) throw Error("Invalid post");
      const data = await client.run("anyapi", "/linkedin.post_" + kind + "s", {
        body: { route: "fetchin", url, limit: 100 },
      });
      return page(data, 100, (r) => {
        const a = record(r.actor);
        const profile = linkedinUrl(a.linkedinUrl, "actor");
        if (a.type === "company" || str(a.linkedinUrl).includes("/company/")) return null;
        const actor = str(a.id) || profile;
        if (!actor) return null;
        const evidence = str(kind === "comment" ? r.commentary : r.reactionType).slice(0, 500);
        const occurred = date(r.createdUtc);
        const key =
          kind === "reaction"
            ? "reaction"
            : str(r.id) || str(r.url) || [occurred, evidence].join("/");
        return {
          actor,
          profile,
          name: str(a.name).slice(0, 150),
          headline: str(a.position).slice(0, 220),
          kind,
          key,
          evidence,
          occurred,
        };
      });
    },
  };
}
