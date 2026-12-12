# Example observations

The reserved advertiser domain `example.invalid` expands to three synthetic ads with reproducible landing pages. The model reviews the catalog offer. Two fresh, matching HTTP 410 responses confirm the retired page in code. The restricted preview stays unverified.

| Destination | Source observation |
| --- | --- |
| `/catalog` | HTTP 200; the Spring collection lists a Trail bag at $28 and an Add to cart action. |
| `/retired` | HTTP 410; the page says the collection was permanently removed. |
| `/restricted` | HTTP 403; the page asks the visitor to sign in to see the members preview. |

The Spring collection ad promises a Trail bag at $28. Its fixture lets the model compare the ad’s named product and price with the landing page.

[Input](input.json) · [Fixture content](pages.ts)
