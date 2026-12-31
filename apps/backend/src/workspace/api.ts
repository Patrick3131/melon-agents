import { searchTables } from "./search-tables";
import { conversationFiles, fileSources } from "./origins";
import {scriptDetails,scriptPath,scopeFor} from "./timeline";
import { receiveFile } from "./receive";
import { folderArchive, restoreFolder } from "./archive";
import { Readable } from "node:stream";
import { DatabaseError } from "@melon/agent-runtime/workspace-sqlite";
import { databaseScope, workspaceDatabases } from "./databases";
import { searchWorkspace } from "./search";
import { explorerInstallation } from "./explorer";
import { workspaceFolders, workspaceResources } from "@melon/agent-runtime/host";
import { collections, readProjection } from "./knowledge";
import { createHash } from "node:crypto";
import { workspaceGuides } from "./guides";
import { z } from "zod";
import { directoryPage, documentPath, DocumentError, documents, previewFile } from "./documents";
import { sql } from "../store";
import { installations } from "../installation";
import { operator } from "../operator";
import { readSession } from "../inspection";

const headers = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers });
export async function workspaceRequest(request: Request, agent: string) {
  try {
    const mode = operator(request);
    if (!mode) throw new DocumentError(403);
    const url = new URL(request.url);
    const params = url.searchParams;
    const write = request.method === "POST";
    if (
      write &&
      (request.headers.get("origin") !== url.origin ||
        request.headers.get("content-type") !== (params.has("restoreFolder") ? "application/zip" : params.has("upload") ? "application/octet-stream" : "application/json"))
    )
      throw new DocumentError(403);
    const entry = installations.find(
      ({ agent: installed }) => installed.definition.id === agent,
    );
    const attached = params.has("database") && entry?.sharedWorkspace?.attachedDatabases?.find(
      item=>item.id===params.get("attached"));
    const target = attached ? attached.folder : !write && params.get("view")?.replace(/^knowledge\//,"");
    const live = target && entry?.sharedWorkspace?.knowledge?.find(item=>item.id===target);
    if (mode==="local" && live && live.recover && live.access({kind:"dashboard",mode})) {
      const signal = AbortSignal.any([request.signal,AbortSignal.timeout(1500)]);
      await live.recover(async id=>(await readSession(id,signal))?.view);
    }
    if (params.has("conversationFiles")) {
      if (mode!=="local" || !entry || write) throw new DocumentError(403);
      return json(await conversationFiles(request,entry,z.uuid().parse(params.get("conversationFiles")),
        z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(params.get("offset") ?? 0)));
    }
    if (params.has("database")) {
      const key = databaseScope(agent, entry?.sharedWorkspace);
      if (!key || mode !== "local") throw new DocumentError(403);
      const db = workspaceDatabases(key, entry?.sharedWorkspace, params.get("attached"));
      const download = params.get("download");
      if (download !== null) {
        const output = await db.download(download, write ? await request.json() : undefined, request.signal);
        return new Response(Readable.toWeb(output.stream) as ReadableStream, { headers: {
          ...headers, "content-disposition": 'attachment; filename="' + output.filename + '"',
          "content-type": "application/octet-stream", "content-length": String(output.size),
          "etag": '"' + output.revision + '"',
        } });
      }
      const input = write ? await request.json() : { action: "list" };
      const result = await db.run(input, write, request.signal);
      if (!attached && !params.has("attached") && !input.snapshot && (input.action==="schema" || input.action==="history")) {
        const history = input.action==="history";
        const offset = history ? z.coerce.number().int().min(0).max(10000000).parse(params.get("offset") ?? 0) : 0;
        const changes = await sql(`SELECT action,revision,author,saved,conversation,source_turn
          FROM melon_database_changes WHERE scope=$1 AND name=$2 ORDER BY position DESC LIMIT $3 OFFSET $4`,
          [key,input.name,history ? 51 : 1,offset]);
        const source = fileSources(request);
        if (history) return json({...result,changes:await Promise.all(changes.slice(0,50).map(source)),
          next:changes.length>50 ? offset+50 : undefined});
        if ("revision" in result && changes[0]?.revision===result.revision)
          return json({...result,change:await source(changes[0])});
      }
      return json(result);
    }
    if (params.has("search")) {
      if (!entry || write) throw new DocumentError(400);
      if (params.has("tables")) return json(await searchTables(request,installations));
      return json(await searchWorkspace(request, installations, mode));
    }
    const id = params.get("view");
    const source = id?.startsWith("knowledge/") ? id.slice(10) : undefined;
    const folder = !id ? params.get("folder") : source;
    const shared = entry && mode === "local" && folder === "working_documents"
      ? explorerInstallation(entry).sharedWorkspace : entry?.sharedWorkspace;
    const knowledge = () => collections(shared?.knowledge?.filter(item =>
      folder != null ? item.id === folder : !params.has("documents") || !!item.document || (!!shared.teamFiles && item.id === "team")
    ), { kind: "dashboard", mode });
    const restricted = shared?.knowledge?.find(item => item.id === source)?.document;
    const doc = source === undefined ? shared?.document : undefined;
    if (!id && !write) {
      const resources = mode === "local" ? workspaceResources(entry?.resources) : undefined;
      if (shared) {
        const { id, label } = shared;
        const indexOnly = !!resources?.length && params.get("index") === "1";
        const sources = indexOnly
          ? await collections(shared.knowledge, { kind: "dashboard", mode }, true)
          : await knowledge();
        if (folder != null && !sources.some(source => source.id === folder)) throw new DocumentError(403);
        return json({
          viewer: "Dashboard",
          writable: true,
          sharedView: shared.teamFiles ? "knowledge/team" : id,
          defaultFile: doc?.file, maxLength: doc?.maxLength,
          label: doc?.label, hint: doc?.hint,
          resources, results: mode === "local" && Boolean(entry?.results || resources?.length),
          views: [...(shared.teamFiles ? [] : [{ id, label }]), ...sources.map(({ id, label, fixed, writable, revision, syncedAt, stale, unavailable, projection }) =>
            ({ id: "knowledge/" + id, label, fixed, writable: indexOnly ? undefined : writable, revision, syncedAt, stale, unavailable,
              paths: projection?.paths,
              archive: mode==="local" && !indexOnly && !projection &&
                !shared.knowledge?.find(item=>item.id===id)?.document ?
                  {support:shared.knowledge?.some(item=>item.archiveSupportFor===id && !item.lesson &&
                    !!item.access({kind:"dashboard",mode}))} : undefined,
              audience: shared.knowledge?.find(item => item.id === id)?.audience,
              document: shared.knowledge?.find(item => item.id === id)?.document }))],
        });
      }
      if (entry?.agent.definition.workspace === false && entry.resources)
        return json({ viewer: "Dashboard", writable: false, resources, results: !!resources?.length, views: [] });
      const runs = await sql(
        "SELECT r.id,r.created,t.subject,t.predecessor FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id WHERE r.agent=$1 ORDER BY r.created DESC",
        [agent],
      );
      return json({
        viewer: "Dashboard",
        writable: true,
        resources, results: mode === "local" && Boolean(entry?.results || resources?.length),
        views: [
          ...runs.map((r) => ({
            id: r.id,
            ...(r.predecessor ? { alias: true } : {}),
            label: r.subject
              ? String(r.subject) + " · " + String(r.id).slice(0, 8)
              : "Run · " +
                String(r.created).slice(0, 16).replace("T", " ") +
                " · " +
                String(r.id).slice(0, 8),
          })),
        ],
      });
    }
    if (!id) throw new DocumentError(400);
    if (["activity", "history", "revision"].some((key) => params.has(key)))
      throw new DocumentError(400);
    const selected = async () => (await knowledge()).find(item => item.id === source);
    const initial = source === undefined ? undefined : await selected();
    if (shared?.teamFiles && !initial) {
      // Retired locations only redirect. The destination requires its own access check.
      if (mode === "local" && !write && source && entry && params.has("preview")) {
        const path = params.get("file") ?? "";
        if (path) documentPath.parse(path);
        const moved = (source === "working_documents" && shared.movedDocument?.(path)) ||
          shared.movedFolder?.(source, path);
        if (moved && moved.folder !== source && (!moved.path || documentPath.safeParse(moved.path).success)) {
          const target = workspaceFolders(entry, mode).find(r => r.folder === moved.folder &&
            (!r.singleFile || r.singleFile === moved.path));
          if (target) return json({ moved: { view: target.id, ...(!path && moved.path && !moved.path.endsWith(".md")
            ? { directory: moved.path } : { file: moved.path || undefined }) } });
        }
      }
      throw new DocumentError(403);
    }
    if (source !== undefined && !initial) throw new DocumentError(403);
    const directory = params.get("directory");
    if (directory !== null) {
      if (!initial || !shared || write || restricted || params.has("file")) throw new DocumentError(400);
      if (directory) documentPath.parse(directory);
      const cursor = params.get("cursor") ?? undefined;
      const reveal = documentPath.optional().parse(params.get("reveal") ?? undefined);
      const { id, label, writable, projection, revision, syncedAt, stale, root } = initial;
      if (initial.unavailable || (!root && !projection)) throw new DocumentError(503);
      let page;
      if (projection) {
        const prefix = directory ? directory + "/" : "";
        const children = new Map<string, boolean>();
        for (const path of projection.paths) {
          if (!path.startsWith(prefix)) continue;
          const relative = path.slice(prefix.length);
          children.set(prefix + relative.split("/")[0], relative.includes("/"));
        }
        page = directoryPage([...children].sort(([a],[b]) => a.localeCompare(b))
          .map(([path, directory]) => ({ path, directory })), cursor, reveal);
      } else {
        const store = documents(async () => operator(request) === mode
          ? { agent, audience: shared.audience, author: "dashboard", writable, collectionRoot: root }
          : null);
        page = await store.children(directory, cursor, reveal);
      }
      const current = await selected();
      if (operator(request) !== mode || !current || current.unavailable || current.root !== root ||
        current.writable !== writable || current.projection?.scope !== projection?.scope ||
        JSON.stringify(current.projection?.paths) !== JSON.stringify(projection?.paths))
        throw new DocumentError(403);
      return json({ ...page, view: { id: "knowledge/" + id, label, writable, revision, syncedAt, stale,
        paths: projection?.paths } });
    }
    const projection = initial?.projection;
    if (projection) {
      if (write) throw new DocumentError(403);
      const path = params.get("file");
      let result;
      try {
        if (path !== null) {
          const body = await readProjection(projection, path);
          result = { path, body, saved: new Date().toISOString(),
            revision: createHash("sha256").update(body).digest("hex") };
        } else {
          const query = z.string().max(180).parse(params.get("q") ?? "").toLowerCase();
          const offset = z.number().int().nonnegative().parse(Number(params.get("offset") ?? 0));
          const paths = projection.paths.filter(name => name.toLowerCase().includes(query)).sort();
          const files = paths.slice(offset, offset + 100).map(path => ({ path }));
          result = params.get("summary") === "1" ? { files, count: paths.length, bytes: 0 } : files;
        }
      } finally {
        const current = (await selected())?.projection;
        if (operator(request) !== mode || current?.scope !== projection.scope ||
            JSON.stringify(current.paths) !== JSON.stringify(projection.paths)) throw new DocumentError(403);
      }
      return json(result);
    }
    const authorize = async (first = false) => {
      if (operator(request) !== mode) return null;
      if (source !== undefined) {
        const match = first ? initial : await selected();
        if (!match?.root || !shared) return null;
        return { agent, audience: shared.audience, author: "dashboard",
          writable: match.writable, collectionRoot: match.root, fixed: match.fixed };
      }
      let audience = shared?.id === id ? shared.audience : undefined;
      if (!shared && z.uuid().safeParse(id).success) {
        const [run] = await sql(
          "SELECT COALESCE(t.conversation,r.id) AS id FROM melon_runs r LEFT JOIN melon_turns t ON t.run_id=r.id WHERE r.agent=$1 AND r.id=$2",
          [agent, id],
        );
        if (run) audience = "run/" + run.id;
      }
      return audience
        ? { agent, audience, author: "dashboard", writable: true }
        : null;
    };
    const store = documents(authorize);
    const grant = await authorize(true);
    if (!grant) throw new DocumentError(403);
    const managed=mode==="local" && !!initial?.writable && !restricted;
    async function identity(file:{path:string;revision?:string}) {
      if (managed && initial?.root && file.revision && scriptPath(file.path))
        return {...file,...await fileSources(request)(await scriptDetails(initial.root,file.path,file.revision) ?? {})};
      if (!managed || !file.revision || !/\.(md|txt|csv|json)$/i.test(file.path)) return file;
      const link=await store.manage({kind:"identify",path:file.path,parent:file.revision});
      if (!initial?.root || !("asset" in link) || !link.asset) return file;
      // Location changes belong in History. Credit the last writer of the displayed content.
      const [last] = await sql(`SELECT author,conversation,source_turn FROM melon_file_edits
        WHERE scope=$1 AND asset=$2 AND pending=0 AND digest=$3 AND kind NOT IN ('move','trash','restore')
        ORDER BY position DESC LIMIT 1`,
        [scopeFor(initial.root),link.asset,file.revision]);
      return {...file,...link,...await fileSources(request)(last ?? {})};
    }
    function checkDestination(path?: string | null) {
      if (shared?.teamFiles && source === "team" && typeof path === "string" && ["knowledge", "Agents", "TEAM.md", shared.teamFiles.connected?.folder].includes(path.split("/")[0]))
        throw new DocumentError(403);
    }
    if (params.has("upload")) {
      checkDestination(params.get("upload"));
      if (!managed || !write || !initial?.root || !source || !request.body || initial.lesson ||
          [...params.keys()].some(k=>k!=="view" && k!=="upload")) throw new DocumentError(403);
      const key=databaseScope(agent,shared);
      const path=documentPath.parse(params.get("upload"));
      if (initial.fixed?.includes(path)) throw new DocumentError(409);
      const stream=Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0]);
      try {
        return json(await receiveFile(stream,{root:initial.root,path,signal:request.signal,author:grant.author,
          database:key ? {folder:source,store:workspaceDatabases(key)} : undefined,
          check:async()=>{
            const current=await authorize();
            if (!current?.writable || current.collectionRoot!==grant.collectionRoot ||
                key!==databaseScope(agent,entry?.sharedWorkspace)) throw new DocumentError(403);
          }}));
      } finally {stream.destroy();}
    }
    if (params.has("manage")) {
      if (mode!=="local" || !initial?.writable || restricted || !write) throw new DocumentError(403);
      const action = await request.json();
      checkDestination(action?.target);
      const result=await store.manage(action);
      const current=await authorize();
      if (!current?.writable || current.collectionRoot!==grant.collectionRoot) throw new DocumentError(403);
      return json(result);
    }
    if (params.has("edits")) {
      if (mode!=="local" || !initial?.writable || restricted || write) throw new DocumentError(403);
      const edits = await store.edits(params.get("edits")!,Number(params.get("offset")),params.get("event") ?? undefined);
      if (!Array.isArray(edits)) return json(edits);
      const history = await Promise.all(edits.map(fileSources(request)));
      const current = await authorize();
      if (!current?.writable || current.collectionRoot!==grant.collectionRoot) throw new DocumentError(403);
      return json(history);
    }
    if (params.has("restoreFolder")) {
      checkDestination(params.get("restoreFolder"));
      const key=databaseScope(agent,shared);
      if (!write || mode!=="local" || !key || !source || !initial?.root || !initial.writable || restricted || initial.lesson)
        throw new DocumentError(403);
      return json(await restoreFolder(request,initial.root,source,params.get("restoreFolder")!,workspaceDatabases(key),
        async()=>{
          const current=await authorize();
          if (!current?.writable || current.collectionRoot!==grant.collectionRoot) throw new DocumentError(403);
        }));
    }
    if (params.has("bundle")) {
      if (write || mode !== "local" || !shared || !source || !initial?.root || restricted || initial.lesson)
        throw new DocumentError(403);
      const key = databaseScope(agent,shared);
      const caller = {kind:"dashboard",mode} as const;
      const extras = params.get("support")==="1" ? shared.knowledge?.filter(item =>
        item.archiveSupportFor===source && !item.lesson && item.access(caller)) ?? [] : [];
      const included = await collections(extras,caller);
      const support = included.map(item => {
        if (!item.root || item.unavailable) throw new DocumentError(503);
        const info = extras.find(e=>e.id===item.id)!;
        return {folder:item.id,single:info.document?.file,store:documents(async () =>
          operator(request)===mode && info.access(caller) ?
            {agent,audience:shared.audience,author:"dashboard",writable:false,collectionRoot:item.root} : null)};
      });
      const original=shared.knowledge?.find(item=>item.id===source);
      if (!original) throw new DocumentError(403);
      const bundleStore=documents(async()=>operator(request)===mode && original.access(caller) ? {...grant,writable:false}:null);
      return await folderArchive({store:bundleStore,folder:source,directory:params.get("bundle")!,support,
        databases:key ? workspaceDatabases(key) : undefined,signal:request.signal,
        unavailable:shared.attachedDatabases?.filter(d=>d.folder===source).map(d=>d.label) ?? [],
        check:async()=>{
          const current=await authorize();
          const checked=await collections(extras,caller);
          if (!current || current.collectionRoot!==grant.collectionRoot || checked.length!==included.length ||
            checked.some((item,i)=>item.root!==included[i].root || item.id!==included[i].id))
            throw new DocumentError(403);
        }});
    }
    if (doc) {
      await store.initialize({[doc.file]: ""});
    }
    let result;
    if (
      source === undefined && !doc && !write &&
      !params.has("file") &&
      !params.get("q") &&
      !Number(params.get("offset"))
    ) {
      await store.initialize(workspaceGuides(agent));
    }
    if (write) {
      const body = await request.text();
      if (body.length > 6 * 1024 * 1024) throw new DocumentError(413);
      const input = JSON.parse(body);
      checkDestination(input?.path);
      if (restricted && input?.path !== restricted.file) throw new DocumentError(403);
      if (restricted && input?.body?.length > restricted.maxLength) throw new DocumentError(413);
      if (doc && input?.path === doc.file && input?.body?.length > doc.maxLength) throw new DocumentError(413);
      result = await identity(await store.save(input));
    } else if (params.has("file")) {
      if (restricted && params.get("file") !== restricted.file) throw new DocumentError(403);
      const path = params.get("file")!;
      const asset=params.get("asset");
      if (asset!==null) {
        if (!managed || !params.has("preview") || params.has("download")) throw new DocumentError(403);
        const resolved=await store.manage({kind:"resolve",asset});
        if (!("path" in resolved)) throw new DocumentError(404);
        if (resolved.path!==path) return json({relocated:resolved.path,asset});
      }
      if (params.has("download")) {
        const { handle, stat } = await store.openFile(path);
        try {
          const current = await authorize();
          if (!current || current.collectionRoot !== grant.collectionRoot || current.writable !== grant.writable)
            throw new DocumentError(403);
          const filename = encodeURIComponent(path.split("/").at(-1)!).replaceAll("(", "%28").replaceAll(")", "%29");
          return new Response(Readable.toWeb(handle.createReadStream({signal:request.signal})) as ReadableStream,
            { headers: { ...headers, "content-disposition":"attachment; filename*=UTF-8''" + filename,
              "content-type":"application/octet-stream", "content-length": String(stat.size) } });
        } catch (error) {
          await handle.close();
          throw error;
        }
      }
      try {
        result = params.has("preview") ? await identity(await previewFile(store,path)) : await store.read(path);
        if (asset!==null && (!("asset" in result) || result.asset!==asset)) throw new DocumentError(404);
      } catch (error) {
        if (asset!==null) throw error;
        if (source && params.has("preview") && error instanceof DocumentError && error.status === 404) {
          const moved = shared?.movedFolder?.(source, path);
          if (moved?.folder === source && moved.path && moved.path !== path)
            return json({ relocated: documentPath.parse(moved.path) });
        }
        if (managed && params.has("preview") && error instanceof DocumentError && error.status===404 &&
            /\.(md|txt|csv|json)$/i.test(path)) {
          try {
            const moved=await store.manage({kind:"alias",path});
            if ("path" in moved) return json({relocated:moved.path});
          } catch (missing) {
            if (!(missing instanceof DocumentError && missing.status===404)) throw missing;
          }
        }
        // Old bookmarks may outlive an offline migration. The destination goes
        // through a normal, independently authorized read under its own cache key.
        if (!(error instanceof DocumentError && error.status === 404) || mode !== "local" ||
            !params.has("preview") || source !== "working_documents" || !entry) throw error;
        const moved = shared?.movedDocument?.(path);
        if (!moved || moved.folder === source || !documentPath.safeParse(moved.path).success) throw error;
        const targets = workspaceFolders(entry, mode).filter(resource => resource.folder === moved.folder &&
          (!resource.singleFile || resource.singleFile === moved.path));
        if (targets.length !== 1) throw error;
        result = { moved: { view: targets[0]!.id, file: moved.path } };
      }
    } else {
      let usage: { count: number; bytes: number } | undefined;
      if (restricted && grant.writable) await store.initialize({[restricted.file]: ""});
      const files = await store.list({
        only: restricted?.file,
        query: params.get("q") ?? undefined,
        offset: Number(params.get("offset") ?? 0),
      }, (count, bytes) => { usage = { count, bytes }; });
      result = params.get("summary") === "1" ? { files, ...usage } : files;
    }
    const current = await authorize();
    if (!current || current.collectionRoot !== grant.collectionRoot || current.writable !== grant.writable)
      throw new DocumentError(403);
    return json(result);
  } catch (error) {
    if (error instanceof DocumentError || error instanceof DatabaseError)
      return json({ error: error.message }, error.status);
    if (error instanceof SyntaxError || error instanceof z.ZodError)
      return json({ error: "Invalid workspace configuration or request" }, 400);
    return json({ error: "Workspace unavailable" }, 503);
  }
}
