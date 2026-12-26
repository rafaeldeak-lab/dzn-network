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
    <PolicyPage eyebrow="DZN Network policies" title="Terms of Service" updated="26 December 2026">
      <PolicySection title="About DZN">
        <p>DZN Network is a UK-operated online platform for DayZ players, communities, and server owners. These terms apply when you use the website, connect an account or server, or buy a DZN owner subscription or digital supporter item.</p>
        <p>Player access, including Discord sign-in, Player Hub, and personal profiles, is free. Starter and Pro are optional subscriptions for server-owner tools and presentation features.</p>
      </PolicySection>

      <PolicySection title="Digital supporter items">
        <p>Optional supporter cards and digital cosmetics are one-time purchases for display on DZN. They belong to the purchasing account and give no gameplay or competitive advantage.</p>
        <p>We deliver digital items to the purchasing account once payment is confirmed. See <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/refunds">cancellations and refunds</Link> for information about immediate delivery and your rights.</p>
      </PolicySection>

      <PolicySection id="supply-crates" title="Terms of sale for supply crates">
        <p>You must be at least 18 and authorised to use the payment method. The purchase must be allowed both where you live and where you are when you buy. Regional and payment restrictions apply.</p>
        <p>Each crate is a one-time purchase in pounds sterling. Local prices are estimates. Your bank may apply its own exchange rate and fees. These limits apply per account for this series.</p>
        <ul className="space-y-1 border-l-2 border-violet-300/50 pl-4">
          <li><strong className="text-white">Origin</strong> · <PriceCopy>£1 per crate · Up to 24 crates (£24)</PriceCopy></li>
          <li><strong className="text-white">Elite</strong> · <PriceCopy>£2 per crate · Up to 24 crates (£48)</PriceCopy></li>
          <li><strong className="text-white">Mythic</strong> · <PriceCopy>£3 per crate · Up to 18 crates (£54)</PriceCopy></li>
        </ul>
        <p><PriceCopy>The combined limit is £126. Refunds do not reset these limits. The purchase limits prevent completing a tier through paid crates alone. You are never guaranteed a particular random reward.</PriceCopy></p>
        <CurrencyNote />
        <p><strong className="text-white">Random crates.</strong> Each crate delivers three different editions from the selected tier. A random Mythic crate has a 50% chance of including a fourth edition at no extra cost. The Vault shows the chance per edition before checkout. Your gallery shows only your unlocked rewards.</p>
        <p>Each remaining edition has the same chance of appearing. For Origin and Elite, divide 3 by the number left. For Mythic, divide 3.5 by the number left to include the bonus chance. The initial chance for a specific edition is 0.93% in Origin or Elite and 1.08% in Mythic, rounded to two decimal places. Each tier has one signature calling card with the same odds as any other edition. The chance shown in the Vault updates as you collect rewards.</p>
        <p><strong className="text-white">Fixed crates.</strong> In Belgium, Brazil and mainland China you see exactly which editions you will receive before payment. Each crate includes three editions. Every second fixed Mythic crate includes a fourth at no extra cost. Random Mythic purchases do not count towards that sequence.</p>
        <p><strong className="text-white">Editions and ownership.</strong> Each tier covers nine categories, including headgear, vests and armbands. Different finishes of a design count as separate editions. Delivered editions never repeat in either format within this series, even after a refund. Daily free crates use a separate pool.</p>
        <p>These cosmetics belong to your DZN profile and give no gameplay advantage. You cannot trade, transfer, sell or redeem them for money. Opening or replaying a crate shows the original allocation and never rerolls the rewards.</p>
        <p>Check the price and the contents or odds before you buy. At Stripe Checkout you confirm your eligibility, request immediate digital delivery and acknowledge the effect on your cancellation rights. Read <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/refunds#supply-crates">supply crate cancellations and refunds</Link> before paying.</p>
      </PolicySection>

      <PolicySection id="seller" title="Seller details">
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
        <p>You must use an account you are authorised to control, provide accurate setup information, and avoid abuse, fraud, harassment, unauthorised access, service disruption, or attempts to manipulate stats and competition systems. In DZN Comms, chat in English, do not post abuse, hate, threats, sexual harassment, spam, external links, email addresses, phone numbers, passwords or access tokens, and do not use chat display names to evade these rules. Everyday mild wording such as “damn” is allowed. DZN may restrict or remove access needed to protect users, the service, or comply with law.</p>
      </PolicySection>

      <PolicySection id="chat" title="Chat terms and privacy">
        <p><strong className="text-white">Who can read your messages?</strong> Global Chat is public. Direct messages and private groups require an accepted invitation, which expires after seven days. Members can forward copies to other chats. New group members can read earlier messages still visible in the group.</p>
        <p><strong className="text-white">How the safety filter works.</strong> Messages and displayed chat names are checked automatically before they appear. The rule-based filter normalizes case, Unicode and common character substitutions, and checks the current message for abuse, threats, spam, external links, contact details and obvious secrets. It also checks up to two recent visible messages from the same sender within ten minutes to catch attempts to split a phrase across messages. A short built-in list of greetings is translated into English; other chat is English-only. Everyday mild wording such as “damn” is allowed. Certain severe threats trigger a ten-minute posting timeout. The filter can make mistakes; contact support if you think a message or name was blocked incorrectly.</p>
        <p><strong className="text-white">Reports and archive access.</strong> To report a visible message, open its menu and choose <strong>Report this message</strong>. Only the DZN platform owner can search the retained chat archive, including direct messages and private groups. The current archive search tool does not require a report before a search; it is for safety and moderation investigations and can return related messages for context.</p>
        <p>DZN keeps original messages, deleted messages and versions captured when reported for up to 30 days from sending. A rejected message’s text is not stored in DZN’s chat database; a keyed digest, receipt key and decision details are kept for up to seven days to process safe retries. See the <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/privacy#chat">Privacy Policy</Link> for more about chat data.</p>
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
