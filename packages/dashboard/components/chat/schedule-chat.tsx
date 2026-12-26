import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "../ui/dialog";
import { Button } from "../ui/button";
import styles from "./schedule-chat.module.css";

export function ScheduleChat({ workspace, destination, send, busy }: {
  workspace?: string;
  destination?: "Dashboard" | "Slack DM" | "new";
  send: (text: string, mode?: "continue" | "new") => Promise<void>;
  busy: boolean;
}) {
  const [open, show] = useState(false);
  const [mode, choose] = useState<"continue" | "new">(destination === "new" ? "new" : "continue");
  const [quiet, independently] = useState(!!workspace);
  const [task, edit] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, fail] = useState(false);
  return <Dialog open={open} onOpenChange={show}>
    <DialogTrigger asChild>
      <Button disabled={busy} title="Schedule work"><CalendarClock size={15} /> Schedule</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogTitle>Schedule work</DialogTitle>
      <DialogDescription>Describe the task and when to run it. The agent will confirm the schedule in this chat.</DialogDescription>
      <form className={styles.form} onSubmit={async event => {
        event.preventDefault();
        if (!task.trim() || pending) return;
        setPending(true);
        fail(false);
        try {
          if (quiet) await send("Use workspace_schedule to schedule this as independent workspace work. Confirm timing and destination after saving. " + task.trim());
          else await send("Schedule this task with mode " + mode + ". Confirm timing and destination after saving. " + task.trim(), mode);
          show(false);
          edit("");
          location.hash = "conversation";
        } catch { fail(true); }
        finally { setPending(false); }
      }}>
        <label>Task and timing
          <textarea required maxLength={1800} value={task} rows={4} disabled={pending}
            onChange={event => edit(event.target.value)} placeholder="Every Monday at 09:00 Berlin time, review the open questions." />
        </label>
        <fieldset disabled={pending}>
          {workspace && <label><input type="radio" name="mode" checked={quiet}
            onChange={() => independently(true)} /> Work independently · {workspace}</label>}
          {destination && <><label><input type="radio" name="mode" checked={!quiet && mode === "continue"} disabled={destination === "new"}
            onChange={() => { independently(false); choose("continue"); }} /> Continue this chat</label>
          <label><input type="radio" name="mode" checked={!quiet && mode === "new"} onChange={() => { independently(false); choose("new"); }} /> Start a new chat</label></> }
        </fieldset>
        <p>{!quiet && destination === "new" && "Only dashboard chats and the owner’s Slack DM can resume. "}
          {quiet ? "Each run starts a new workspace session. No Slack message or automatic handoff." : mode === "continue" && destination === "Dashboard" ? "Replies stay in this dashboard chat." :
            mode === "continue" ? "Replies go to this Slack DM thread." : "Each run opens a new chat. Reports go to the owner’s private Slack DM."}</p>
        {failed && <p role="alert">Couldn’t send the request. Try again.</p>}
        <Button type="submit" variant="primary" disabled={pending || busy || !task.trim()}>Send scheduling request</Button>
      </form>
    </DialogContent>
  </Dialog>;
}
