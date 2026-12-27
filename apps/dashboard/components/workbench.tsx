"use client";
import { useParams } from "next/navigation";
import Workbench from "@melon/dashboard/workbench";
import { validRoute } from "./route";
import { agentViews } from "../../../deployment/agent-views.config";

export default function HostWorkbench({ title }: { title: string }) {
  const { view = [] } = useParams<{ view?: string[] }>() ?? {};
  if (!validRoute(view)) return null;
  let selected: string | undefined;
  try { selected = view[1] && decodeURIComponent(view[1]); }
  catch { return <p role="status">Invalid address.</p>; }
  return <Workbench section={view[0] ?? ""} selected={selected}
    title={title} streamActivity views={agentViews} />;
}
