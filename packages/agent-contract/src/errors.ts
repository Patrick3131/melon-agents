export class PermanentError extends Error {}

// Only these public diagnostics can be attached to a failed item. Provider
// exceptions may contain credentials, request bodies or private URLs.
export const reviewReasons = {
  legacyBudget: "The previous runtime stopped this assessment at its token limit. Retry this destination.",
  configuration: "Configure the model provider and retry the review.",
  model: "The model request failed. Check provider availability and retry.",
  submission: "The model did not submit a valid assessment. Retry the review.",
  interrupted: "The workflow finished without a saved result. Retry this destination.",
  review: "The review failed. Check the activity log and retry.",
} as const;
export type ReviewFailure = keyof typeof reviewReasons;
export class ReviewError extends Error {
  constructor(readonly reason: ReviewFailure) {
    super(reviewReasons[reason]);
  }
}
export function reviewFailure(error: unknown): ReviewFailure {
  return error instanceof ReviewError ? error.reason : "review";
}
