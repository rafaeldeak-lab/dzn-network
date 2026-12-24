# Paid cosmetic crates

**Release status** — The catalogue is a preview. Live publication and checkout remain disabled. DZN has requested a written eligibility decision from Stripe. Keep the support case and any identity verification data out of the repository.

## Terms for review

Each tier has 24 designs in three finishes. Each finish is a distinct account-bound edition. Crates grant three different editions from the selected tier. Mythic has an independent 50% chance of adding a fourth. No trading, transfers, cash-out, gameplay effects or competitive rewards. Opening history shows existing rewards without creating a purchase.

| Tier | Single charge | Initial chance per edition | Account limit per series | Maximum spend |
| --- | ---: | ---: | ---: | ---: |
| Origin | £1 | 3/72 | 24 | £24 |
| Elite | £2 | 3/72 | 24 | £48 |
| Mythic | £3 | 3.5/72 | 18 | £54 |

The combined series limit is £126. A full Mythic collection is not guaranteed. The denominator decreases with each delivery. Refunds reverse ownership but do not return delivered editions to the pool or restore the series limit. The free daily pool is separate.

## Before accepting money

1. Record the provider decision for these exact prices, random allocation, bonus, caps and markets. Review consumer terms, refunds, advertising and applicable age, location, parental permission and spending safeguards. Do not infer eligibility from fixed-price sales.
2. Implement approved restrictions server-side for both new and resumed orders. Deny access when required eligibility cannot be verified. Keep personal verification evidence out of checkout metadata. Update public terms and recheck the purchase journey against the approved disclosures.
3. Keep the existing test-only check until that work is complete. A live launch needs a reviewed change covering publication, checkout, storefront copy and private history, including accounts where every previous delivery has been refunded. Verify each Stripe price, currency and environment against the server catalogue.
4. Test simultaneous orders, changed odds, checkout expiry, signed webhook retries, late delivery, refunds, ownership reversal and exhaustion in an isolated environment. Confirm that public profiles expose no private transaction details. Verify fixed-price products and daily claims independently.
5. On rollback, stop new crate sales and outstanding payment links. Reconcile paid orders and preserve issued entitlements and receipts. Leave fixed-price sales and the free pool independent.
