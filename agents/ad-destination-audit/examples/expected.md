# Example observations

The reserved advertiser domain `example.invalid` expands to three synthetic ads with reproducible landing pages. The lead agent can review the catalog offer directly or assign it to a subagent. Verify that the assessment compares both the Trail bag and its $28 price. Two fresh, matching HTTP 410 responses confirm the retired page in code. The restricted preview stays unverified.

| Destination | Source observation |
| --- | --- |
| `/catalog` | HTTP 200. The Spring collection lists a Trail bag at $28 and an Add to cart action. |
| `/retired` | HTTP 410. The page says the collection was permanently removed. |
| `/restricted` | HTTP 403. The page asks the visitor to sign in to see the members preview. |

The Spring collection ad promises a Trail bag at $28. Its fixture lets the model compare the ad’s named product and price with the landing page.

[Input](input.json) · [Fixture content](pages.ts)

In Execution, expect one lead agent. Delegation and the order of tool calls can vary. The destination totals should always show three checks and no review failures. The offline demo prints a saved report and creates no activity.
