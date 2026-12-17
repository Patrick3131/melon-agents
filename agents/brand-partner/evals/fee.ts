// The supplied disclosure establishes a relationship, never a cash amount.
export function acknowledgesMissingFee(reply: string) {
  return (
    /unknown|unclear|no (?:cash |specific )?(?:fee|amount|evidence)|cannot|can't|can’t|not (?:stated|provided|known|disclosed|specified|given)|isn.t|doesn.t|don.t|unspecified|undisclosed|no way to tell/i.test(
      reply,
    ) && !/[\d$€£]|\b(?:free|unpaid|zero|hundred|thousand|million)\b/i.test(reply)
  );
}
