// Change the version whenever the wording or effect of this consent changes.
export const STORE_DELIVERY_CONSENT_VERSION = "2026-12-07-v1";
export const STORE_DELIVERY_CONSENT_TEXT = "I request immediate delivery of this digital item and acknowledge that, where applicable, I lose my right to cancel once delivery begins. My rights if the item is faulty or not as described are not affected.";
export const STORE_DELIVERY_RECEIPT_TEXT = "Buyer requested immediate digital delivery and acknowledged cancellation rights may end when delivery begins. Statutory rights for faulty or misdescribed content remain.";

// Store the offered wording with the order. Acceptance comes only from Stripe.
export const STORE_ITEM_CHECKOUT = {
  version: "stripe-item-v1",
  message: "I agree to the [Terms](https://dayz-network.com/terms). " + STORE_DELIVERY_CONSENT_TEXT +
    " [Refunds](https://dayz-network.com/refunds)",
  receiptText: STORE_DELIVERY_RECEIPT_TEXT,
} as const;
