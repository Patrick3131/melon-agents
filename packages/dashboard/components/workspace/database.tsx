"use client";

import { useId, useState } from "react";
import type { DatabaseTable } from "@melon/agent-contract";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Columns3, Pencil, ListFilter, Database, Download, History, FileJson, FileSpreadsheet, Search } from "lucide-react";
import { database, databaseName, endpoint, exportRows, parseRecordKey, recordKey, rowChange, identifier, tableQuery, type DataPage, type Relation } from "../../lib/database";
import { SourceLink, type Source as Origin } from "./file-history";
import { IconAction } from "../ui/icon-action";
import { teamLink } from "../../lib/teams";
import s from "./database.module.css";

type Source = { team: string; agent: string; scope: string; name: string; label?: string; initialSearch?:string; rowKey?: string; tables?: readonly DatabaseTable[]; match?: {field:string; value:string} };
type Change = { action:string; author:string; source?:Origin; saved:string; revision:string|null };
type Schema = { revision: string; objects: Relation[]; change?:Change };
function Credit({change}:{change:Change}) {
  const author = change.author==="dashboard" ? "Studio" : change.author;
  const action = ({create:"Created",write:"Updated",import:"Imported",restore:"Restored",delete:"Deleted"} as Record<string,string>)[change.action];
  return <small className={s.credit} title={new Date(change.saved).toLocaleString()}>
    {action} by {author}{change.source!==undefined && <> · <SourceLink source={change.source}/></>}
  </small>;
}
export function databaseLink(team: string, agent: string, name: string, table?: string, match?: Source["match"]) {
  return teamLink(team, "tables", { agent, view: "database", database: name, table, ...match });
}
export function DatabaseView({ table, deleted, ...source }: Source & { table?: string; deleted?: boolean }) {
  const { team, agent, scope, name } = source;
  const [history, showHistory] = useState(false);
  const filename = databaseName(name).split("/").at(-1) + ".sqlite";
  const missing = deleted && !name.startsWith("@");
  const schema = useQuery({ enabled: !missing, queryKey: ["workspace-db", scope, agent, name, "schema"],
    queryFn: ({ signal }) => database<Schema>(agent, name, { action: "schema" }, signal), retry: false });
  const relations = schema.data?.objects.filter(o => o.type === "table" || o.type === "view") ?? [];
  const primary = source.tables?.flatMap(t => t.primary ? relations.filter(r => r.name === t.name) : []) ?? [];
  const tabs = primary.length ? primary : relations;
  const selected = table ? relations.find(o => o.name === table) : tabs[0];
  const title = (o:Relation) => source.tables?.find(t => t.name === o.name)?.label ?? o.name;
  const all = useId();
  const key = selected && table && source.rowKey !== undefined ? parseRecordKey(selected,source.rowKey) : undefined;
  const valid = !source.match || selected?.columns.some(c => c.name === source.match?.field && c.hidden !== 1);
  function link(o:Relation) {
    return <Link key={o.name} aria-current={o === selected ? "page" : undefined} prefetch={false}
      onClick={event => event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}
      href={databaseLink(team, agent, name, o.name)}>{title(o)}{o.type === "view" && !source.tables && " · View"}</Link>;
  }
  return <section className={s.database}>
    <header><Database size={18} aria-hidden /><h2 title={name}>{source.label ?? filename}</h2>
      {!missing && schema.isSuccess && schema.data.change && <Credit change={schema.data.change}/>}
      {name.startsWith("@") ? <span>Read only</span> : missing ? <span>Deleted</span> :
        <button className={s.backup} aria-pressed={history} aria-label="Backups and recovery" title="Backups and recovery"
          onClick={() => showHistory(!history)}><History size={16} aria-hidden /></button>}
    </header>
    {missing || (history && !name.startsWith("@") && schema.isSuccess) ?
      <Recovery key={missing ? "deleted" : schema.data!.revision} source={source}
        revision={missing ? null : schema.data!.revision} close={() => showHistory(false)} /> :
      schema.isError ? <p role="alert">{schema.error.message}</p> :
      schema.isPending ? <p role="status">Opening database…</p> : <>
        <nav aria-label="Tables and views">
          {tabs.map(link)}
          {tabs.length < relations.length && <>
            <button type="button" className={s.all} aria-label="All tables" title="All tables" popoverTarget={all}>
              <span>{selected && !tabs.includes(selected) ? title(selected) : "All tables"}</span><ChevronDown size={14} aria-hidden />
            </button>
            <div className={s.columns} popover="auto" id={all}>{relations.map(link)}</div>
          </>}
        </nav>
        {selected && source.match && <div className={s.related}>
          <span>{source.match.field} = {source.match.value}</span>
          <Link href={databaseLink(team,agent,name,selected.name)} prefetch={false}>Clear filter</Link>
        </div>}
        {selected && key && <div className={s.related}>
          <span>Linked record</span>
          <Link href={databaseLink(team,agent,name,selected.name)} prefetch={false}>Show all rows</Link>
        </div>}
        {source.rowKey !== undefined && !key ? <p role="alert">This record link does not match the current table.</p> :
          !valid ? <p role="alert">This column is unavailable.</p> :
          selected ? <Grid key={JSON.stringify([name, selected.name, selected.columns, source.match, source.rowKey, source.initialSearch])} source={source} recordId={key} relation={selected} revision={schema.data.revision} /> :
          <p>{table ? "Table unavailable. Select another table." : "This database has no tables yet."}</p>}
      </>}
  </section>;
}

type Snapshot = { revision: string; modified: string; bytes: number };
function Recovery({source, revision, close}: {source: Source; revision: string | null; close: () => void}) {
  const {name, agent, scope} = source;
  const client = useQueryClient();
  const base = ["workspace-db", scope, agent, name];
  const [selected, select] = useState("");
  const [confirming, confirm] = useState(false);
  const [offset,setOffset] = useState(0);
  const history = useQuery({queryKey: [...base, "history", revision, offset], staleTime: 0, retry: false,
    queryFn: ({signal}) => database<{snapshots: Snapshot[];changes?:Change[];next?:number}>(agent,name,{action:"history"},signal,offset)});
  const options = history.data?.snapshots.filter(item => item.revision !== revision) ?? [];
  const snapshot = options.find(item => item.revision === selected);
  const preview = useQuery({queryKey: [...base, "snapshot", selected], enabled: !!snapshot, retry: false,
    queryFn: ({signal}) => database<Schema>(agent,name,{action:"schema",snapshot:selected},signal)});
  const restore = useMutation({
    mutationFn: () => database(agent,name,{action:"restore",revision,snapshot:selected}),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({queryKey:["workspace-db-list"]}),
        client.invalidateQueries({queryKey:["workspace-db",scope]}),
      ]);
      close();
    },
  });
  return <section className={s.recovery} aria-label="Database recovery">
    <header><h3>{revision ? "Backups and recovery" : "Restore deleted database"}</h3>
      {revision && <button disabled={restore.isPending} onClick={close}>Back to tables</button>}
    </header>
    <small>{name}.sqlite</small>
    {(offset>0 || !!history.data?.changes?.length) && <details className={s.changes}>
      <summary>Change history</summary>
      {history.data?.changes?.map((change,i)=><div key={i}>
        <time>{new Date(change.saved).toLocaleString()}</time><Credit change={change}/>
      </div>)}
      <footer>
        {offset>0 && <button onClick={()=>setOffset(offset-50)}>Newer changes</button>}
        {history.data?.next!==undefined && <button onClick={()=>setOffset(offset+50)}>Older changes</button>}
      </footer>
    </details>}
    {revision && <a href={"/api/" + endpoint(agent) + "&download=" + encodeURIComponent(name)}
      download={name.split("/").at(-1) + ".sqlite"}><Download size={15} aria-hidden />Back up all tables (.sqlite)</a>}
    {history.isError ? <p role="alert">{history.error.message}</p> :
      history.isPending ? <p role="status">Reading backups…</p> :
      !options.length ? <p>No previous snapshots.</p> : <>
        <label>Snapshot
          <select value={selected} disabled={restore.isPending} onChange={event => {
            select(event.target.value); confirm(false); restore.reset();
          }}>
            <option value="">Select a snapshot</option>
            {options.map(item => <option key={item.revision} value={item.revision}>
              {new Date(item.modified).toLocaleString()} · {item.revision.slice(0,8)}
            </option>)}
          </select>
        </label>
        {snapshot && (preview.isError ? <p role="alert">{preview.error.message}</p> :
          preview.isPending ? <p role="status">Checking snapshot…</p> : <>
            <span>{snapshot.bytes.toLocaleString()} bytes · Integrity and foreign keys checked</span>
            <details><summary>Inspect schema ({preview.data.objects.length} {preview.data.objects.length === 1 ? "object" : "objects"})</summary>
              {preview.data.objects.map(o => <pre key={o.type + o.name}>{o.sql ?? o.name}</pre>)}
            </details>
            {confirming ? <>
              <p>{revision ? "Replace all tables with this snapshot? The current database will remain available as a backup." :
                "Restore this snapshot to its original location?"}</p>
              <footer>
                <button disabled={restore.isPending} onClick={() => confirm(false)}>Cancel</button>
                <button className={s.restore} disabled={restore.isPending} onClick={() => restore.mutate()}>
                  {restore.isPending ? "Restoring…" : "Confirm restore"}
                </button>
              </footer>
            </> : <button className={s.restore} onClick={() => confirm(true)}>Restore snapshot…</button>}
            {restore.isError && <p role="alert">{restore.error.message}</p>}
          </>)}
      </>}
  </section>;
}

function Grid({ source, relation, revision, recordId }: { source: Source; recordId?: ReturnType<typeof parseRecordKey>; relation: Relation; revision: string }) {
  const { agent, name, scope } = source;
  const client = useQueryClient();
  const [offsets, setOffsets] = useState([0]);
  const offset = offsets.at(-1)!;
  const [sort, order] = useState({ field: "", desc: false });
  const [filter, apply] = useState({ text: source.initialSearch ?? "", field: "" });
  const [hidden, hide] = useState<string[]>([]);
  const [fieldEdit, editField] = useState<{ revision: string; from?: string }>();
  const [record, select] = useState<{ row: DataPage["rows"][number] | null; revision: string; columns: string[] }>();
  const [changes, change] = useState(new Map<string, string | null>());
  const writable = !name.startsWith("@") && relation.type === "table";
  const canEdit = writable && relation.columns.some(c => c.pk);
  function openRecord(row: DataPage["rows"][number] | null) {
    if (!query.data) return;
    select({ row, revision, columns: query.data.columns });
    change(new Map());
    mutation.reset();
    editField(undefined);
  }
  const statement = tableQuery(relation, filter.text, sort.field, sort.desc, filter.field, source.match, recordId);
  const selectedKey = record?.row && recordKey(relation,record.columns,record.row);
  const base = ["workspace-db", scope, agent, name];
  const query = useQuery({ queryKey: [...base, revision, statement, offset],
    queryFn: ({ signal }) => database<DataPage>(agent, name, { action: "query", sql: statement.sql,
      params: statement.params, revision, offset, limit: 50 }, signal), retry: false });
  const count = useQuery({ queryKey: [...base, revision, statement.countSql, statement.params],
    queryFn: ({ signal }) => database<DataPage>(agent, name, { action: "query", sql: statement.countSql,
      params: statement.params, revision, limit: 1 }, signal), retry: false });
  const mutation = useMutation({
    mutationFn: (sql?: string) => {
      const edit = sql ? { sql } : rowChange(relation, record!.columns, record!.row, changes);
      return database(agent, name, { action: "write", revision: sql ? fieldEdit!.revision : record!.revision, statements: [edit] });
    },
    onSuccess: async () => {
      editField(undefined);
      select(undefined);
      await client.invalidateQueries({ queryKey: [...base, "schema"] });
    },
  });
  const columns = useId();
  const formats = useId();
  const download = useMutation({ mutationFn: (format: "csv" | "json" | "xlsx") => exportRows(agent, name, {
    sql: statement.sql, params: statement.params, revision,
  }, format, relation.name) });
  const page = query.data;
  const visible = page?.columns.flatMap((column, i) => hidden.includes(column) ? [] : [i]) ?? [];
  return <>
    <div className={s.controls}>
      <form className={s.search} role="search" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        apply({ text: String(data.get("text")), field: String(data.get("field")) });
        setOffsets([0]);
      }}>
        <button type="submit" aria-label="Search"><Search size={15} aria-hidden /></button>
        <input type="search" name="text" defaultValue={source.initialSearch} aria-label="Search rows" placeholder="Search" maxLength={512}
          onChange={event => { if (!event.target.value && filter.text) event.target.form?.requestSubmit(); }}/>
        <label title={filter.field ? "Search in " + filter.field : "Search all columns"}>
          <ListFilter size={15} aria-hidden />{filter.field && <span>{filter.field}</span>}
          <select name="field" aria-label="Filter column" value={filter.field}
            onChange={event => event.target.form?.requestSubmit()}>
            <option value="">All columns</option>
            {relation.columns.map(c => <option key={c.name}>{c.name}</option>)}
          </select>
        </label>
      </form>
      <IconAction label="Show or hide columns">
        <button type="button" popoverTarget={columns}><Columns3 size={16} aria-hidden /></button>
      </IconAction>
      <div id={columns} popover="auto" className={s.columns} role="group" aria-label="Columns">
        {page?.columns.map((c,i) => <div key={c}><label>
          <input type="checkbox" checked={!hidden.includes(c)} disabled={visible.length === 1 && visible.includes(i)}
            onChange={event => hide(event.target.checked ? hidden.filter(h => h !== c) : [...hidden, c])}/>{c}
        </label>
          {writable && <button type="button" aria-label={"Rename " + c} title="Rename field"
            disabled={mutation.isPending} popoverTarget={columns} popoverTargetAction="hide"
            onClick={() => { select(undefined); mutation.reset(); editField({ revision, from: c }); }}>
            <Pencil size={13} aria-hidden />
          </button>}
        </div>)}
      </div>
      {writable && <>
        <button disabled={!page || mutation.isPending} onClick={() => openRecord(null)}>+ Row</button>
        <button disabled={mutation.isPending} onClick={() => { select(undefined); mutation.reset(); editField(fieldEdit && !fieldEdit.from ? undefined : { revision }); }} aria-expanded={!!fieldEdit && !fieldEdit.from}>+ Field</button>
      </>}
      <button type="button" className={s.export} disabled={!page || download.isPending} popoverTarget={formats}>
        <Download size={14} aria-hidden />{download.isPending ? "Exporting…" : "Export"}<ChevronDown size={13} aria-hidden />
      </button>
      <div id={formats} popover="auto" className={s.formats} role="group" aria-label="Export format">
        <small>All matching rows</small>
        <button type="button" popoverTarget={formats} popoverTargetAction="hide" onClick={() => download.mutate("csv")}>
          <FileSpreadsheet size={15} aria-hidden />CSV
        </button>
        <button type="button" popoverTarget={formats} popoverTargetAction="hide" onClick={() => download.mutate("json")}>
          <FileJson size={15} aria-hidden />JSON
        </button>
        <button type="button" popoverTarget={formats} popoverTargetAction="hide" onClick={() => download.mutate("xlsx")}>
          <FileSpreadsheet size={15} aria-hidden />Excel
        </button>
      </div>
      {download.isError && <p role="alert">{download.error.message}</p>}
    </div>
    {record && <form className={s.record} onSubmit={event => { event.preventDefault(); mutation.mutate(undefined); }}>
      <header><strong>{record.row ? "Record" : "New row"}</strong>
        <button type="button" onClick={() => select(undefined)}>Close</button></header>
      {record.row && !canEdit && !name.startsWith("@") && <p>{!writable ? "Read-only view" : "Read only · No primary key"}</p>}
      <div className={s.references}>
        {selectedKey && !source.rowKey && <Link className={s.reference} prefetch={false} target="_blank" rel="noopener"
          href={teamLink(source.team,"tables",{agent,view:"database",database:name,table:relation.name,row:selectedKey})}>
          Open record in new tab
        </Link>}
        {record.row && source.tables?.find(t => t.name === relation.name)?.links?.map(link => {
        const value = record.row?.[record.columns.indexOf(link.from)];
        if (typeof value !== "string" && typeof value !== "number") return null;
        return <Link className={s.reference} key={link.table} prefetch={false}
          href={databaseLink(source.team, agent, name, link.table, {field:link.to, value:String(value)})}>
          {source.tables?.find(t => t.name === link.table)?.label ?? link.table}
        </Link>;
      })}</div>
      {record.columns.map((column,i) => {
        const c = relation.columns.find(col => col.name === column);
        const initial = record.row?.[i];
        const editable = c && !c.hidden && (!record.row || canEdit && !c.pk) && (initial === null || typeof initial !== "object");
        const value = changes.has(column) ? changes.get(column) : initial;
        return <label key={column}><span>{column}{c?.pk ? " · Key" : ""}</span>
          {editable ? <textarea rows={1} placeholder={value === null ? "NULL" : "Default"}
            value={String(value ?? "")} onChange={event => change(new Map(changes).set(column, event.target.value))}/> :
            <span>{initial === null ? "NULL" : typeof initial === "object" ? "Binary" : String(initial ?? "")}</span>}
          {editable && !c.required && !c.pk && <button type="button"
            onClick={() => change(new Map(changes).set(column,null))}>Set null</button>}
        </label>;
      })}
      {(!record.row || canEdit) && <button disabled={!changes.size || mutation.isPending}>Save row</button>}
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
    </form>}
    {fieldEdit && <form key={JSON.stringify(fieldEdit)} className={s.field} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      const column = String(data.get("column")).trim();
      const type = String(data.get("type"));
      if (column && fieldEdit.from)
        mutation.mutate("ALTER TABLE " + identifier(relation.name) + " RENAME COLUMN " + identifier(fieldEdit.from) + " TO " + identifier(column));
      else if (column && ["TEXT","INTEGER","REAL"].includes(type))
        mutation.mutate("ALTER TABLE " + identifier(relation.name) + " ADD COLUMN " + identifier(column) + " " + type);
    }}>
      {fieldEdit.from && <span>Rename {fieldEdit.from} to</span>}
      <input required defaultValue={fieldEdit.from} name="column" placeholder="Field name" aria-label="Field name" maxLength={128}/>
      {!fieldEdit.from && <select aria-label="Field type" name="type"><option>TEXT</option><option>INTEGER</option><option>REAL</option></select>}
      <button disabled={mutation.isPending}>{fieldEdit.from ? "Rename field" : "Add field"}</button>
      <button type="button" onClick={() => editField(undefined)}>Cancel</button>
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
    </form>}
    {query.isError ? <p role="alert">{query.error.message}</p> : query.isPending ?
      <p role="status">Loading rows…</p> : page && <>
      <div className={s.grid} tabIndex={0} role="region" aria-label={relation.name}>
        <table><thead><tr><th>Row</th>{visible.map(i => {
          const field = page.columns[i];
          const sorted = sort.field === field;
          const Arrow = sort.desc ? ArrowDown : ArrowUp;
          return <th key={field} aria-sort={sorted ? sort.desc ? "descending" : "ascending" : "none"}>
            <button onClick={() => { order({ field, desc: sorted && !sort.desc }); setOffsets([0]); }}>
              {field}{sorted && <Arrow size={14} />}</button>
          </th>;
        })}</tr></thead>
        <tbody>{page.rows.map((row,index) => <tr key={offset + index}>
          <td><button aria-label={"Open row " + (offset+index+1)} disabled={mutation.isPending}
            onClick={() => openRecord(row)}>{offset+index+1}</button></td>
          {visible.map(i => <td key={i}>{row[i] === null ? <em>NULL</em> :
            typeof row[i] === "object" ? <em>Binary</em> : String(row[i])}</td>)}
        </tr>)}</tbody></table>
        {!page.rows.length && <p>{filter.text ? "No matching rows." : source.rowKey ? "This record is no longer available." : "No rows yet."}</p>}
      </div>
      <footer>
        <span>{page.rows.length ? offset + 1 : 0}–{offset + page.rows.length}
          {count.data && " of " + String(count.data.rows[0][0])}</span>
        <button aria-label="Previous page" disabled={!offset} onClick={() => setOffsets(offsets.slice(0,-1))}><ChevronLeft size={16}/></button>
        <button aria-label="Next page" disabled={page.next === undefined}
          onClick={() => setOffsets([...offsets, page.next!])}><ChevronRight size={16}/></button>
      </footer>
    </>}
    <details className={s.schema}><summary>Schema and relationships</summary>
      <pre>{relation.sql}</pre>
      {relation.references.map((key,i) => <p key={i}>{key.from} → {key.table}.{key.to ?? "primary key"}</p>)}
    </details>
  </>;
}
