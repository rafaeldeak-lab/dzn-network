import { CurrencyNote, PriceCopy } from "@/components/billing/local-price";
import type { Metadata } from "next";
import { PolicyPage, PolicySection } from "@/components/site/policy-page";
import Link from "next/link";
import { DZN_PUBLISHED_SELLER } from "@/lib/published-seller";
import { DZN_SUPPORT_EMAIL, DZN_SUPPORT_EMAIL_HREF } from "@/lib/support";

export const metadata: Metadata = {
  title: "Terms of Service | DZN Network",
  description: "Terms for DZN Network player access, owner subscriptions, and digital supporter items.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <PolicyPage eyebrow="DZN Network policies" title="Terms of Service" updated="24 December 2026">
      <PolicySection title="About DZN">
        <p>DZN Network is a UK-operated online platform for DayZ players, communities, and server owners. These terms apply when you use the website, connect an account or server, or buy a DZN owner subscription or digital supporter item.</p>
        <p>Player access, including Discord sign-in, Player Hub, and personal profiles, is free. Starter and Pro are optional subscriptions for server-owner tools and presentation features.</p>
      </PolicySection>

      <PolicySection title="Digital supporter items">
        <p>Optional supporter cards and digital cosmetics are one-time purchases for display on DZN. They belong to the purchasing account and give no gameplay or competitive advantage.</p>
        <p><PriceCopy>Paid crates are available internationally to eligible adults aged 18 or over with an authorised payment method. The purchase must be allowed where you live and where you buy it. Regional and payment restrictions apply. We charge in pounds sterling. Origin costs £1, Elite costs £2 and Mythic costs £3. Your bank may apply exchange rates or fees.</PriceCopy></p>
        <CurrencyNote />
        <p>Random crates deliver three editions to your Player Vault. Each random Mythic has a 50% chance of a fourth edition at no extra cost. You see the remaining pool and odds before checkout.</p>
        <p>In Belgium, Brazil and mainland China we offer fixed crates. You see the exact editions before payment. Each contains three editions and every second fixed Mythic includes a fourth at no extra cost. Random Mythics do not count towards that sequence.</p>
        <p>Each tier has 24 designs with three finishes each. Different finishes count separately. A delivered edition cannot appear again in either format in this series, even after a refund. No edition can be transferred, sold or redeemed for money. Opening the crate displays the original allocation and never rerolls it.</p>
        <p><PriceCopy>Per account, the series limits are 24 Origin, 24 Elite and 18 Mythic crates, a maximum of £126 across all three tiers. Refunds do not reset the limits. You may reach the Mythic limit without collecting every edition. Daily free crates have a separate reward pool.</PriceCopy></p>
        <p>When available, digital items are delivered to the purchasing account after payment is confirmed. If you ask for immediate delivery and acknowledge the effect on your cancellation right, you may lose that right once delivery begins, where applicable. Rights concerning faulty or misdescribed digital content are not affected. See <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/refunds">cancellations and refunds</Link> for help.</p>
      </PolicySection>

      <PolicySection title="Seller details">
        <p>The seller is <strong className="text-white">{DZN_PUBLISHED_SELLER.name}</strong>, an individual operating as a sole trader.</p>
        <address className="not-italic">
          {DZN_PUBLISHED_SELLER.addressLines.map((line) => <p key={line}>{line}</p>)}
          <a className="font-bold text-cyan-200 underline underline-offset-4" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a>
        </address>
      </PolicySection>

      <PolicySection title="Subscription availability">
        <p>Current plans and checkout availability are shown on the <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/pricing">pricing page</Link>. Viewing this page, signing in, or choosing a plan does not start a trial or take payment.</p>
      </PolicySection>

      <PolicySection title="Owner subscriptions">
        <p><strong className="text-white">Starter:</strong> <PriceCopy>eligible accounts pay GBP 0 for a two-day trial, then GBP 2 per month until cancelled. A payment method is required. The trial starts only after the account owner completes Stripe Checkout and DZN verifies the subscription. Starter trial eligibility is limited and a previous trial is not repeated.</PriceCopy></p>
        <p><strong className="text-white">Pro:</strong> <PriceCopy>GBP 10 is due when the account owner confirms payment in Stripe. Pro has no free trial and renews at GBP 10 per month until cancelled.</PriceCopy></p>
        <p>Stripe shows the exact plan, currency, amount, billing schedule, and any applicable tax before confirmation. Prices and completed orders are not changed retrospectively. Opening a DZN page, returning from Stripe, or seeing a success message does not itself create paid access.</p>
      </PolicySection>

      <PolicySection title="Renewal and cancellation">
        <p>Subscriptions renew monthly until cancelled. The account owner can open <strong className="text-white">Dashboard &gt; Billing &amp; Plan &gt; Manage Billing</strong> to review the subscription, update a payment method, or turn off renewal through Stripe.</p>
        <p><PriceCopy>Cancel Starter before the trial deadline shown by Stripe to avoid the first GBP 2 payment. A scheduled cancellation normally leaves access available until the end of the current trial or paid billing period. Contact DZN support if the self-service portal is unavailable or an immediate account review is needed.</PriceCopy></p>
      </PolicySection>

      <PolicySection title="Access and payment status">
        <p>DZN grants subscription access only from verified Stripe payment and subscription events. Failed, reversed, disputed, unpaid, expired, or cancelled payment states may restrict owner tools. DZN never stores full card details.</p>
        <p>Plans do not buy XP, rank, review score, event results, badges, season wins, Server Wars or CTF scoring, calling-card awards, or competitive eligibility.</p>
      </PolicySection>

      <PolicySection title="Acceptable use">
        <p>You must use an account you are authorised to control, provide accurate setup information, and avoid abuse, fraud, harassment, unauthorised access, service disruption, or attempts to manipulate stats and competition systems. DZN may restrict or remove access needed to protect users, the service, or comply with law.</p>
      </PolicySection>

      <PolicySection title="Service changes and availability">
        <p>DZN is an actively developed service. Features may change, be corrected, or be temporarily unavailable for maintenance, security, provider outages, or safety. We will not use a feature change to alter a completed billing period retrospectively.</p>
      </PolicySection>

      <PolicySection title="Consumer rights and liability">
        <p>Nothing in these terms excludes or limits rights or remedies that cannot lawfully be excluded, including applicable consumer cancellation and refund rights. The separate cancellations and refunds policy explains how to request help.</p>
        <p>To the extent permitted by law, DZN is not responsible for losses caused by third-party DayZ, Discord, Nitrado, Stripe, hosting, or network services outside DZN&apos;s reasonable control.</p>
      </PolicySection>

      <PolicySection title="Contact and governing law">
        <p>Questions, cancellation problems, and billing disputes can be sent to <a className="font-bold text-cyan-200 underline underline-offset-4" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a>. Do not send card details, passwords, tokens, or invoices in public channels.</p>
        <p>These terms are governed by the laws of England and Wales, without limiting any mandatory rights that apply where you live.</p>
      </PolicySection>
    </PolicyPage>
  );
}
