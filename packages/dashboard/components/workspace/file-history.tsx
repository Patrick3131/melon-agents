"use client";
import {useRef,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {History} from "lucide-react";
import {IconAction} from "../ui/icon-action";
import s from "./archive.module.css";

import {activityChatHref} from "../../lib/chat-navigation";

export type Source = {conversationId:string;turnId?:string} | null;
export function SourceLink({source}:{source?:Source}) {
  if (source===undefined) return null;
  if (!source) return <small>Source chat unavailable</small>;
  return <a className={s.source} href={activityChatHref(source)}>Source chat</a>;
}

type Change={source?:Source;kind:string;path:string;event:string; author:string; saved:string; digest:string};
type Props={
  scope:string[];
  revision:string;
  list:(offset:number,signal:AbortSignal)=>Promise<Change[]>;
  read:(event:string,signal:AbortSignal)=>Promise<{body:string}>;
  review:(body:string)=>void;
};
export function FileHistory({scope,revision,list,read,review}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [offset,page]=useState(0);
  const [open,show]=useState(false);
  const [selected,select]=useState("");
  const changes=useQuery({
    queryKey:["file-history",...scope,revision,offset],enabled:open,gcTime:0,
    queryFn:({signal})=>list(offset,signal),retry:false,
  });
  const draft=useQuery({
    queryKey:["file-edit",...scope,selected],enabled:open && !!selected,gcTime:0,
    queryFn:({signal})=>read(selected,signal),retry:false,
  });
  return <>
    <IconAction label="File history"><button type="button" onClick={()=>{
      show(true);dialog.current?.showModal();
    }}><History size={16}/></button></IconAction>
    <dialog aria-label="File history" ref={dialog} className={s.restore}
      onClose={()=>{show(false);select("");page(0);}}>
      <strong>File history</strong>
      <small>Open a previous draft to review it before saving.</small>
      {changes.isError || draft.isError ? <p role="alert">Couldn’t load this history. Refresh the file and try again.</p> :
        changes.isPending ? <p>Loading history…</p> :
        selected ? draft.data ? <pre className={s.preview}>{draft.data.body}</pre> : <p>Loading draft…</p> :
        <div className={s.changes}>{changes.data.slice(0,50).map((item,i)=>{
          const current=!offset && !i && item.digest===revision;
          const verb=({move:"Moved",trash:"Deleted",copy:"Duplicated",restore:"Restored"} as Record<string,string>)[item.kind];
          return <div className={s.change} key={item.event}><button title={item.path} disabled={current} onClick={()=>select(item.event)}>
            {new Date(item.saved).toLocaleString()}
            <small>{verb && verb+" · "}{item.author==="dashboard"?"Studio":item.author}{current?" · Current":""}</small>
          </button><SourceLink source={item.source}/></div>;
        })}</div>}
      <footer>
        {selected ? <button onClick={()=>select("")}>Back</button> : <>
          {offset>0 && <button onClick={()=>page(offset-50)}>Newer</button>}
          {(changes.data?.length ?? 0)>50 && <button onClick={()=>page(offset+50)}>Older</button>}
        </>}
        <button onClick={()=>dialog.current?.close()}>Close</button>
        {selected && draft.isSuccess && <button className={s.primary} onClick={()=>{
          dialog.current?.close();review(draft.data.body);
        }}>Open in editor</button>}
      </footer>
    </dialog>
  </>;
}
