import { z } from "zod";

export const verdict = z.enum(["healthy", "confirmed broken", "unverified"]);
export const offerComparison = z.strictObject({
  referenceIndex: z.number().int().nonnegative(),
  advertisedOffer: z.string().nullable(),
  observedOffer: z.string().nullable(),
  status: verdict,
  evidence: z.string(),
  observationIds: z.array(z.string()),
});
export const issue = z.enum(["missing_page", "unavailable", "price", "offer", "other"]);
export const pageAssessment = z.strictObject({
  issue: issue.nullable().optional(),
  status: verdict,
  evidence: z.string(),
  primaryObservationId: z.string().nullable(),
  offerComparisons: z.array(offerComparison),
});

export const observation = z.object({
  id: z.string(),
  tool: z.string(),
  observedAt: z.string(),
  input: z.json(),
  result: z.json(),
  requestedUrl: z.string().optional(),
  finalUrl: z.string().nullable().optional(),
  screenshotUrl: z.string().optional(),
});
