import { workspaceFolders, type Installation } from "@melon/agent-runtime/host";
import { z } from "zod";
import { operator } from "../operator";
import { documents, DocumentError } from "./documents";
import { explorerInstallation } from "./explorer";
import { collections } from "./knowledge";

type Mode = NonNullable<ReturnType<typeof operator>>;
type Hit = { agent: string; view: string; label: string; path: string };

function readers(entries: readonly Installation[], mode: Mode, team: string) {
  const seen = new Set<string>();
  return [...entries].sort((a,b) => a.agent.definition.id.localeCompare(b.agent.definition.id))
    .flatMap(original => {
      const { id: agent, groups } = original.agent.definition;
      if (team && !groups?.includes(team)) return [];
      const entry = mode === "local" ? explorerInstallation(original) : original;
      const shared = entry.sharedWorkspace;
      if (!shared) return [];
      return workspaceFolders(entry, mode).flatMap(resource => {
        const { collection, folder } = resource;
        if (shared.teamFiles && (folder === "instructions" || resource.explorer?.parent === "instructions")) return [];
        const key = JSON.stringify([collection?.shared ? null : agent, collection?.id, folder]);
        if (seen.has(key)) return [];
        seen.add(key);
        const source = shared.knowledge!.find(item => item.id === folder)!;
        return [{ agent, shared, resource, source }];
      });
    });
}

// One browser request per result page. Never return roots, file bodies or
// projection contents. Recheck the grant and backing source before delivery.
export async function searchWorkspace(request: Request, entries: readonly Installation[], mode: Mode) {
  const params = new URL(request.url).searchParams;
  const query = z.string().trim().min(2).max(180).parse(params.get("search"));
  const team = params.get("team") ?? "";
  const after = z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(params.get("offset") ?? 0);
  const sources = readers(entries, mode, team);
  const signal = request.signal;
  const unavailable: string[] = [];
  const files: Hit[] = [];
  let skipped = 0;
  for (const { agent, shared, resource, source } of sources) {
    signal.throwIfAborted();
    if (files.length === 100) return { files, unavailable, next: after + files.length };
    const open = async () => (await collections([source], { kind: "dashboard", mode }))[0];
    try {
      const initial = await open();
      if (!initial || initial.unavailable) throw new DocumentError(503);
      const offset = Math.max(0, after - skipped);
      let paths: { path: string }[], count = 0;
      if (initial.projection) {
        const names = initial.projection.paths.filter(path => path.toLowerCase().includes(query.toLowerCase())).sort();
        count = names.length;
        paths = names.slice(offset, offset + 100).map(path => ({ path }));
      } else {
        if (!initial.root) throw new DocumentError(503);
        const store = documents(async () => ({
          agent, audience: shared.audience, collectionRoot: initial.root, author: "dashboard", writable: false,
        }));
        paths = await store.list({ query, offset, only: resource.singleFile }, n => { count = n; }, signal);
      }
      const current = await open();
      if (!current || current.unavailable || current.root !== initial.root ||
          current.projection?.scope !== initial.projection?.scope ||
          JSON.stringify(current.projection?.paths) !== JSON.stringify(initial.projection?.paths))
        throw new DocumentError(403);
      if (operator(request) !== mode) throw new DocumentError(403);
      const take = 100 - files.length;
      files.push(...paths.slice(0, take).map(({ path }) => ({ path, agent, view: resource.id, label: resource.name })));
      skipped += count;
      if (offset + take < count) return { files, unavailable, next: after + files.length };
    } catch {
      signal.throwIfAborted();
      if (operator(request) !== mode) throw new DocumentError(403);
      unavailable.push(resource.name);
    }
  }
  return { files, unavailable };
}
