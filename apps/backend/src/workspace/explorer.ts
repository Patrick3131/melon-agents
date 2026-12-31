import type { Installation, KnowledgeSource } from "@melon/agent-runtime/host";
import { openLocalFolder } from "@melon/agent-runtime/document-root";
import { directoryFor } from "./documents";

// An operator-only alias of the existing document store. Never add it to Eve's
// mounts: changing a session's source list changes its pinned working scope.
export function explorerInstallation(entry: Installation): Installation {
  const shared = entry.sharedWorkspace;
  if (!shared || shared.teamFiles || shared.document) return entry;
  const knowledge = shared.knowledge ?? [];
  if (knowledge.some(source => source.id === "working_documents")) {
    throw Error("Reserved workspace source working_documents");
  }
  const source: KnowledgeSource = {
    id: "working_documents",
    ...(knowledge.some(k => k.id === "instructions")
      ? { label:"workspace", explorer:{ parent:"instructions" } }
      : { label:entry.agent.definition.name + " documents" }),
    audience: shared.label,
    access: caller => caller.kind === "dashboard" && caller.mode === "local" ? "write" : null,
    open: () => openLocalFolder(directoryFor({
      agent: entry.agent.definition.id, audience: shared.audience,
    })),
  };
  return { ...entry, sharedWorkspace: { ...shared, knowledge: [...knowledge, source] } };
}
