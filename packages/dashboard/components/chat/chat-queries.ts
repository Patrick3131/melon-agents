import { QueryClient, useQuery } from "@tanstack/react-query";
import type { InspectedConversation, Run } from "@melon/agent-contract";
import { api } from "../../lib/api";
import { refreshHistory } from "../runs/use-activity-page";

export function createChatClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        gcTime: 120_000,
        retry: (count, error) => count < 3 && transient(error),
        retryDelay: attempt => Math.min(500 * 2 ** attempt, 4000),
        refetchOnWindowFocus: "always",
      },
    },
  });
}

function transient(error: Error) {
  const status = (error as { status?: number }).status;
  return error instanceof TypeError || (status !== undefined && status >= 500);
}

// Only keep previously authorized data visible while recovering from a network failure.
export function useChatRead<T>(key: readonly unknown[], path: string, options: {
  enabled?: boolean; refetchInterval?: number | false; staleTime?: number;
} = {}) {
  const query = useQuery<T>({
    ...options,
    refetchInterval: query => query.state.error && transient(query.state.error) ? 5000 : options.refetchInterval,
    queryKey: key,
    queryFn: ({ signal }) => api<T>(path, { signal }),
  });
  const denied = query.error && !transient(query.error);
  return { ...query, data: denied ? undefined : query.data };
}

export type Transcript = Run[] | InspectedConversation;

export function useTranscript(id?: string, enabled = true) {
  const query = useQuery<Transcript>({
    queryKey: ["conversation", id],
    enabled: !!id && enabled,
    // Reopen immediately with the previous snapshot, then recheck access and missed turns.
    staleTime: 0,
    // Recover a failed snapshot even if the event stream itself stays healthy.
    refetchInterval: ({ state }) => state.error && transient(state.error) ? 5000 : false,
    queryFn: async ({ signal }) => {
      const data = await api<Transcript>("conversations/" + encodeURIComponent(id!), { signal });
      if (Array.isArray(data) && (!data.length ||
        data.some(r => (r.conversationId ?? r.id) !== id || r.agentId !== data[0].agentId)))
        throw Error("Invalid conversation");
      return data;
    },
  });
  return { ...query, data: query.error && !transient(query.error) ? undefined : query.data };
}

// Team schedules and shared data can be read under a different owner from the writer.
// Mark inactive views stale, and refresh only mounted views and relevant sidebars.
export function refreshAfterWork(client: QueryClient, agent: string) {
  refreshHistory(client, agent);
  for (const key of ["results", "schedules", "scheduled-outputs", "folder", "folder-files", "workspace-file"])
    void client.invalidateQueries({ queryKey: [key] });
}
