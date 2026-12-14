import { useState, type ReactNode } from "react";
import { CircleAlert, Play } from "lucide-react";
import type { Run } from "@melon/agent-contract";
import { api } from "../../lib/api";
import { Button } from "../ui/button";

export function RunRecovery({ run, inspect, resumed, children }: {
  run: Run; inspect(): void; resumed(): void; children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (run.status !== "failed" && run.status !== "cancelled") return null;
  const progress = run.progress;
  const total = progress?.total ?? run.total;
  const done = progress ? progress.completed + progress.failed : run.done;
  const reason = run.error === "Step failed after its available attempts. Review Activity before retrying."
    ? "The run stopped after exhausting its retries."
    : run.error;
  async function resume() {
    setBusy(true);
    setError("");
    try {
      await api("runs/" + run.id + "/resume", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workflowId: run.workflowId }),
      });
      resumed();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : "Could not resume this run.");
    }
  }
  return (
    <div className="run-recovery">
      <CircleAlert size={18} />
      <div className="recovery-summary">
        <strong>{!progress?.discovering && done < total
          ? (total - done) + " " + (progress?.unit ?? "items") + " remaining"
          : run.status === "cancelled" ? "Run cancelled" : "Run stopped"}</strong>
        <p>
          {reason || (run.canResume ? "You can continue from saved work." : "Work stopped before the run finished.")}
          {" "}<button className="result-link" onClick={inspect}>{run.status === "failed" ? "Inspect failure" : "View activity"}</button>
        </p>
        {run.canResume && <p>Resume keeps the saved results. Provider charges may apply.</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="recovery-actions">
        {children}
        {run.canResume && <Button variant="primary" disabled={busy} onClick={resume}>
          <Play size={14} />{busy ? "Resuming…" : "Resume"}
        </Button>}
      </div>
    </div>
  );
}
