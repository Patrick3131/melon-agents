import Workbench from "../../components/workbench";
import { notFound } from "next/navigation";
export default async function Page({
  params,
}: {
  params: Promise<{ view?: string[] }>;
}) {
  const { view = [] } = await params;
  if (view.length === 1 && view[0] === "schedules") return <Workbench section="schedules" />;
  if (view.length > 2 || (view.length && view[0] !== "agents")) notFound();
  return <Workbench section={view[0] ?? "agents"} selected={view[1]} />;
}
