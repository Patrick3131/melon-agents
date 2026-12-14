import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  closeSync,
  constants,
  openSync,
  fstatSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  renameSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { input, type Request } from "../../contracts";

export const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const tags = z.array(z.string().trim().min(1).max(80)).max(30);
export const creator = z.strictObject({
  id: slug,
  name: input.shape.creator.unwrap(),
  profile: input.shape.profile,
  rosters: z.array(slug).min(1).max(20),
  aliases: tags.default([]),
  markets: z.array(input.shape.market).max(40).default([]),
  formats: tags.default([]),
  categories: tags.default([]),
  notes: z.string().max(12000).default(""),
  proof: z
    .array(z.url({ protocol: /^https$/ }))
    .max(10)
    .default([]),
  archived: z.boolean().default(false),
});
export type Creator = z.infer<typeof creator>;
export const edit = z.strictObject({
  previous: z.string().regex(/^(?:new|[a-f0-9]{64})$/),
  profile: creator,
});
export type RosterScope = {
  root: string;
  lists: string[];
  editor: boolean;
  actor: string;
};
export type Policy = { excluded: string[]; holds: string[] };
const policy = z.strictObject({
  excluded: z.array(input.shape.brand),
  holds: z.array(input.shape.brand),
});
const revision = (raw: string) =>
  createHash("sha256").update(raw).digest("hex");
function read(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 65536)
      throw new Error("Invalid profile size");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
function fileAt(root: string, dir: string, id: string, suffix: string) {
  const base = join(root, dir);
  mkdirSync(base, { recursive: true, mode: 0o700 });
  if (lstatSync(base).isSymbolicLink())
    throw new Error("Invalid roster directory");
  return join(base, slug.parse(id) + suffix);
}
function missing(e: unknown) {
  return e instanceof Error && "code" in e && e.code === "ENOENT";
}

export function loadProfile(scope: RosterScope, id: string) {
  const text = read(fileAt(scope.root, "creators", id, ".md"));
  const parts = text.match(/^---\n([\s\S]+?)\n---\n([\s\S]*)$/);
  if (!parts) throw new Error("Invalid profile");
  const parsed = creator.parse({
    ...JSON.parse(parts[1]),
    notes: parts[2].trimEnd(),
  });
  if (
    parsed.id !== id ||
    !parsed.rosters.some((key) => scope.lists.includes(key))
  )
    throw new Error("Profile unavailable");
  return { profile: parsed, revision: revision(text) };
}
export function roster(scope: RosterScope, list?: string) {
  if (list && !scope.lists.includes(list))
    throw new Error("Roster unavailable");
  const dir = join(scope.root, "creators");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (lstatSync(dir).isSymbolicLink())
    throw new Error("Invalid roster directory");
  const result = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()) {
    try {
      const data = loadProfile(scope, file.slice(0, -3));
      const p = data.profile;
      if (p.archived || (list && !p.rosters.includes(list))) continue;
      result.push({
        ...data,
        profile: {
          ...p,
          rosters: p.rosters.filter((k) => scope.lists.includes(k)),
        },
      });
    } catch {
      /* Unavailable and inaccessible files are never projected. */
    }
  }
  return result;
}
export function permission(scope: RosterScope, id: string, domain: string) {
  let rules: Policy;
  try {
    rules = policy.parse(
      JSON.parse(read(fileAt(scope.root, "policies", id, ".json"))),
    );
  } catch (e) {
    return missing(e) ? "unknown" : "hold";
  }
  const matches = (key: string) => domain === key || domain.endsWith("." + key);
  return rules.excluded.some(matches)
    ? "blocked"
    : rules.holds.some(matches)
      ? "hold"
      : "clear";
}

// Synchronous read, compare and atomic rename for one local writer. No model-supplied paths.
export function updateProfile(
  scope: RosterScope,
  change: z.infer<typeof edit>,
) {
  if (!scope.editor) throw new Error("Editor required");
  const { previous, profile } = edit.parse(change);
  const path = fileAt(scope.root, "creators", profile.id, ".md");
  let old;
  try {
    old = loadProfile(scope, profile.id);
  } catch (e) {
    if (!missing(e)) throw e;
  }
  if ((old?.revision ?? "new") !== previous)
    throw new Error("Profile changed. Review the current version first.");
  if (
    [...profile.rosters, ...(old?.profile.rosters ?? [])].some(
      (id) => !scope.lists.includes(id),
    )
  )
    throw new Error("Roster unavailable");
  const { notes, ...meta } = profile;
  const text =
    "---\n" +
    JSON.stringify(meta, null, 2) +
    "\n---\n" +
    notes.trimEnd() +
    "\n";
  if (Buffer.byteLength(text) > 65536) throw new Error("Profile too large");
  const temp = path + "." + randomUUID();
  if (old)
    writeFileSync(
      fileAt(scope.root, "history", old.revision, ".backup"),
      read(path),
      { mode: 0o600 },
    );
  writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
  return { id: profile.id, revision: revision(text), editor: scope.actor };
}

// A manager can mount reviewed exports separately from the shareable profile.
// Read again on every call so removing the file revokes future reads.
const note = z.string().trim().min(1).max(2000);
const dated = z.strictObject({ asOf: z.iso.date(), source: note, notes: note });
const records = z.strictObject({
  insights: dated.extend({ consentUntil: z.iso.date() }).optional(),
  rates: dated.extend({ approvedUntil: z.iso.date() }).optional(),
  relationships: z
    .array(dated.extend({ domain: input.shape.brand, owner: note }))
    .max(100)
    .default([]),
});
export function privateContext(
  scope: RosterScope,
  id: string,
  domain?: string,
  now = new Date(),
) {
  if (!scope.editor) throw Error("Private editor conversation required");
  const { profile } = loadProfile(scope, id);
  if (
    profile.archived ||
    !profile.rosters.every((r) => scope.lists.includes(r))
  )
    throw Error("Profile unavailable");
  let data;
  try {
    data = records.parse(
      JSON.parse(read(fileAt(scope.root, "private", id, ".json"))),
    );
  } catch (e) {
    if (missing(e)) return { available: false };
    throw Error("Invalid private record");
  }
  const today = now.toISOString().slice(0, 10);
  const insights = data.insights;
  const rates = data.rates;
  const history = data.relationships
    .filter((r) => r.domain === domain && r.asOf <= today)
    .sort((a, b) => b.asOf.localeCompare(a.asOf))
    .slice(0, 5);
  const status = domain ? permission(scope, id, domain) : "unknown";
  return {
    available: true,
    status,
    insights:
      insights && insights.asOf <= today && insights.consentUntil >= today
        ? {
            ...insights,
            stale: now.getTime() - Date.parse(insights.asOf) > 90 * 86400000,
          }
        : null,
    rates:
      status === "clear" &&
      rates &&
      rates.asOf <= today &&
      rates.approvedUntil >= today
        ? rates
        : null,
    history,
    checkWithOwner: history.length > 0,
  };
}

// Public descriptors used by both the conditional Eve tools and the workbench.
export const readerTools = {
  roster: {
    description:
      "List approved creator profiles in an authorized Slack conversation. Supply a roster slug to filter. Private policy and rates stay restricted.",
    inputSchema: z.strictObject({ list: slug.optional() }),
  },
};
export const editorTools = {
  save_creator: {
    description:
      "Save a reviewed creator profile in an editor DM only. Show the exact proposed changes first. Use previous=new only for creation. Archive with archived=true. Exclude private deal terms.",
    inputSchema: edit,
  },
  private_context: {
    description:
      "In a private editor DM, check reviewed CRM and email history, consented analytics and approved terms for an existing creator. Supply a domain to check past contact and pricing. Never pass these records to public tools.",
    inputSchema: z.strictObject({
      creator: slug,
      domain: input.shape.brand.optional(),
    }),
  },
};

export function selectCreators(
  scope: RosterScope,
  request: Request & { focus?: string },
) {
  const list =
    request.direction === "Roster" ? request.creator?.toLowerCase() : undefined;
  const entries = roster(scope, list);
  const target = request.creator?.toLowerCase();
  const matching = list
    ? entries
    : entries.filter(
        ({ profile: p }) =>
          (!!request.profile && p.profile === request.profile) ||
          [p.id, p.name, ...p.aliases].some((n) => n.toLowerCase() === target),
      );
  if (!list && matching.length > 1)
    throw new Error("Confirm a unique creator profile.");
  const scored = matching
    .map(({ profile: p }) => {
      const status = request.brand
        ? permission(scope, p.id, request.brand)
        : "unknown";
      const score =
        (p.markets.includes(request.market) ? 2 : 0) +
        Number(p.proof.length > 0) +
        p.categories.filter((c) =>
          request.focus?.toLowerCase().includes(c.toLowerCase()),
        ).length;
      return { p, status, score };
    })
    .sort((a, b) => b.score - a.score);
  const candidates = scored.filter((c) => c.status !== "blocked").slice(0, 3);
  return {
    targets: candidates.map(({ p, status }) => ({
      creator: p.name,
      profile: p.profile,
      status,
      context: {
        markets: p.markets,
        formats: p.formats,
        categories: p.categories,
        notes: p.notes,
        proof: p.proof,
      },
    })),
    blocked: scored.filter((c) => c.status === "blocked").length,
    remaining:
      scored.filter((c) => c.status !== "blocked").length - candidates.length,
  };
}
