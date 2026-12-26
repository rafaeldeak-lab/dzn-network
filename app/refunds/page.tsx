import { CurrencyNote, PriceCopy } from "@/components/billing/local-price";
import Link from "next/link";
import type { Metadata } from "next";
import { PolicyPage, PolicySection } from "@/components/site/policy-page";
import { DZN_SUPPORT_EMAIL, DZN_SUPPORT_EMAIL_HREF } from "@/lib/support";

export const metadata: Metadata = {
  title: "Cancellations and Refunds | DZN Network",
  description: "Information on DZN subscriptions, digital purchases, cancellations and refunds.",
  alternates: { canonical: "/refunds" },
};

export default function RefundsPage() {
  return (
    <PolicyPage eyebrow="DZN Network policies" title="Cancellations and Refunds" updated="26 December 2026">
      <PolicySection title="Digital supporter items">
        <p>Supporter cards and other digital cosmetics are optional one-time purchases. If you request immediate delivery and acknowledge that you may lose the right to cancel, your cancellation right may end once delivery begins, where applicable.</p>
        <p>This does not remove your rights if digital content is faulty, not delivered, or not as described. Contact <a className="font-bold text-cyan-200 underline underline-offset-4" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a> if you need help with a purchase.</p>
      </PolicySection>

      <PolicySection id="supply-crates" title="Supply crate cancellations and refunds">
        <p>Review the price and either the current odds or the exact editions before you pay. You can leave Stripe Checkout before paying without being charged. See the <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/terms#supply-crates">terms of sale for supply crates</Link> for age and payment requirements, finishes, bonuses and account limits.</p>
        <p><strong className="text-white">Immediate delivery.</strong> Before paying, you must expressly request immediate delivery and acknowledge that, where applicable, you lose the right to cancel once delivery begins. Delivery means adding the allocated editions to your Player Vault after payment confirmation. You do not have to watch the opening animation to receive them.</p>
        <p><strong className="text-white">Refunds and reversals.</strong> A refund or reversal can remove the full allocation, including any bonus. Previously delivered editions stay out of the pool and account limits do not reset. Replaying the opening shows the same rewards.</p>
        <p>Your rights if the content is faulty, missing or not as described are unaffected. If something is wrong, contact <a className="font-bold text-cyan-200 underline underline-offset-4" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a> with the purchase details listed below. Never send card details or passwords.</p>
      </PolicySection>

      <PolicySection title="Cancel a subscription">
        <p>Open <strong className="text-white">Dashboard &gt; Billing &amp; Plan &gt; Manage Billing</strong> and use Stripe&apos;s customer portal to turn off renewal. You can do this at any time.</p>
        <p><PriceCopy>For an eligible Starter trial, cancel before the trial deadline shown by Stripe to avoid the first GBP 2 payment. Pro has no trial and its first GBP 10 payment is due when you confirm Checkout. Both plans otherwise renew monthly.</PriceCopy></p>
        <CurrencyNote />
      </PolicySection>

      <PolicySection title="When cancellation takes effect">
        <p>Turning off renewal normally keeps the subscription available until the end of its current trial or paid billing period, then prevents the next scheduled renewal. Cancellation does not automatically refund a payment already completed.</p>
        <p>If Manage Billing is unavailable, contact DZN support before the next renewal and include your DZN Discord username and Discord user ID. You may separately include the email shown on the relevant Stripe receipt. Do not send card details or passwords.</p>
      </PolicySection>

      <PolicySection title="Refund requests and billing errors">
        <p>Refund requests are reviewed individually under these terms and applicable law. DZN will correct confirmed duplicate charges or billing errors and will provide a refund where required by law. This policy does not limit statutory consumer rights.</p>
        <p>For an unauthorised payment, duplicate charge, service failure, or other billing problem, contact <a className="font-bold text-cyan-200 underline underline-offset-4" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a> promptly with your DZN Discord username and Discord user ID, the email shown on the relevant Stripe receipt, the date, amount, and a short description. Do not include full card details.</p>
        <p>Approved refunds are returned through Stripe to the original payment method. Bank processing times are outside DZN&apos;s control.</p>
      </PolicySection>

      <PolicySection title="Failed payments, disputes, and access">
        <p>A failed payment does not start a new trial or grant paid access. DZN may restrict paid owner tools until Stripe confirms recovery. A refund, reversal, or chargeback may end the related paid entitlement; free player access and fair competition results remain separate.</p>
      </PolicySection>
    </PolicyPage>
  );
}
