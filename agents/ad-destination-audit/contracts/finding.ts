import { z } from "zod";
import { destination } from "./input";
import { adReference } from "./discovery";

import { issue, observation, pageAssessment } from "./assessment";

export const finding = destination.extend({
  landingStatus: z.enum(["reachable", "missing", "unverified"]).optional(),
  accessibility: z.enum(["bot_protection", "restricted", "rate_limited", "unavailable"]).optional(),
  issue: issue.optional(),
  status: pageAssessment.shape.status,
  offerComparisons: pageAssessment.shape.offerComparisons.optional(),
  primaryObservationId: pageAssessment.shape.primaryObservationId.optional(),
  observations: z.array(observation).optional(),
  evidence: z.string(),
  finalUrl: z.string().nullable(),
  checkedAt: z.string(),
  attempts: z.number(),
  domain: z.string().optional(),
  references: z.array(adReference).optional(),
  screenshotUrl: z.string().optional(),
  adVerification: z.enum(["active", "unverified"]).optional(),
  adCheckedAt: z.string().optional(),
});
