import Workbench from "../../components/workbench";
import { notFound } from "next/navigation";
export default async function Page({
  params,
}: {
  params: Promise<{ view?: string[] }>;
}) {
  const { view = [] } = await params;
  if (
    view.length > 2 ||
    (view.length && !["runs", "agents"].includes(view[0]))
  )
    notFound();
  return <Workbench section={view[0] ?? "agents"} selected={view[1]} />;
}
