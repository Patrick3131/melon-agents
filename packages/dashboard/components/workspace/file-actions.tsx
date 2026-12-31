"use client";
import {createPortal} from "react-dom";
import {useEffect,useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {useRouter} from "next/navigation";
import {Copy,Ellipsis,FolderInput,Link2,Trash2,Clipboard} from "lucide-react";
import {IconAction} from "../ui/icon-action";
import {api} from "../../lib/api";
import s from "./archive.module.css";

type Item={path:string;asset:string;saved:string};
type File={path:string;asset:string;revision:string};
type Action="menu"|"move"|"copy"|"trash"|"restore"|"list";
type Props={agent:string;folder:string;href:(path?:string)=>string;file?:File;fixed?:boolean;
  drop?:{path:string;target:string;dirty:(path:string)=>boolean;close:()=>void}};
export const resourceHref=(url:string,asset?:string)=>asset ? url+"&asset="+encodeURIComponent(asset) : url;

export function FileActions({agent,folder,href,file:opened,fixed,drop}:Props) {
  const view="knowledge/"+folder;
  const dialog=useRef<HTMLDialogElement>(null);
  const [action,set]=useState<Action>(drop ? "move" : "menu");
  useEffect(()=>{ if (drop && !dialog.current?.open) dialog.current?.showModal(); },[drop]);
  const preview=useQuery({
    queryKey:["move-file",agent,folder,drop?.path],enabled:!!drop,retry:false,gcTime:0,refetchOnWindowFocus:false,
    queryFn:({signal})=>api<File & {preview?:string}>("workspaces/"+encodeURIComponent(agent)+"?"+
      new URLSearchParams({view,file:drop!.path,preview:"1"}),{signal}),
  });
  const file=drop ? preview.data : opened;
  const ready=!drop || (!preview.isError && file?.path===drop.path && file.asset && file.revision && !preview.data?.preview);
  const [item,pick]=useState<Item>();
  const [target,name]=useState(drop?.target ?? "");
  const [error,fail]=useState("");
  const [status,notify]=useState("");
  const [busy,wait]=useState(false);
  const [offset,page]=useState(0);
  const client=useQueryClient();
  const router=useRouter();
  function request<T>(body:object,signal?:AbortSignal) {
    return api<T>("workspaces/"+encodeURIComponent(agent)+"?"+new URLSearchParams({view,manage:"1"}),
      {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),signal});
  }
  const deleted=useQuery({
    queryKey:["deleted-files",agent,folder,offset],gcTime:0,enabled:action==="list",retry:false,
    queryFn:({signal})=>request<Item[]>({kind:"trashList",offset},signal),
  });
  const start=(next:Action,deleted?:Item)=>{
    fail("");notify("");pick(deleted);set(next);
    const path=deleted?.path ?? file?.path ?? "";
    name(next==="copy" ? path.replace(/(\.[^.]+)$/," copy$1") : path);
  };
  const show=()=>{page(0);start(file?"menu":"list");dialog.current?.showModal();};
  async function submit() {
    if (!ready) return;
    if (drop && (drop.dirty(drop.path) || drop.dirty(target))) {
      fail("Save or discard your unsaved edits before moving this file.");
      return;
    }
    wait(true);fail("");
    try {
      const result=await request<Item>(action==="restore" ? {kind:action,asset:item?.asset,target} :
        {kind:action,path:file?.path,parent:file?.revision,asset:file?.asset,...(action!=="trash" && {target})});
      dialog.current?.close();
      client.removeQueries({queryKey:["workspace-file",agent,view]});
      void client.invalidateQueries({queryKey:["folder-files",agent,folder]});
      void client.invalidateQueries({queryKey:["deleted-files",agent,folder]});
      router.replace(action==="trash" ? href() : resourceHref(href(result.path),result.asset),{scroll:false});
    } catch (e) {
      const code=(e as {status?:number}).status;
      fail(code===409?"The file changed or the destination exists. Refresh or choose another name." :
        code===400?"Choose a valid Markdown, text, CSV or JSON path." : "Unable to update this file. Refresh and retry.");
    } finally { wait(false); }
  }
  async function copy(value:string,label:string) {
    try {await navigator.clipboard.writeText(value);notify(label+" copied");}
    catch {fail("Clipboard unavailable. Copy this value manually. "+value);}
  }
  const title={menu:"File actions",move:"Move or rename",copy:"Duplicate file",trash:"Move to Trash",restore:"Restore file",list:"Trash"}[action];
  return <>
    {drop ? null : file ? <IconAction label="File actions"><button type="button" onClick={show}><Ellipsis size={16}/></button></IconAction> :
      <button type="button" aria-label={"Trash in "+folder} title="Trash" onClick={show}><Trash2 size={14}/>Trash</button>}
    {typeof document!=="undefined" && createPortal(<dialog ref={dialog} className={s.restore} aria-label={title} onClose={()=>drop ? drop.close() : set("menu")}>
      <strong>{title}</strong>
      {(drop || file) && <small>{drop?.path ?? file?.path}</small>}
      {drop && !ready && (preview.isPending ? <p role="status">Checking file…</p> :
        <p role="alert">This file cannot be moved. Refresh and check the original file.</p>)}
      {action==="menu" && file && <div className={s.options}>
        <button onClick={()=>void copy(new URL(resourceHref(href(file.path),file.asset),location.href).href,"Link")}><Link2/>Copy link</button>
        <button onClick={()=>void copy(file.path,"Path")}><Clipboard/>Copy path</button>
        {!fixed && <button onClick={()=>start("move")}><FolderInput/>Move or rename</button>}
        <button onClick={()=>start("copy")}><Copy/>Duplicate file</button>
        {!fixed && <button onClick={()=>start("trash")}><Trash2/>Move to Trash</button>}
        {fixed && <small>This file has a fixed location in the workspace.</small>}
      </div>}
      {action==="list" && <div className={s.changes}>
        {deleted.isError ? <p role="alert">Couldn’t load Trash.</p> : deleted.isPending ? "Loading…" :
          !deleted.data.length ? "Trash is empty." : deleted.data.slice(0,50).map(row=>
            <button key={row.asset} onClick={()=>start("restore",row)}>{row.path}
              <small>Deleted {new Date(row.saved).toLocaleString()}</small></button>)}
      </div>}
      {action==="trash" && <p>You can restore this file from the folder’s Trash.</p>}
      {["move","restore","copy"].includes(action) && <label>Path within this folder
        <input value={target} onChange={event=>name(event.target.value)} maxLength={512}/>
        <small>Use / to place the file in a subfolder.</small>
      </label>}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      <footer>
        {action==="list" && offset>0 && <button onClick={()=>page(offset-50)}>Newer</button>}
        {action==="list" && (deleted.data?.length ?? 0)>50 && <button onClick={()=>page(offset+50)}>Older</button>}
        <button disabled={busy} onClick={()=>dialog.current?.close()}>{action==="list" || action==="menu"?"Close":"Cancel"}</button>
        {action!=="list" && action!=="menu" && <button className={s.primary}
          disabled={busy || !ready || !target || (target===file?.path && action!=="trash")} onClick={()=>void submit()}>{title}</button>}
      </footer>
    </dialog>,document.body)}
  </>;
}
