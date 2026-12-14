"use client";
import Workbench from "@melon/dashboard/workbench";
import { agentViews } from "../../../deployment/agent-views.config";
export default function HostWorkbench(props: { section: string; selected?: string }) {
  return <Workbench {...props} streamActivity pagedHistory views={agentViews} />;
}
