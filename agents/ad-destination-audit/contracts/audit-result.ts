import { z } from "zod";
import { destination } from "./input";
import { finding } from "./finding";
import { adReference, coverage } from "./discovery";

export const retryDestination = destination.extend({
  domain: z.string().optional(),
  references: z.array(adReference).optional(),
});
export const failedReview = retryDestination.extend({ reason: z.string().optional() });

export const auditResult = z.object({
  failedReviews: z.array(failedReview).optional(),
  coverage: z.array(coverage).optional(),
  advertisers: z.array(
    z.object({ advertiser: z.string(), findings: z.array(finding) }),
  ),
});
