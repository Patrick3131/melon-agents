import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Assignment } from "./coordination";

const digest = (text:string) => createHash("sha256").update(text).digest("hex");
type Update = {
  branch?:string;
  position?:number;
  at?:string;
  ended?: "cancelled" | "failed" | "unknown";
  lead?:string;
  pending?:{session:string;turn:string;peers:Record<string,{actor:string;responsibility:string}>};
};

// Keep one row per assignment. Eve's monotonic position is local to the
// publishing session, so peer branches have independent replay cursors.
export function assignmentStore(root:string) {
  const path = join(root,"activity.sqlite");
  function use<T>(read:(db:DatabaseSync)=>T) {
    mkdirSync(root,{recursive:true,mode:0o700});
    const db = new DatabaseSync(path,{timeout:1000,allowExtension:false});
    try {
      db.exec(`
        PRAGMA trusted_schema=OFF;
        CREATE TABLE IF NOT EXISTS cursors(ticket TEXT, branch TEXT, position INTEGER,
          PRIMARY KEY(ticket,branch));
        CREATE TABLE IF NOT EXISTS pending_turns(ticket TEXT,branch TEXT,session TEXT,turn TEXT,
          peers TEXT,lead TEXT,checked INTEGER DEFAULT 0,PRIMARY KEY(ticket,branch));
        CREATE TABLE IF NOT EXISTS assignments(
          id TEXT PRIMARY KEY, ticket TEXT, branch TEXT, work TEXT, actor TEXT, parent TEXT,
          responsibility TEXT, status TEXT, started TEXT, updated TEXT, ended TEXT,
          scope TEXT, isolated INTEGER, callId TEXT, messageId TEXT, current INTEGER);
        CREATE INDEX IF NOT EXISTS running ON assignments(current,ticket,branch);
        CREATE VIEW IF NOT EXISTS active AS SELECT * FROM assignments
          WHERE current=1 AND status IN ('working','waiting');
        CREATE VIEW IF NOT EXISTS history AS SELECT *, CASE WHEN ended IS NOT NULL THEN
          max(0,round((julianday(ended)-julianday(started))*86400,3)) END AS seconds
          FROM assignments WHERE current=0 OR status NOT IN ('working','waiting');
      `);
      return read(db);
    } finally { db.close(); }
  }

  function publish(key:string, rows:Assignment[], options:Update={}) {
    const ticket = digest(key);
    const branch = options.branch ? digest(options.branch) : "";
    commit(ticket,branch,rows,options);
  }

  function commit(ticket:string,branch:string,rows:Assignment[],options:Update,expected?:number) {
    const at = options.at ?? new Date().toISOString();
    use(db => {
      db.exec("BEGIN IMMEDIATE");
      // Never let an in-flight recovery replace a newer live projection.
      if (expected !== undefined && db.prepare("SELECT position FROM cursors WHERE ticket=? AND branch=?")
        .get(ticket,branch)?.position !== expected) { db.exec("ROLLBACK"); return; }
      if (options.position !== undefined) {
        const accepted = db.prepare(`INSERT INTO cursors VALUES(?,?,?)
          ON CONFLICT(ticket,branch) DO UPDATE SET position=excluded.position
          WHERE excluded.position>cursors.position`).run(ticket,branch,options.position);
        if (!accepted.changes) { db.exec("ROLLBACK"); return; }
      }
      const ref = options.pending;
      if (ref && rows.some(row=>row.status==="working" || row.status==="waiting")) {
        db.prepare("INSERT OR REPLACE INTO pending_turns(ticket,branch,session,turn,peers,lead) VALUES(?,?,?,?,?,?)")
          .run(ticket,branch,ref.session,ref.turn,JSON.stringify(ref.peers),options.lead ?? null);
      } else db.prepare("DELETE FROM pending_turns WHERE ticket=? AND branch=?").run(ticket,branch);
      const previous = db.prepare("SELECT id,scope,isolated,parent FROM assignments WHERE current=1 AND ticket=? AND branch=?").all(ticket,branch);
      const old = new Set(previous.map(r=>String(r.id)));
      const save = db.prepare(`INSERT INTO assignments
        (id,ticket,branch,work,actor,parent,responsibility,status,started,updated,ended,scope,isolated,callId,messageId,current)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
        ON CONFLICT(id) DO UPDATE SET status=excluded.status, current=1,
          updated=CASE WHEN status<>excluded.status THEN excluded.updated ELSE updated END,
          ended=CASE WHEN status<>excluded.status THEN excluded.ended ELSE ended END,
          scope=excluded.scope, work=excluded.work, messageId=excluded.messageId, isolated=excluded.isolated`);
      for (const row of rows) {
        const id = digest(JSON.stringify([ticket,branch,row.callId]));
        // A final Eve projection can contain results whose individual hooks
        // were missed. Apply those results and retire them in one transaction.
        if (options.ended) old.add(id);
        else old.delete(id);
        const ended = row.status==="working" || row.status==="waiting" ? null : row.endedAt ?? at;
        // The original request may be redacted on replay. Keep the assigned group and parent.
        const prior = expected===undefined ? undefined : previous.find(item=>item.id===id);
        const scope = prior ? String(prior.scope) : row.scope;
        save.run(id,ticket,branch,digest(ticket+scope).slice(0,10),row.actor,prior?.parent ?? row.parent ?? options.lead ?? null,
          row.responsibility,row.status,row.startedAt ?? at,ended ?? at,ended,scope,prior?.isolated ?? +!!row.isolated,row.callId,row.messageId ?? null);
      }
      // Never infer success from the parent's settlement. Missing child outcomes
      // remain explicitly unknown until the runtime reports a concrete result.
      const close = db.prepare(`UPDATE assignments SET current=0,
        status=CASE WHEN ended IS NULL THEN ? ELSE status END,
        updated=coalesce(ended,?), ended=coalesce(ended,?) WHERE id=?`);
      for (const id of old) close.run(options.ended ?? "unknown",at,at,id);
      db.exec("COMMIT");
    });
  }

  // No polling service. Rotate a bounded batch on explicit Activity reads.
  function pending() {
    return use(db=>db.prepare(`UPDATE pending_turns SET checked=? WHERE rowid IN
      (SELECT rowid FROM pending_turns WHERE checked<? ORDER BY checked,rowid LIMIT 8)
      RETURNING *, (SELECT position FROM cursors c WHERE c.ticket=pending_turns.ticket AND
        c.branch=pending_turns.branch) AS position`).all(Date.now(),Date.now()-2000));
  }

  function peers(key:string) {
    const rows = use(db => db.prepare(`SELECT actor,responsibility,scope,isolated,callId,messageId,status,parent,branch
      FROM assignments WHERE current=1 AND ticket=? ORDER BY rowid`).all(digest(key)));
    return rows.filter(row => !row.branch || rows.some(p => !p.branch && p.actor === row.parent &&
      p.status === "working" && (row.isolated || p.scope === row.scope)))
      .map(row => ({...row, parent:row.branch ? row.parent : undefined,
        branch:row.branch || undefined,isolated:!!row.isolated})) as (Assignment & {branch?:string})[];
  }
  function active() {
    return use(db => db.prepare("SELECT work,actor,parent,responsibility,status FROM active ORDER BY ticket,branch,started,id").all());
  }
  const columns = ["actor","parent","responsibility","status","started","updated","work"];
  const activity = {
    id:"activity",label:"Activity",folder:"coordination",
    source:()=>use(()=>path),
    tables:[{name:"active",label:"Active",primary:true},{name:"history",label:"History",primary:true}],
    fields:{active:columns,history:[...columns,"ended","seconds"]},
  };
  return { publish, peers, active, activity, pending, commit };
}
