# Paid cosmetic crates

**Release scope** — DZN's owner requested international sales of account-bound cosmetics and reports prior telephone approval. The separate written review was still pending at release preparation. This is not independent verification or a determination of eligibility in every jurisdiction. Keep correspondence and private account details out of the repository.

## Terms for review

Each tier has 36 designs in nine finishes across nine equally sized categories. The pool has 324 editions per tier, 972 total. One of the calling card finishes per tier is a signature card with unique animation and identical odds to any other edition. Earlier IDs, finish indices and sealed allocations are preserved. New offers use v2 identifiers so stale v1 views must refresh. The gallery is drawn from active grants only. For fixed markets the exact contents are still displayed separately before purchase. Each finish is a distinct account-bound edition. Random crates grant three different editions from the selected tier. Each random Mythic has an independent 50% chance of adding a fourth. No trading, transfers, cash-out, gameplay effects or competitive rewards. Opening history shows existing rewards without creating a purchase.

| Tier | Single charge | Initial chance per edition in random format | Account limit per series | Maximum spend |
| --- | ---: | ---: | ---: | ---: |
| Origin | £1 | 3/324 | 24 | £24 |
| Elite | £2 | 3/324 | 24 | £48 |
| Mythic | £3 | 3.5/324 | 18 | £54 |

The combined series limit is £126. Every tier has more editions than its order limit can deliver. The denominator decreases with each delivery. Refunds reverse ownership but do not return delivered editions to the pool or restore the series limit. The free daily pool is separate.

## International offers

- Use the canonical production host and trusted Cloudflare connection metadata. Checkout is available internationally at the same GBP prices, subject to local and payment restrictions. A declaration of age (18+), local eligibility and payment authority is required. Card authentication does not verify age or residence.
- For Belgium, Brazil and mainland China the store sells only fixed packs in catalogue order, skipping all previously delivered editions. The customer sees the exact three items and, on every second fixed Mythic, the exact fourth item before paying. There is no random selection or chance bonus on this path. The server independently builds and binds that exact list to the order. Both formats share the same series limits, prices, entitlement history and refund exclusions.
- Unknown locations, Cuba, Iran, North Korea, Syria and restricted regions have preview access only. Require region data in Ukraine to distinguish Crimea, Sevastopol, Donetsk and Luhansk. Network location is an estimate. The [payment provider's restrictions](https://stripe.com/gb/legal/restricted-businesses) and any additional account checks still apply.
- Revisit the market rules when provider requirements or local rules change. References include the [European Commission's overview](https://commission.europa.eu/document/download/59e648ac-aa19-489d-a3a7-0e8a5ded6d91_en#page=161), [Brazil’s ECA Digital guidance](https://www.gov.br/mdh/pt-br/navegue-por-temas/crianca-e-adolescente/publicacoes/eca_digital___perguntas_e_respostas_v5.pdf#page=8) and [China's published notice on random items](https://www.mct.gov.cn/whzx/ggtz/201612/t20161205_695627.htm).

## Hosted crate checkout

Buy with Stripe goes directly to hosted Checkout. DZN displays the offer in the Vault and keeps the full policies in [Terms of sale](/app/terms/page.tsx) and [Cancellations and refunds](/app/refunds/page.tsx). The offer identifier binds the price, tier, pool and odds or fixed contents. It does not record buyer agreement.

Keep the public terms URL configured for Stripe Checkout. New crate sessions require a confirmation on Stripe covering eligibility, authority to pay and immediate delivery. A pending order stores the version and wording only. The verified paid completion records acceptance in the event summary. A missing confirmation requires manual review and a dispute outcome cannot replace it. Older sessions retain their original consent records.

## Release and pause

1. Existing prices and publications are reused. New publication requires a separate selection in the authenticated owner Store, the international release identifier, the production origin and matching live checkout, seller, webhook and Vault settings. An active test checkout flag blocks live crate publication. Test prices cannot be used for live sales.
2. Recheck location, eligibility and offer on both start and resume. Incompatible pending sessions must expire before a fresh order. Do not invalidate fulfilled orders or block reconciliation of previously issued sessions.
3. Check terms, amounts, exact odds and remaining inventory against a private Vault. The isolated commerce tests exercise publication, blocked regions, retry, stale offers, missing hosted confirmation, late payments, refund exclusions, duplicate protection and delivery while paused. Never run a real charge as a smoke test.
4. For a provider objection or operational incident, set DZN_CRATE_LIVE_CHECKOUT_PAUSED to true in the production Pages environment and deploy. This suppresses offers and blocks new and resumed crate orders. Separately expire outstanding hosted payment sessions if required. Preserve signed webhook processing, outstanding order reconciliation, history, receipts and issued entitlements. Fixed-price sales and the daily pool remain independent.
