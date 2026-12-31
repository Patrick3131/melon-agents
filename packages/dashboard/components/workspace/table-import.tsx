"use client";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { database } from "../../lib/database";
import { importStatements, importTarget, previewImport } from "../../lib/table-import";
import { databaseLink } from "./database";
import s from "./data-preview.module.css";

export type Destination = { team:string; folder:string; agent:string; databases:string[]; deleted:string[] };
type Props = { path:string; text:string; target:Destination; verify:()=>Promise<boolean> };
export default function TableImport(props:Props) {
  const [open, show] = useState(false);
  return <section className={s.transfer}>
    {open ? <Review {...props} cancel={() => show(false)}/> :
      <button onClick={() => show(true)}>Import into SQLite…</button>}
  </section>;
}

function Review({path,text,target,verify,cancel}:Props & {cancel:()=>void}) {
  const {team,folder,agent,databases,deleted} = target;
  const {prefix,table} = importTarget(folder,path);
  const [existing, choose] = useState(databases.includes(prefix + table) ? prefix + table : "");
  const [filename, rename] = useState(table);
  const [relation, edit] = useState(table);
  const name = existing || prefix + filename;
  const client = useQueryClient();
  const router = useRouter();
  const schema = useQuery({
    queryKey:["import-schema",team,agent,existing],
    queryFn:({signal}) => database<{revision:string;objects:{name:string;type:string}[]}>(agent,existing,{action:"schema"},signal),
    enabled:!!existing, retry:false, gcTime:0,
  });
  const result = useMemo(() => {
    try { return previewImport(path,text); }
    catch (error) { return error instanceof Error ? error.message : "Cannot read this file."; }
  },[path,text]);
  const plan = useMemo(() => {
    if (typeof result === "string") return result;
    try { return importStatements(relation,result); }
    catch (error) { return error instanceof Error ? error.message : "Check the table name."; }
  },[result,relation]);
  const match = schema.data?.objects.find(item => item.name.toLowerCase() === relation.toLowerCase());
  const conflict = existing ? (
    schema.isError ? schema.error.message :
    match ?
      "That name is taken. Choose a new name to import." : null
  ) : !/^[a-z][a-z0-9_-]{0,62}$/.test(filename) || name.length > 220 ?
      "Use a short database name starting with a lowercase letter." :
    deleted.includes(name) ? "This database is in recovery. Restore it or choose a new name." :
    databases.includes(name) ? "This database exists. Select it above or choose a new name." : null;
  const mutation = useMutation({
    mutationFn:async () => {
      if (typeof plan === "string" || conflict) throw Error("Check the import settings.");
      if (!await verify()) throw Error("The source changed. Refresh the file and review it again.");
      return database(agent,name,existing ? {action:"write",revision:schema.data!.revision,statements:plan} :
        {action:"create",statements:plan});
    },
    onSuccess:async () => {
      await Promise.all([["workspace-db-list",team],["workspace-db"]].map(queryKey => client.invalidateQueries({queryKey})));
      router.push(databaseLink(team,agent,name,relation));
    },
  });
  return <fieldset disabled={mutation.isPending || mutation.isSuccess}>
    <legend>Import into SQLite</legend>
    {typeof result === "string" ? <p role="alert">{result}</p> : <>
      <p>Keep this file as evidence. Make future edits in the table.</p>
      <div>
        <label>Database<select value={existing} onChange={event => {mutation.reset(); choose(event.target.value);}}>
          <option value="">New database</option>
          {databases.map(db => <option value={db} key={db}>{db.split("/").at(-1)}.sqlite{db.includes("/") ? " · " + db.slice(0,db.lastIndexOf("/")) : ""}</option>)}
        </select></label>
        {!existing && <label>Database name<input maxLength={63} value={filename}
          onChange={event => {mutation.reset(); rename(event.target.value);}}/></label>}
        <label>New table<input maxLength={63} value={relation}
          onChange={event => {mutation.reset(); edit(event.target.value);}}/></label>
      </div>
      <small>{name}.sqlite · {result.rows.length.toLocaleString()} {result.rows.length === 1 ? "row" : "rows"}</small>
      <div className={s.types}>
        <span>{result.key} <small>Generated ID</small></span>
        {result.fields.map(f => <span key={f.name}>{f.name} <small>{f.type === "BLOB" ? "Mixed" : f.type}</small></span>)}
      </div>
      {typeof plan === "string" || conflict ? <p role="alert">{typeof plan === "string" ? plan : conflict}
        {match && (match.type === "table" || match.type === "view") &&
          <> <Link prefetch={false} href={databaseLink(team,agent,name,match.name)}>Open existing {match.type}</Link></>}
      </p> :
        mutation.isError && <p role="alert">{mutation.error.message}</p>}
      <button disabled={!!conflict || typeof plan === "string" || (!!existing && (!schema.data || schema.isFetching))}
        onClick={() => mutation.mutate()}>{mutation.isPending ? "Importing…" : "Create table"}</button>
    </>}
    <button onClick={cancel}>Cancel</button>
  </fieldset>;
}
