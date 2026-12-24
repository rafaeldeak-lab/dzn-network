# Paid cosmetic crates

**Release scope** — DZN's owner reports prior telephone approval and has authorised the UK launch of these account-bound cosmetics. The separate written review was still pending at release preparation. This record does not establish independent verification of that earlier decision. Keep correspondence and private account details out of the repository.

## Terms for review

Each tier has 24 designs in three finishes. Each finish is a distinct account-bound edition. Crates grant three different editions from the selected tier. Mythic has an independent 50% chance of adding a fourth. No trading, transfers, cash-out, gameplay effects or competitive rewards. Opening history shows existing rewards without creating a purchase.

| Tier | Single charge | Initial chance per edition | Account limit per series | Maximum spend |
| --- | ---: | ---: | ---: | ---: |
| Origin | £1 | 3/72 | 24 | £24 |
| Elite | £2 | 3/72 | 24 | £48 |
| Mythic | £3 | 3.5/72 | 18 | £54 |

The combined series limit is £126. A full Mythic collection is not guaranteed. The denominator decreases with each delivery. Refunds reverse ownership but do not return delivered editions to the pool or restore the series limit. The free daily pool is separate.

## Release and pause

1. Live prices require a separate selection in the authenticated owner Store, the UK release identifier, the production origin and matching live checkout, seller, webhook and Vault settings. An active test checkout flag blocks live crate publication. Test prices cannot be used for live sales.
2. Only UK connections on dayz-network.com receive live offers. The server rechecks location and the declaration on both start and resume. Buyers must declare UK residence, age 18+ and authority to pay. This is self-declaration. The card authentication request does not independently verify age. Keep the launch limited to this market and review any provider requirements before expansion.
3. Check terms, amounts, exact odds and remaining inventory against a private Vault. The isolated commerce tests exercise publication, blocked regions, retry, stale consent, late payments, refund exclusions, duplicate protection and delivery while paused. Never run a real charge as a smoke test.
4. For a provider objection or operational incident, set DZN_CRATE_LIVE_CHECKOUT_PAUSED to true in the production Pages environment and deploy. This suppresses offers and blocks new and resumed crate orders. Separately expire outstanding hosted payment sessions if required. Preserve signed webhook processing, outstanding order reconciliation, history, receipts and issued entitlements. Fixed-price sales and the daily pool remain independent.
