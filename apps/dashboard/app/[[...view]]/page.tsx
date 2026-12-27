import { validRoute } from "../../components/route";
import { notFound } from "next/navigation";

export default async function Page({ params }: { params: Promise<{ view?: string[] }> }) {
  const { view = [] } = await params;
  if (!validRoute(view)) notFound();
  return null;
}
