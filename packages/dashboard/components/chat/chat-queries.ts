import { QueryClient, useQuery } from "@tanstack/react-query";
import type { InspectedConversation, Run } from "@melon/agent-contract";
import { api } from "../../lib/api";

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

export function useTranscript(id?: string) {
  const query = useQuery<Transcript>({
    queryKey: ["conversation", id],
    enabled: !!id,
    staleTime: 0,
    gcTime: 0,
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
