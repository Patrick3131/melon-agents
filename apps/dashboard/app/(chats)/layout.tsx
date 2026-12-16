"use client";

import { useParams } from "next/navigation";
import Workbench from "../../components/workbench";

// Keep the catalog, sidebar and query client mounted across agent and thread routes.
export default function ChatsLayout({ children }: { children: React.ReactNode }) {
  const params = useParams<{ agent?: string[]; id?: string }>();
  if (!params || (params.agent?.length ?? 0) > 1) return children;
  return <>
    <Workbench section={params.id ? "s" : "chat"} selected={params.id ?? params.agent?.[0]} />
    {children}
  </>;
}
