import { createHash } from "node:crypto";
import { z } from "zod";
import { sql } from "../store";
import { storage } from "../config";

// The caller supplies an authorization function bound to the authenticated
// product and audience. No document operation accepts an agent or workspace ID.
export type DocumentGrant = {
  agent: string;
  audience: string;
  author: string;
  writable: boolean;
  sessionId?: string;
  runId?: string;
};
type Authorize = () => Promise<DocumentGrant | null>;

export class DocumentError extends Error {
  constructor(public readonly status: 400 | 403 | 404 | 409 | 413) {
    super(
      {
        400: "Invalid document request",
        403: "Workspace access denied",
        404: "Document unavailable",
        409: "Another revision was saved. Review both versions before saving again.",
        413: "Document too large",
      }[status],
    );
  }
}
export const documentPath = z
  .string()
  .max(512)
  .refine(
    (value) =>
      value === value.normalize("NFC") &&
      value
        .split("/")
        .every(
          (part) =>
            /^[\p{L}\p{N}_][\p{L}\p{N}\p{M} _.,&()@+-]{0,127}$/u.test(part) &&
            !/[. ]$/.test(part),
        ),
  );
const revisionId = z.string().regex(/^[a-f0-9]{64}$/);
export const documentInput = z.strictObject({
  path: documentPath,
  parent: revisionId.nullable(),
  body: z
    .string()
    .refine((value) => !value.includes("\0") && value.isWellFormed()),
});
const metadata = z.object({
  path: documentPath,
  revision: revisionId,
  parent: z.string().transform((value) => value || null),
  version: z.number(),
  saved: z.string(),
  author: z.string(),
  run_id: z.string().nullable(),
});
const file = metadata.extend({ body: z.string() });
const fields = "d.path,d.revision,d.parent,d.version,d.author,d.saved,d.run_id";
const select = " FROM melon_documents d WHERE d.agent=$1 AND d.audience=$2";
const latest = ` AND NOT EXISTS (SELECT 1 FROM melon_documents newer WHERE
  newer.agent=d.agent AND newer.audience=d.audience AND newer.path=d.path AND newer.parent=d.revision)`;
function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new DocumentError(400);
  return result.data;
}

export function documents(authorize: Authorize) {
  let binding: string | undefined;
  async function access(write = false) {
    const grant = await authorize();
    if (
      !grant?.agent ||
      !grant.audience ||
      !grant.author ||
      (write && !grant.writable)
    )
      throw new DocumentError(403);
    const key = JSON.stringify([grant.agent, grant.audience, grant.author]);
    binding ??= key;
    if (binding !== key) throw new DocumentError(403);
    return grant;
  }
  async function read(path: string, revision?: string) {
    const { agent, audience } = await access();
    const params = [agent, audience, parse(documentPath, path)];
    if (revision !== undefined) params.push(parse(revisionId, revision));
    const [row] = await sql(
      "SELECT " +
        fields +
        ",d.body" +
        select +
        " AND d.path=$3" +
        (revision === undefined ? latest : " AND d.revision=$4"),
      params,
    );
    if (!row) throw new DocumentError(404);
    return file.parse(row);
  }
  return {
    async initialize(defaults: Record<string, string>) {
      const entries = Object.entries(defaults);
      if (!entries.length) return;
      const { agent, audience } = await access(true);
      const length = storage.postgres
        ? "octet_length(d.body)"
        : "length(CAST(d.body AS BLOB))";
      const existing = await sql(
        "SELECT d.path," + length + " AS bytes" + select + latest,
        [agent, audience],
      );
      const paths = new Set(
        existing.map((row) => String(row.path).toLowerCase()),
      );
      let bytes = existing.reduce((sum, row) => sum + Number(row.bytes), 0);
      let count = existing.length;
      for (const [path, body] of entries) {
        if (
          paths.has(path.toLowerCase()) ||
          count >= 250 ||
          bytes + Buffer.byteLength(body) > 8 * 1024 * 1024
        )
          continue;
        count++;
        bytes += Buffer.byteLength(body);
        await access(true);
        const revision = createHash("sha256")
          .update(JSON.stringify([agent, audience, path, null, body]))
          .digest("hex");
        await sql(
          `INSERT INTO melon_documents
          (agent,audience,path,revision,parent,version,author,saved,body)
          VALUES ($1,$2,$3,$4,'',1,'Workspace template',$5,$6)
          ON CONFLICT DO NOTHING`,
          [
            agent,
            audience,
            documentPath.parse(path),
            revision,
            new Date().toISOString(),
            body,
          ],
        );
        paths.add(path.toLowerCase());
      }
    },
    read,
    async recordRead(path: string, revision: string, callId: string) {
      const { agent, audience, author, sessionId, runId } = await access();
      if (!sessionId) return;
      await sql(
        `INSERT INTO melon_document_reads
        (agent,audience,path,revision,author,observed,session_id,call_id,run_id)
        SELECT agent,audience,path,revision,$5,$6,$7,$8,NULLIF($9,'')
        FROM melon_documents WHERE agent=$1 AND audience=$2 AND path=$3 AND revision=$4
        ON CONFLICT DO NOTHING`,
        [
          agent,
          audience,
          parse(documentPath, path),
          parse(revisionId, revision),
          author,
          new Date().toISOString(),
          sessionId,
          callId,
          runId ?? "",
        ],
      );
    },
    async list(
      options: {
        query?: string;
        runId?: string;
        path?: string;
        offset?: number;
      } = {},
    ) {
      const { agent, audience } = await access();
      const { query, runId, path, offset } = parse(
        z.strictObject({
          query: z.string().max(180).optional(),
          runId: z.string().min(1).max(128).optional(),
          path: documentPath.optional(),
          offset: z.number().int().min(0).default(0),
        }),
        options,
      );
      const params: (string | number)[] = [agent, audience];
      let where = runId || path ? "" : latest;
      if (path) where += " AND d.path=$" + params.push(path);
      if (runId) {
        const n = params.push(runId);
        where += ` AND (d.run_id=$${n} OR EXISTS (SELECT 1 FROM melon_document_reads r
          WHERE r.agent=d.agent AND r.audience=d.audience AND r.path=d.path AND r.revision=d.revision AND r.run_id=$${n}))`;
      }
      if (query) {
        const index = params.push("%" + query.replace(/[!%_]/g, "!$&") + "%");
        where +=
          " AND (lower(d.path) LIKE lower($" +
          index +
          ") ESCAPE '!' OR lower(d.body) LIKE lower($" +
          index +
          ") ESCAPE '!')";
      }
      const rows = await sql(
        "SELECT " +
          fields +
          select +
          where +
          " ORDER BY d.path,d.version DESC LIMIT 100 OFFSET $" +
          params.push(offset),
        params,
      );
      const records = rows.map((row) => metadata.parse(row));
      if (!records.length || (!path && !runId)) return records;
      const bindings = [agent, audience];
      const filter = runId ? " AND run_id=$" + bindings.push(runId) : "";
      const keys = records.map((r) => "$" + bindings.push(r.revision));
      const reads = await sql(
        `SELECT revision,author,max(observed) AS observed FROM melon_document_reads
        WHERE agent=$1 AND audience=$2 ${filter} AND revision IN (${keys.join(",")})
        GROUP BY revision,author ORDER BY observed DESC`,
        bindings,
      );
      return records.map((r) => ({
        ...r,
        reads: reads
          .filter((x) => x.revision === r.revision)
          .map(({ author, observed }) => ({ author, observed })),
      }));
    },
    async save(input: z.input<typeof documentInput>) {
      const { agent, audience, author, sessionId, runId } = await access(true);
      const { path, parent, body } = parse(documentInput, input);
      if (Buffer.byteLength(body) > 1024 * 1024) throw new DocumentError(413);
      const revision = createHash("sha256")
        .update(JSON.stringify([agent, audience, path, parent, body]))
        .digest("hex");
      const version = parent ? (await read(path, parent)).version + 1 : 1;
      await access(true);
      const result = await sql(
        `INSERT INTO melon_documents
        (agent,audience,path,revision,parent,version,author,saved,session_id,run_id,body)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,''),NULLIF($10,''),$11)
        ON CONFLICT DO NOTHING RETURNING revision`,
        [
          agent,
          audience,
          path,
          revision,
          parent ?? "",
          version,
          author,
          new Date().toISOString(),
          sessionId ?? "",
          runId ?? "",
          body,
        ],
      );
      if (!result.length && (await read(path)).revision !== revision)
        throw new DocumentError(409);
      return read(path, revision);
    },
  };
}
