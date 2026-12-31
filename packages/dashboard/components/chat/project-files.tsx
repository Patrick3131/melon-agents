"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { FileText, ArrowLeft, Download } from "lucide-react";
import { IconAction } from "../ui/icon-action";
import { MarkdownReader } from "../markdown-reader";
import { Markdown } from "../markdown";

const DataPreview = dynamic(() => import("../workspace/data-preview"));

type FileEntry = { name: string; href: string };
type Revision = { revision: string; files: FileEntry[] };

export function TextPreview({name,text,fileHref,workspaceHref}:{name:string;text:string;workspaceHref?:(path:string)=>string|undefined;fileHref?:(path:string)=>string|undefined}) {
  if (/\.(csv|json)$/i.test(name)) return <DataPreview key={name} name={name} text={text}/>;
  return /\.md$/i.test(name) ? <Markdown text={text} fileHref={fileHref} workspaceHref={workspaceHref}/> : <pre>{text}</pre>;
}

function FilePreview({ file, back }: { file: FileEntry; back: () => void }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState(false);
  const isImage = /\.png$/i.test(file.name);
  const isText = /\.(md|txt|json)$/i.test(file.name);
  useEffect(() => {
    if (!isText) return;
    const controller = new AbortController();
    fetch(file.href, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const value = await response.text();
      if (!controller.signal.aborted) setText(value);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [file.href, isText]);
  return <section className="file-preview">
    <button className="back" onClick={back}><ArrowLeft size={14}/>All files</button>
    <div className="title" data-reader-header><h2>{file.name}</h2>
      {text !== undefined && /\.md$/i.test(file.name) && <MarkdownReader name={file.name} text={text} />}
      {error || (!isText && !isImage) ?
        <a className="button" download={file.name} href={file.href}><Download size={16} aria-hidden />Download</a> :
        <IconAction label={"Download " + file.name}>
          <a download={file.name} href={file.href}><Download size={16} aria-hidden /></a>
        </IconAction>}
    </div>
    {error ? <p role="alert">Couldn’t load the preview.</p> :
      isImage ? <img src={file.href} alt={file.name} onError={() => setError(true)}/> :
      !isText ? <p>Download this file to open it.</p> :
      text === undefined ? <p role="status">Loading preview…</p> :
      <TextPreview name={file.name} text={text}/>}
  </section>;
}

export function ProjectFiles({ url, visible, settled }: { url: string; visible: boolean; settled: boolean }) {
  const [revisions, setRevisions] = useState<Revision[]>();
  const [selected, setSelected] = useState<FileEntry>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setError(false);
    fetch(url, { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error();
      const data: Revision[] = await response.json();
      if (!controller.signal.aborted) setRevisions(data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [url, visible, settled, attempt]);
  if (selected) return <FilePreview key={selected.href} file={selected} back={() => setSelected(undefined)}/>;
  return <section aria-label="Project files" className="file-panel">
    <h2>Project files</h2>
    {error && <p role="alert">Couldn’t load files. <button onClick={() => retry(attempt + 1)}>Retry</button></p>}
    {!error && !revisions && <p role="status">Loading files…</p>}
    {revisions?.length === 0 && <p>No files saved in this conversation yet.</p>}
    {revisions?.map(group => <section key={group.revision}>
      <h3>Revision {group.revision}</h3>
      <ul>{group.files.map(file => <li key={file.href}><button onClick={() => setSelected(file)}><FileText size={15}/>{file.name}</button></li>)}</ul>
    </section>)}
  </section>;
}
