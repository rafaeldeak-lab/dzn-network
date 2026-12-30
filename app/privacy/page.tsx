import type { Metadata } from "next";
import { PolicyPage, PolicySection } from "@/components/site/policy-page";
import { DZN_SUPPORT_EMAIL, DZN_SUPPORT_EMAIL_HREF } from "@/lib/support";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy | DZN Network",
  description: "How DZN Network handles account, server, gameplay, profile, community, and billing information.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <PolicyPage eyebrow="DZN Network policies" title="Privacy Policy" updated="29 December 2026">
      <PolicySection title="Who is responsible for your data">
        <p>The data controller is the sole trader who operates DZN Network. The controller&apos;s published name and business correspondence address are listed under <Link className="font-bold text-cyan-200 underline underline-offset-4" href="/terms#seller">seller details in the Terms of Service</Link>. Privacy questions and rights requests can be sent to <a className="font-bold text-cyan-200 underline underline-offset-4" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a>.</p>
      </PolicySection>

      <PolicySection title="Information DZN handles">
        <p>The private Xbox pilot compares a verified Discord Xbox gamertag with one test server. An encrypted cookie keeps that comparison available in the same session for 30 minutes. It does not change your main account or grant rewards.</p>
        <p>Fair Play checks your PlayStation connection with your consent through Discord. DZN keeps a keyed identifier, the online name, check date and game link. The connection list and verification token are discarded. To spot repeated sign-ups and awards, DZN compares a daily keyed network code. It is cleared on the next sign-in sweep after 24 hours. A shared network alone never blocks play.</p>
        <p>Repeated account changes or rapid kills against one opponent can pause competitive rewards for human review. The platform owner can review private reports, appeals, recovery requests and award records. You can request a review or correct a link in <a className="text-cyan-200 underline" href="/player/fair-play">Fair Play</a>. Never submit a password or access token.</p>
        <p>For paid supply crates, we use Cloudflare’s estimate of your country and, where needed, region to determine availability and whether you see random or fixed contents. We record your age and eligibility declaration, purchase terms, odds or fixed contents, delivery consent and the allocated editions with your order. We use those records to deliver items, enforce purchase limits, resolve disputes and prevent repeat drops. This check does not ask for a birth date or identity document. Stripe handles card details.</p>
        <p>DZN may handle Discord account identifiers and profile details used for sign-in, relevant Discord community membership data, linked-server and Nitrado service information, imported DayZ ADM gameplay facts, server and player statistics, reviews, reports, notifications, profile preferences, and records needed to secure and support the service.</p>
        <p>For paid owner plans, Stripe handles payment-card information. DZN receives limited customer, Checkout, subscription, invoice, payment-status, and webhook identifiers needed to verify access, prevent duplicate fulfilment, support recovery, and keep an audit trail. DZN does not store full card numbers or card security codes.</p>
        <p>Cloudflare and DZN may process technical request information such as IP address, browser details, timestamps, and security signals to deliver and protect the service.</p>
      </PolicySection>

      <PolicySection title="How information is used">
        <p>Information is used to authenticate accounts, connect authorised servers, import and display stats, operate private and public profile choices, provide community features, prevent fraud and abuse, deliver account notices, provide support, fulfil owner subscriptions, and comply with legal obligations. DZN relies, as applicable, on steps requested before a contract and performance of a contract, legitimate interests in platform security and abuse prevention, legal obligations for required records, and consent where an optional feature asks for it. Where DZN relies on legitimate interests, you can object by contacting DZN.</p>
        <p>Subscription status does not alter competitive formulas, player rank, scoring, reviews, XP, badges, awards, Server Wars, CTF outcomes, or competitive eligibility.</p>
      </PolicySection>

      <PolicySection id="chat" title="Chat messages and reports">
        <p>If you turn on push alerts in the DZN Comms bell, we store an encrypted browser subscription, its endpoint fingerprint and mute settings for that sign-in. Your browser’s push service delivers an encrypted link when someone tags you. Lock screen alerts omit names and message text. Turn off push in the bell or sign out on that device to remove the subscription from DZN. Delivery stops when your session expires and expired records are removed during routine cleanup.</p>
        <p>Global Chat is public. Direct messages and private groups require an accepted invitation. Invitations expire after seven days. Members can forward copies elsewhere. New group members can see earlier messages still visible in the group.</p>
        <p>Before a message appears, rule-based checks normalize its case, Unicode and common character substitutions. They look for abuse, threats, spam, external links, email addresses, UK-format phone numbers and obvious passwords or tokens. The filter also checks up to two recent visible messages from the same sender within ten minutes for phrase-splitting attempts. It is not a generative-AI service. A short built-in list of greetings is translated locally into English. Please use English for other messages. The filter can make mistakes, so you can contact DZN if a harmless message or name is blocked. Certain severe threats can trigger a ten-minute posting timeout. Displayed chat names are checked too.</p>
        <p>Only the DZN platform owner can search the retained archive, including private messages and groups. We do not routinely read conversations. The search tool can technically run without a report. DZN limits human review to investigating a report and the messages needed to understand it. DZN keeps original messages, deleted messages and versions captured when reported for up to 30 days from the time the message was sent. Deleting a message removes it from the conversation, but the retained archive can remain available to the platform owner during that period. Copies already forwarded may still be visible elsewhere.</p>
        <p>Rejected message text is not stored in DZN&apos;s chat database. A keyed message digest, receipt key and decision details are retained for up to seven days to process safe retries. See <a className="font-bold text-cyan-200 underline underline-offset-4" href="/terms#chat">chat terms and reporting</a>.</p>
      </PolicySection>

      <PolicySection title="Public and private information">
        <p>Public server pages and leaderboards can display server and gameplay information. A player public profile is shown only through the saved publishing and section-visibility controls. Private account identifiers, raw award evidence, payment details, and owner-only setup information are not part of the public profile contract.</p>
      </PolicySection>

      <PolicySection title="Service providers">
        <p>DZN uses service providers needed to run the platform, including Cloudflare for hosting and security, Discord for sign-in and community connections, Nitrado for authorised server connections, and Stripe for payments and billing. Each provider also processes information under its own terms and privacy policy.</p>
      </PolicySection>

      <PolicySection title="Where providers process information">
        <p>Our providers may process information outside the UK, including in the European Economic Area and the United States. For example, Discord processes sign-in and community information in the US. Each provider describes its locations and transfer arrangements in its own terms.</p>
        <p>See the <a className="text-cyan-200 underline" href="https://www.cloudflare.com/cloudflare-customer-dpa/">Cloudflare data processing addendum</a>, <a className="text-cyan-200 underline" href="https://discord.com/privacy">Discord privacy policy</a>, <a className="text-cyan-200 underline" href="https://server.nitrado.net/en-GB/legal/privacy-policy">Nitrado privacy policy</a> and <a className="text-cyan-200 underline" href="https://stripe.com/gb/legal/dta">Stripe data transfers addendum</a>.</p>
        <p>Depending on the provider and destination, these arrangements can include UK recognition of the destination or participating organisation, or contractual safeguards such as standard clauses with the UK Addendum. To ask where your data was sent, which safeguards apply or how to obtain a copy, contact <a className="text-cyan-200 underline" href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a>.</p>
      </PolicySection>

      <PolicySection title="Cookies and similar storage">
        <p>DZN uses essential cookies and related browser storage where needed for sign-in, session security, request protection, and user-requested interface state. DZN does not sell personal data. Any future non-essential analytics or advertising use must be introduced with an appropriate notice and consent control.</p>
      </PolicySection>

      <PolicySection title="Retention and security">
        <p>DZN keeps information only for as long as reasonably needed for the service, account security, dispute handling, fraud prevention, billing and tax records, legal obligations, and the purposes described here. Account deletion removes data covered by DZN&apos;s deletion flow, but limited billing, payment, security, or legal records may need to be retained.</p>
        <p>DZN applies access controls, private no-store responses, signed provider messages, encrypted or secret-bound credentials, and audit records where appropriate. No online service can guarantee absolute security.</p>
      </PolicySection>

      <PolicySection title="Your choices and rights">
        <p>You can manage public-profile visibility in Player Profile settings, manage a paid subscription through Stripe, and request access, correction, deletion, restriction, objection, or portability where applicable. DZN may need to verify the account before completing a request.</p>
        <p>You may also have the right to complain to the UK Information Commissioner&apos;s Office or another competent data-protection authority.</p>
      </PolicySection>

      <PolicySection title="Changes">
        <p>This policy may be updated when DZN features, providers, or legal obligations change. Material changes will be presented through the website or another appropriate account notice.</p>
      </PolicySection>
    </PolicyPage>
  );
}
