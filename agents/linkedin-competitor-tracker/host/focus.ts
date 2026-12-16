import type { WorkspaceFiles } from "@melon/agent-runtime/host";
import { installationScope } from "../agent/lib/monitor";

export const sharedWorkspace = {
  id: "shared",
  label: "LinkedIn Tracker · Shared across authorized connections",
  audience: installationScope,
  document: {
    file: "monitoring-focus.md",
    maxLength: 4000,
    label: "Monitoring focus",
    hint: "Describe the roles, industries, topics or markets to prioritize. All participants remain available.",
  },
};

export function installationFocus(files: WorkspaceFiles, writable: boolean) {
  const { file, maxLength } = sharedWorkspace.document;
  async function read() {
    if (writable) await files.initialize({ [file]: "" });
    try {
      const { body, revision } = await files.read(file);
      return { body, revision };
    } catch (error) {
      if (writable || (error as { status?: number }).status !== 404) throw error;
      return { body: "", revision: "" };
    }
  }
  async function update(body: string, revision: string) {
    if (!writable || body.length > maxLength) throw Error("Invalid focus edit");
    return files.save({ path: file, parent: revision, body: body.trim() });
  }
  return { read, update };
}
