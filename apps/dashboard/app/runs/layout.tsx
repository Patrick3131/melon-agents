"use client";

import { useParams } from "next/navigation";
import Workbench from "../../components/workbench";

// Keep filters, scroll position and the history subscription across selections.
export default function RunsLayout({ children }: { children: React.ReactNode }) {
  const run = useParams<{ run?: string[] }>()?.run;
  if (run && run.length > 1) return children;
  return (
    <>
      <Workbench section="runs" selected={run?.[0]} />
      {children}
    </>
  );
}
