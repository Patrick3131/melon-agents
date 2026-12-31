import { Readable } from "node:stream";
import { operatorAccess } from "../../../operator";
import type { NextApiRequest, NextApiResponse } from "next";
import { backendHeaders, backendOrigin } from "@melon/dashboard/backend";

export const config = {api:{bodyParser:false}};
export default async function upload(req:NextApiRequest,res:NextApiResponse) {
  res.setHeader("Cache-Control","private, no-store");
  const {agent,folder,name}=req.query;
  const {local,sameSite}=operatorAccess(req);
  if (!local || !sameSite || req.method!=="POST" || !req.headers.origin || req.headers["content-type"]!=="application/zip" ||
    typeof agent!=="string" || !/^[a-z][a-z-]*$/.test(agent) || typeof folder!=="string" ||
    !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(folder) || typeof name!=="string" || !/^[a-z][a-z0-9_-]{0,62}$/.test(name))
    return res.status(403).json({error:"Invalid archive request"});
  const url=new URL("/api/workspaces/"+agent,backendOrigin);
  url.search=new URLSearchParams({view:"knowledge/"+folder,restoreFolder:name}).toString();
  const controller=new AbortController();
  res.once("close",()=>controller.abort());
  try {
    const options:RequestInit & {duplex:"half"}={
      method:"POST",signal:controller.signal,redirect:"error",duplex:"half",
      headers:{...backendHeaders(),origin:url.origin,"x-melon-workbench":"dashboard","content-type":"application/zip"},
      body:Readable.toWeb(req) as ReadableStream<Uint8Array>,
    };
    const response=await fetch(url,options);
    res.status(response.status).json(await response.json());
  } catch {
    if (!res.destroyed) res.status(503).json({error:"Could not restore this archive."});
  }
}
