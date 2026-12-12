import type { AdProvider } from "../config";

export class AdDiscoveryError extends Error {
  constructor(
    public readonly code:
      | "not_configured"
      | "invalid_input"
      | "not_found"
      | "ambiguous"
      | "authentication"
      | "rate_limited"
      | "provider_unavailable"
      | "invalid_response",
    message: string,
    public readonly provider: AdProvider | null = null,
    public details?: AdJson,
  ) {
    super(message);
    this.name = "AdDiscoveryError";
  }
}

export type AdJson =
  string | number | boolean | null | AdJson[] | { [key: string]: AdJson };

export interface AdCreativePart {
  headline?: string;
  body?: string;
  description?: string;
  caption?: string;
  cta?: string;
  ctaType?: string;
  landingUrl?: string;
  offer?: AdJson;
}
export interface AdCreative {
  adId: string;
  advertiser: string;
  active: boolean | null;
  ad: AdCreativePart;
  cards: AdCreativePart[];
  templateFields?: string[];
  representativeCardIndex?: number;
}

export interface DiscoveredDestination {
  advertiser: string;
  ad: string;
  url: string;
  adId: string;
  cardIndex: number | null;
  active?: boolean | null;
  creative?: { ad: AdCreativePart; card?: AdCreativePart };
}
export interface AdDiscovery {
  provider: AdProvider;
  observedAt: string;
  destinations: DiscoveredDestination[];
  creatives?: AdCreative[];
  coverage: {
    adsReturned: number;
    adsWithoutDestination: number;
    missingCardUrls: number;
    truncated: boolean;
    partial: boolean;
    complete: boolean | null;
    reasons: string[];
  };
  receiptId: string | null;
  pages?: AdLookupPage[];
}

export interface AdLookupPage {
  tool: string;
  input: Record<string, unknown>;
  status: "ok" | "partial" | "error";
  receiptId?: string;
  reason?: string;
  errorCode?: string;
  adsReturned?: number;
  nextRequest?: Record<string, unknown>;
  restartRequest?: Record<string, unknown>;
}

export interface ModelAdTool<Result = AdJson> {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: Record<string, unknown>): Promise<Result>;
}

export interface AdLookupOptions {
  signal?: AbortSignal;
}
