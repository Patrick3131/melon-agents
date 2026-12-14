import type { nativeSchema } from "../schema";

export type ResearchGroup = "web" | "youtube" | "social" | "reddit" | "ads" | "contact";
export type Observation = { url: string; title: string; excerpt: string; published?: string | null };
export type ResearchResult = {
  rows: Observation[];
  note?: string;
  next?: string;
  provider?: string;
  content?: string;
  transcript?: {
    video_id: string;
    language: string;
    language_kind: string;
    truncated: boolean;
    window_start_ms?: number | null;
    next_start_ms?: number | null;
    text: string | null;
    segments: { start_ms: number; duration_ms: number; text: string }[];
  };
};
export interface ResearchTool {
  group: ResearchGroup;
  name: string;
  description: string;
  inputSchema: ReturnType<typeof nativeSchema>;
  requiresEvidence?: boolean;
  run(input: Record<string, unknown>, signal: AbortSignal, evidence?: readonly Observation[], scope?: string, reserveCharge?: (key: string) => Promise<boolean>): Promise<ResearchResult>;
}
