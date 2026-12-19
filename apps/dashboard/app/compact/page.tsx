import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ownerDenied, ownerMode } from "@melon/dashboard/backend";
import { CompactChat } from "@melon/dashboard/compact-chat";
import { compactChatConfig } from "../../config";

export const dynamic = "force-dynamic";
export default async function Page() {
  const config = compactChatConfig();
  if (!config || !ownerMode() || ownerDenied(await headers(), "GET"))
    notFound();
  return <CompactChat {...config} />;
}
