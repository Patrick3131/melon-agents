import { CheckCircle2, CircleAlert, LoaderCircle, Wrench } from "lucide-react";
import s from "./compact-chat.module.css";

export type ToolActivity = {
  name: string;
  label: string;
  state: string;
  summary?: string;
};

export function ToolRow({ tool, summary }: { tool: ToolActivity; summary?: React.ReactNode }) {
  const done = tool.state === "completed";
  const failed = ["failed", "cancelled", "rejected"].includes(tool.state);
  const waiting = ["blocked", "approval"].includes(tool.state);
  const Icon = done ? CheckCircle2 : failed ? CircleAlert : waiting ? Wrench : LoaderCircle;
  const status = done ? "Complete" : failed ? tool.state : waiting ? "Waiting" : "Running";
  return (
    <div className={s.tool} data-state={failed ? "failed" : done ? "done" : "active"}>
      <Icon aria-hidden size={15} />
      <span>{tool.label}</span>
      <span>{done && tool.summary ? summary ?? tool.summary : status}</span>
    </div>
  );
}
