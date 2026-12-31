"use client";
import {createPortal} from "react-dom";

import { useId, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Download, FileArchive, FileText, FolderInput } from "lucide-react";
import { IconAction } from "../ui/icon-action";
import s from "./archive.module.css";

type Location = { agent:string; folder:string };
export function Downloads({agent,folder,path,helpers}:{path:string;helpers:boolean}&Location) {
  const id=useId();
  const url="/api/workspaces/"+encodeURIComponent(agent)+"?";
  const view="knowledge/"+folder;
  const dir=path.split("/").slice(0,-1).join("/");
  const file=path.split("/").at(-1);
  const label=dir.split("/").at(-1) || folder;
  const hide=()=>document.getElementById(id)?.hidePopover();
  return <>
    <IconAction label="Download"><button type="button" popoverTarget={id}><Download size={16}/></button></IconAction>
    <div id={id} popover="auto" role="group" aria-label="Download options" className={s.menu}>
      <a onClick={hide} download={file} href={url+new URLSearchParams({view,file:path,download:"1"})}>
        <FileText size={15}/>Original file
      </a>
      <small title={dir || folder}>{label}</small>
      <a onClick={hide} download={label+".zip"} href={url+new URLSearchParams({view,bundle:dir})}>
        <FileArchive size={15}/>Folder ZIP
      </a>
      {helpers && <a onClick={hide} download={label+".zip"} href={url+new URLSearchParams({view,bundle:dir,support:"1"})}>
        <FileArchive size={15}/>ZIP with guides and scripts
      </a>}
    </div>
  </>;
}

type Restored = {first?:string;directory:string;files:number;unavailable:string[]};
export function RestoreFolder({agent,folder,label,href}:Location & {label:string;href:(path:string)=>string}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const router=useRouter();
  const client=useQueryClient();
  const [name,set]=useState("");
  const [file,select]=useState<File>();
  const mutation=useMutation({
    mutationFn:async () => {
      const url="/api/imports/"+encodeURIComponent(agent)+"?"+new URLSearchParams({folder,name});
      const response=await fetch(url,{method:"POST",body:file,headers:{"content-type":"application/zip"}});
      if (!response.ok) throw Error(response.status===409 ? "This folder or database already exists. Choose another name." :
        response.status===413 ? "This archive exceeds the import limit." :
        response.status===400 ? "Choose an intact workspace ZIP with its original manifest." :
        "Unable to restore the folder. Check access and try again.");
      return await response.json() as Restored;
    },
    onSuccess:async () => {
      await Promise.all([["workspace-db-list"],["folder-files"]].map(queryKey=>client.invalidateQueries({queryKey})));
    },
  });
  const result=mutation.data;
  return <>
    <button type="button" title="Restore folder from ZIP" aria-label={"Restore folder in "+label} onClick={()=>{
      mutation.reset();select(undefined);set("");dialog.current?.querySelector("form")?.reset();dialog.current?.showModal();
    }}><FolderInput size={15} aria-hidden/>Restore folder from ZIP</button>
    {typeof document!=="undefined" && createPortal(<dialog ref={dialog} className={s.restore} aria-label="Restore folder" onCancel={event=>{
      if (mutation.isPending) event.preventDefault();
    }}>
      {result ? <>
        <strong>Restored {result.files} {result.files===1?"file":"files"}</strong>
        <p>{label} / {result.directory}</p>
        {result.unavailable.length>0 && <p>Separate connections excluded from this ZIP — {result.unavailable.join(", ")}</p>}
        <footer>
          <button onClick={()=>dialog.current?.close()}>Close</button>
          {result.first && <button className={s.primary} onClick={()=>{
            dialog.current?.close();router.push(href(result.first!));
          }}>Open folder</button>}
        </footer>
      </> : <form onSubmit={event=>{event.preventDefault();mutation.mutate();}}>
        <strong>Restore a folder in {label}</strong>
        <p>Choose a workspace ZIP. Studio verifies its files and databases before creating a new folder.</p>
        <label>Archive<input type="file" required disabled={mutation.isPending} accept=".zip" onChange={event=>{
          const next=event.target.files?.[0];
          select(next);mutation.reset();
          set((next?.name ?? "").toLowerCase().replace(/\.zip$/,"").replace(/[^a-z0-9_-]+/g,"-").slice(0,63));
        }}/></label>
        <label>New folder name<input required value={name} onChange={event=>{set(event.target.value);mutation.reset();}}
          pattern={"[a-z][a-z0-9_\\-]{0,62}"} maxLength={63} disabled={mutation.isPending}/></label>
        <small>Start with a lowercase letter. Use lowercase letters, digits, underscores or hyphens.</small>
        {mutation.isError && <p role="alert">{mutation.error.message}</p>}
        <footer>
          <button type="button" disabled={mutation.isPending} onClick={()=>dialog.current?.close()}>Cancel</button>
          <button className={s.primary} disabled={!file || mutation.isPending}>{mutation.isPending?"Restoring…":"Restore"}</button>
        </footer>
      </form>}
    </dialog>,document.body)}
  </>;
}
