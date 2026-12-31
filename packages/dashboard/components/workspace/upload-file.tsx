"use client";
import {createPortal} from "react-dom";
import {useRef,useState} from "react";
import {useMutation,useQueryClient} from "@tanstack/react-query";
import {useRouter} from "next/navigation";
import {Upload} from "lucide-react";
import s from "./archive.module.css";

type Props={agent:string;folder:string;label:string;directory:string;href:(path:string)=>string;database?:(name:string)=>string};
const sqlite=/\.(sqlite3?|db)$/i;
export function UploadFile({agent,folder,label,directory,href,database}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [file,select]=useState<File>();
  const [path,name]=useState("");
  const db=sqlite.test(path);
  const client=useQueryClient();
  const router=useRouter();
  const mutation=useMutation({
    mutationFn:async()=>{
      if (!file) throw Error("Choose a file.");
      const url="/api/imports/"+encodeURIComponent(agent)+"?"+new URLSearchParams({folder,path});
      const result=await fetch(url,{method:"POST",body:file,headers:{"content-type":"application/octet-stream"}});
      if (!result.ok) throw Error(result.status===409?"This name is taken. Use a new path." :
        result.status===413?"Choose a file up to 256 MB." :
        result.status===400 ? db?"Use a standalone SQLite backup and a valid database path.":"Check the path and file type." :
        "Upload failed. Check folder access and try again.");
      return await result.json() as {database?:string;path?:string};
    },
    onSuccess:async result=>{
      await client.invalidateQueries({queryKey:["folder-files",agent,folder]});
      if (result.database) await client.invalidateQueries({queryKey:["workspace-db-list"]});
      dialog.current?.close();
      router.push(result.database && database ? database(result.database) : href(result.path!),{scroll:false});
    },
  });
  const busy=mutation.isPending;
  function choose(input?:File) {
    mutation.reset();select(input);
    if (!input) return name("");
    const prefix=directory ? directory+"/" : "";
    if (!sqlite.test(input.name)) return name(prefix+input.name.normalize("NFC"));
    const id=input.name.replace(sqlite,"").toLowerCase().replace(/[^a-z0-9_-]+/g,"-");
    name((prefix||"imports/")+(/^[a-z]/.test(id)?id:"db-"+id).slice(0,63)+".sqlite");
  }
  return <>
    <button type="button" aria-label={"Upload file in "+label} onClick={()=>{
      choose();dialog.current?.querySelector("form")?.reset();dialog.current?.showModal();
    }}><Upload size={15}/>Upload file</button>
    {typeof document!=="undefined" && createPortal(<dialog ref={dialog} className={s.restore}
      aria-label="Upload file" onCancel={event=>{if(busy) event.preventDefault();}}>
      <form onSubmit={event=>{event.preventDefault();mutation.mutate();}}>
        <strong>Upload to {label}</strong>
        <label>Choose or drop a file<input type="file" required disabled={busy}
          onChange={event=>choose(event.target.files?.[0])}/></label>
        <label>Path within {label}<input required value={path} disabled={busy} maxLength={512}
          onChange={event=>{name(event.target.value);mutation.reset();}}/></label>
        <small>{db ? database ?
          "Use a subfolder and a lowercase database name. Studio checks the backup before adding it to Tables." :
          "This folder does not support database imports." :
          "Use / to place the file in a subfolder. Existing files are preserved."}</small>
        {mutation.isError && <p role="alert">{mutation.error.message}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={()=>dialog.current?.close()}>Cancel</button>
          <button className={s.primary} disabled={busy || !file || !path || (db && !database)}>
            {busy?"Uploading…":db?"Import database":"Upload"}</button>
        </footer>
      </form>
    </dialog>,document.body)}
  </>;
}
