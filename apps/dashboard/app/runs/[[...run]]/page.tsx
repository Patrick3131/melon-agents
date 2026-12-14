import { notFound } from "next/navigation";

// The shared layout renders both panes. Only the optional run ID varies.
export default async function Page({ params }: { params: Promise<{ run?: string[] }> }) {
  const { run = [] } = await params;
  if (run.length > 1) notFound();
  return null;
}
