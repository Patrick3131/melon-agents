import { useState } from "react";
import { scheduleExample } from "../../lib/schedules";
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
      <Button disabled={busy} title="Create a new schedule"><CalendarClock size={15} /> New schedule</Button>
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
          const request = quiet ? "Schedule this as independent work in the workspace."
            : mode === "continue" ? "Schedule this task in this chat." : "Schedule this task in a new chat.";
          await send(request + " Confirm timing and destination after saving. " + task.trim(), quiet ? undefined : mode);
          show(false);
          edit("");
          location.hash = "conversation";
        } catch { fail(true); }
        finally { setPending(false); }
      }}>
        <label>Task and timing
          <textarea required maxLength={1800} value={task} rows={4} disabled={pending}
            onChange={event => edit(event.target.value)} placeholder={scheduleExample()} />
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
