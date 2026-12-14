import { z } from "zod";
import { join } from "node:path";
import {
  closeSync,
  constants,
  openSync,
  fstatSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  lstatSync,
} from "node:fs";
import { input } from "../../contracts";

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
export type RosterScope = {
  root: string;
  lists: string[];
};
export type Policy = { excluded: string[]; holds: string[] };
const policy = z.strictObject({
  excluded: z.array(input.shape.brand),
  holds: z.array(input.shape.brand),
});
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
  return { profile: parsed };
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

// Public descriptors used by both the conditional Eve tools and the workbench.
export const readerTools = {
  roster: {
    description:
      "Use only for an explicitly requested read-only import. Include the brand domain to check eligibility before delegating. The shared team roster is documents/roster.md.",
    inputSchema: z.strictObject({ list: slug.optional(), brand: input.shape.brand.optional() }),
  },
};

export function importedProfiles(scope: RosterScope, list?: string, brand?: string) {
  const profiles = roster(scope, list).flatMap(({ profile }) => {
    const status = brand ? permission(scope, profile.id, brand) : "unknown";
    return status === "blocked" ? [] : [{ ...profile, status }];
  });
  return { lists: scope.lists, profiles };
}
