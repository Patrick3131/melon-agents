import { sql } from "../store";
import { observeWrites } from "./observed";
import { receiveFile } from "./receive";
import { workspaceDatabases } from "./databases";
import { mountedName } from "@melon/agent-contract/eve";
import type { defineDynamic, ToolContext } from "eve/tools";
import { databaseTool, documentTool, guardedBash, sandboxTools as workspaceTools } from "@melon/agent-runtime/sandbox-tools";
import { withDocuments } from "@melon/agent-runtime/document-mount";
import { mounted, readProjection } from "./knowledge";
import { lessonBinding, saveLessons } from "./lessons";
import { directoryFor, documentPath, DocumentError, documents, type DocumentGrant } from "./documents";
import type { WorkspaceResolver } from "./session";

export { workspaceTools };
const { read_file, glob, grep } = workspaceTools;
type Session = Parameters<WorkspaceResolver>[0];
function permission(grant: DocumentGrant | null, session: Session) {
  if (!grant) return null;
  const { agent, audience, author, writable } = grant;
  const caller = session.auth?.current;
  const lesson = grant.knowledge?.find(item => item.lesson)?.root;
  const sources = (grant.knowledge ?? []).map(({ id, root, writable, revision, lesson, edit, projection }) =>
    [id, writable, revision ? "snapshot" : root, lesson, edit, projection?.scope, projection?.paths]);
  return {
    database: grant.database,
    edit: grant.knowledge?.some(item => item.edit) ?? false,
    lessons: lesson ? { root: lesson, binding: lessonBinding(grant, session) } : null,
    binding: JSON.stringify([agent, audience, author, grant.team, grant.database, writable,
      ...(caller ? [[session.id, session.parent?.sessionId, caller.authenticator, caller.issuer,
        caller.principalType, caller.principalId, caller.attributes.melonMount]] : []),
      ...(grant.binding ? [grant.binding] : []), ...sources]),
    writable: writable || !!grant.knowledge?.some(item => item.writable),
  };
}

// A resolver can outlive a permission change. Check the same grant on both
// sides of a native operation before releasing its result, including Code Mode.
export async function checked<T>(
  resolve: WorkspaceResolver,
  session: Session,
  binding: string,
  signal: AbortSignal,
  operation: (grant: DocumentGrant) => Promise<T>,
) {
  async function check() {
    signal.throwIfAborted();
    const grant = await resolve(session);
    signal.throwIfAborted();
    if (!grant || permission(grant, session)?.binding !== binding)
      throw Error("Workspace access changed");
    return grant;
  }
  const current = await check();
  try {
    return await operation(current);
  } finally {
    await check();
  }
}

// Exact read_file requests only. No shell, glob, search or sandbox persistence.
type FileRead = Parameters<typeof read_file.execute>[0];
async function fixedFile(grant: DocumentGrant, input: FileRead) {
  const path = input.filePath.startsWith("knowledge/") ? "/workspace/" + input.filePath : input.filePath;
  const source = grant.knowledge?.find(item => path.startsWith("/workspace/knowledge/" + item.id + "/"));
  if (!source?.projection && !source?.edit) return;
  const file = path.slice(("/workspace/knowledge/" + source.id + "/").length);
  let text: string;
  if (source.projection) {
    text = await readProjection(source.projection, file);
  } else {
    if (!source.root || file !== source.edit?.file) throw new DocumentError(403);
    const root = source.root;
    const { body, revision } = await documents(async () => ({ ...grant, collectionRoot: root })).read(file);
    text = "Revision " + revision + "\n" + body;
  }
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const start = (input.offset ?? 1) - 1;
  if (start < 0 || (start > 0 && start >= lines.length)) throw new DocumentError(400);
  const page: string[] = [];
  let bytes = 0;
  for (const line of lines.slice(start, start + (input.limit ?? 2000))) {
    const entry = String(start + page.length + 1) + ": " + line;
    bytes += Buffer.byteLength(entry) + 1;
    if (bytes > 50 * 1024) {
      if (!page.length) throw new DocumentError(413);
      break;
    }
    page.push(entry);
  }
  const truncated = start + page.length < lines.length;
  return { path, content: page.join("\n"), totalLines: lines.length, truncated,
    ...(truncated && { nextOffset: start + page.length + 1 }) };
}

// Shell writes and exports use the same public conversation and actor.
function workspaceEditor(grant: DocumentGrant, context: ToolContext) {
  const actor = grant.actor && grant.actor !== "coordinator" ? grant.actor : grant.agent;
  const author = actor.replace(/[-_]/g," ").replace(/\b\w/g,c=>c.toUpperCase());
  const {parent,id,turn} = context.session;
  let conversation: Promise<string> | undefined;
  async function source(folder?:string) {
    if (!folder || !id) return;
    conversation ??= sql("SELECT id FROM melon_channel_sessions WHERE agent=$1 AND session_id=$2",
      [grant.agent,parent?.rootSessionId ?? id]).then(([row])=>String(row?.id ?? "")).catch(()=>"");
    // Deeper calls know their root session but only the immediate parent's turn.
    const sourceTurn = parent ? parent.rootSessionId===parent.sessionId ? parent.turn?.id : "" : turn?.id;
    return {conversation:await conversation,turn:sourceTurn ?? "",folder};
  }
  return {author,source};
}

export function fileResolver(
  resolve: WorkspaceResolver,
  notes?: WorkspaceResolver,
): Parameters<typeof defineDynamic>[0] {
  return async (ctx) => {
    const caller = ctx.session.auth.current;
    const grant = await ctx.memo(
      [
        "access",
        ctx.turn?.id ?? null,
        caller?.authenticator ?? null,
        caller?.issuer ?? null,
        caller?.principalType ?? null,
        caller?.principalId ?? null,
      ],
      async () => permission(await resolve(ctx.session), ctx.session),
    );
    if (!grant) return null;
    const tools = grant.writable ? workspaceTools : { read_file, glob, grep };
    // Eve 1.30 uses local tool names for specialists. Keep authorized workspace
    // tools distinct from disabled built-ins and any private sandbox tools.
    const mount = ctx.session.parent && caller?.attributes.melonMount;
    const toolName = (name: string) => mountedName(typeof mount === "string" ? mount : undefined, name);
    const run = <T>(context: ToolContext, operation: () => Promise<T>, read?: FileRead, changes = false) =>
      checked(resolve, context.session, grant.binding, context.abortSignal, async current => {
        const file = read && await fixedFile(current, read);
        if (file) return file as T;
        const root = directoryFor(current);
        const editor = changes ? workspaceEditor(current,context) : undefined;
        const writes = editor && observeWrites(editor.author, directory => editor.source(
          directory===root ? "working_documents" : current.knowledge?.find(item=>item.root===directory)?.id));
        return withDocuments(root, async () => {
          try { return await operation(); }
          finally {
            await writes?.flush();
          }
        }, mounted(current.knowledge), current.writable,writes?.observe);
      });
    const mutate = <T>(context: ToolContext, operation: () => Promise<T>) => run(context, operation, undefined, true);
    const files = Object.fromEntries(
      Object.entries(tools).map(([name, tool]) => [
        toolName(name),
        tool === workspaceTools.bash
          ? guardedBash(mutate)
          : {
              ...tool,
              execute: (input: never, context: ToolContext) =>
                tool === workspaceTools.write_file || tool === workspaceTools.edit_file
                  ? mutate(context, async () => tool.execute(input, context))
                  : run(context, async () => tool.execute(input, context), tool === read_file ? input : undefined),
            },
      ]),
    );
    const save = grant.edit && documentTool(async ({ path, revision, body }, ctx) =>
      checked(resolve, ctx.session, grant.binding, ctx.abortSignal, async current => {
        const source = current.knowledge?.find(item =>
          item.edit && path === "/workspace/knowledge/" + item.id + "/" + item.edit.file);
        if (!source?.edit || !source.root) throw new DocumentError(403);
        if (body.length > source.edit.maxLength) throw new DocumentError(413);
        const store = documents(async () => {
          const next = await resolve(ctx.session);
          if (!next || permission(next, ctx.session)?.binding !== grant.binding) return null;
          return { ...next, collectionRoot: source.root, writable: true };
        });
        const saved = await store.save({ path: source.edit.file, parent: revision, body });
        return { revision: saved.revision };
      }));
    return {
      ...files,
      ...(grant.database && { [toolName("workspace_database")]: databaseTool((request, context) =>
          checked(resolve, context.session, grant.binding, context.abortSignal, async current => {
            if (!current.database) throw new DocumentError(403);
            const editor=workspaceEditor(current,context);
            const db=workspaceDatabases(current.database,undefined,undefined,editor);
            if (request.action!=="export") return db.run(request,current.writable,context.abortSignal);
            const {path,name,revision,format,sql,params}=request;
            const location=/^\/workspace\/(documents|knowledge\/([a-z0-9_-]+))\/(.+)$/.exec(path);
            if (!location || !path.endsWith("."+format)) throw new DocumentError(400);
            const target=documentPath.parse(location[3]);
            const folder=location[2];
            const source=folder ? current.knowledge?.find(item=>item.id===folder) : undefined;
            const root=folder ? source?.root : directoryFor(current);
            if (!root || !(folder ? source?.writable : current.writable)) throw new DocumentError(403);
            const signal=context.abortSignal;
            const output=await db.download(name,{sql,params,format,revision},signal);
            try {
              const result=await receiveFile(output.stream,{root,path:target,author:editor.author,signal,
                origin:await editor.source(folder ?? "working_documents"),
                check:async()=>{
                  if (permission(await resolve(context.session),context.session)?.binding!==grant.binding)
                    throw Error("Workspace access changed");
                }});
              return {...result,path,database:name,databaseRevision:revision};
            } finally {output.stream.destroy();}
          })) }),
      ...(save && { [toolName("save_document")]: save }),
      ...(grant.lessons && notes && {
        [toolName("save_lessons")]: saveLessons(notes, grant.lessons.root, grant.lessons.binding),
      }),
    };
  };
}
