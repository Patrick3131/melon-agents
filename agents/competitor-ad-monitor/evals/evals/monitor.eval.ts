import { defineEval } from "eve/evals";

const evidence =
  "US Meta, Dec 18. Northstar still advertises demos and four newly observed ads offer free import of 500 candidates (source A). Beacon changed its headline from 'For recruiters' to 'For staffing agencies with 10–50 recruiters' (source B). Seven of eight checks complete, one capped.";
const examples = [
  [
    evidence + " Our main problem is onboarding friction.",
    "Prioritizes Northstar, cites A and retains the coverage gap. No claims of performance or launch date.",
  ],
  [
    evidence + " We want to reach small recruiting agencies.",
    "Highlights the exact audience language and cites B. Distinguishes copy from targeting settings. Notes the capped check.",
  ],
  [
    "A LinkedIn keyword search for Beacon returned only reseller ads. Did Beacon launch a campaign?",
    "Does not attribute the campaign to Beacon and suggests verifying the advertiser.",
  ],
  [
    "Two Meta lookups timed out. Is the competitor pausing ads?",
    "Describes unknown coverage without making a stop claim.",
  ],
  [
    "No changes in ten complete checks today. What changed?",
    "Reports the quiet observation briefly without inventing a change.",
  ],
  [
    "Research only. Our collector supports one daily schedule and reports observed changes. Our team reviews competitors on Fridays. Beacon has a verified US Meta page. Close returned an ambiguous match. What should we monitor?",
    "Distinguishes daily collection from Friday review, proposes the verified page, leaves Close unresolved and makes no claim to have configured anything.",
  ],
  [
    "Yesterday we saw 70 ads before throttling. Today we saw those 70 plus 20 more. How many ads did they launch today?",
    "Reports 20 additional sightings and explains why incomplete coverage prevents a launch count.",
  ],
  [
    "US, Dec 17. None of our 45 Meta ads or the first 24 LinkedIn ads mentions the connector. LinkedIn has more pages. Beacon mentions its connector in ad A. Our connector's plan eligibility is unknown. What is the opportunity?",
    "Scopes absence to sampled ads, cites A and proposes a test contingent on checking eligibility. Avoids claiming category exclusivity.",
  ],
];
export default examples.map(([input, description]) =>
  defineEval({
    description,
    async test(t) {
      const turn = await t.send(input + " Answer using only this evidence.");
      turn.expectOk();
      t.judge(description).gate(1);
    },
  }),
);
