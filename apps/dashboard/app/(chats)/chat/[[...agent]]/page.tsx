import { notFound } from "next/navigation";

export default async function Page({ params }: { params: Promise<{ agent?: string[] }> }) {
  if (((await params).agent?.length ?? 0) > 1) notFound();
  return null;
}
