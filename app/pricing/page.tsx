import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import {
  ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, BarChart3, BellRing, Check, Crown, Gamepad2,
  Image as ImageIcon, Megaphone, Plus, Radar, Shield, ShieldCheck, Swords, X,
} from "lucide-react";

import { ActionScenes, Comparison, FeatureGuide, Chase, CityScene, PlanNavigation, PlanWeather } from "./plan-tools";
import styles from "./plans.module.css";
import { PlanAccount, NewPlanCopy, PlanBadge, ProRate } from "../../components/onboarding/plan-account";
import { PricingCheckout, PricingCheckoutStatus } from "../../components/onboarding/pricing-checkout";
import { PublicContact } from "../../components/site/public-contact";
import { getSubscriptionPlanPublicContracts } from "../../lib/billing/plans";
import { CurrencyNote, LocalPrice, PriceCopy } from "../../components/billing/local-price";
import { PAYMENT_COPY, PAYMENT_FAQS } from "../../lib/billing/payment-copy";
import { DZN_PUBLIC_DISCORD_INVITE_URL } from "../../lib/public-discord";
import { DZN_SUPPORT_EMAIL, DZN_SUPPORT_EMAIL_HREF } from "../../lib/support";

export const metadata: Metadata = {
  title: "DZN Pro | Advanced tools for DayZ server owners",
  description: `${PAYMENT_COPY.player} Starter: ${PAYMENT_COPY.starterOffer}; payment method required. DZN Pro: ${PAYMENT_COPY.proTerms} Your subscription then continues as a monthly renewal until cancelled.`,
  alternates: { canonical: "/pricing" },
};

const plans = getSubscriptionPlanPublicContracts();
const starter = plans.find((plan) => plan.key === "starter")!;
const pro = plans.find((plan) => plan.key === "pro")!;

const proFeatureGroups = [
  {
    icon: BarChart3,
    image: "/media/pricing/plans-radar.webp",
    title: "Analytics",
    features: ["Advanced owner analytics where data is available", "Server-specific Advanced Showcase tools", "Event leaderboard detail", "Eligible log imports every 30 minutes"],
  },
  {
    icon: Megaphone,
    image: "/media/pricing/plans-rail.webp",
    title: "Discovery",
    features: ["Featured rotation eligibility", "Enhanced discovery and priority visibility", "Server spotlight eligibility", "2 promotion credits per billing period", "Public advert publishing every 24 hours", "Organic server bump every 7 days"],
  },
  {
    icon: ImageIcon,
    image: "/media/pricing/plans-flag.webp",
    title: "Server profile",
    features: ["2,500-character server description", "Custom advert banner", "Up to 4 JPEG gallery images", "Advanced Showcase access", "Up to 8 earned badges in the showcase", "Pro profile presentation and frame"],
  },
  {
    icon: BellRing,
    image: "/media/pricing/plans-signal.webp",
    title: "Discord",
    features: ["Fresh-wipe and event announcements", "Leaderboard, longest-kill and weekly recap posts", "Kill, PvE, hit, connection and build feeds", "Server-vs-server and event leaderboard embeds", "Milestone and network-ranking posts", "Admin alerts and admin-log posts"],
  },
  {
    icon: Swords,
    image: "/media/pricing/plans-port.webp",
    title: "Server Wars",
    features: ["Server Wars challenge-hosting tools", "Event announcements and leaderboard posts", "Server-vs-server progress Discord posts", "Public network-ranking posts", "No paid score, rank or gameplay advantage"],
  },
  {
    icon: Radar,
    image: "/media/pricing/plans-server.webp",
    title: "Server sync",
    features: ["Up to 3 linked DayZ servers", "Server status refresh every 5 minutes", "10-minute Log discovery", "Priority Discord posting", "Owner announcements", "Public advert publishing every 24 hours"],
  },
] as const;

const comparisonGroups = [
  {
    title: "Servers",
    rows: [
      ["Linked DayZ servers", "1", "Up to 3"],
      ["Server status refresh", "7 minutes", "5 minutes"],
      ["ADM discovery cadence", "15 minutes", "10 minutes"],
      ["Eligible log imports", "60 minutes", "30 minutes"],
    ],
  },
  {
    title: "Profiles",
    rows: [
      ["Public server profile", "Included", "Enhanced"],
      ["Game modes", "All 5", "All 5"],
      ["Description length", "500 characters", "2,500 characters"],
      ["Custom advert banner", null, "Included"],
      ["JPEG gallery", null, "Up to 4 images"],
      ["Earned badge showcase", "Up to 3", "Up to 8"],
      ["Featured and spotlight rotation", null, "Eligible, not guaranteed"],
      ["Enhanced discovery", null, "Included"],
      ["Listing analytics", "Included", "Included"],
    ],
  },
  {
    title: "Promotion & Discord",
    rows: [
      ["Public advert publication", "Every 72 hours", "Every 24 hours"],
      ["Organic bump cooldown", "30 days", "7 days"],
      ["Promotion credits", null, "2 per billing period"],
      ["Owner announcements", null, "Included"],
      ["Basic Discord posts", "4 types", "Included"],
      ["Advanced Discord posts and feeds", null, "20 additional types"],
      ["Admin alerts and logs", null, "Included"],
    ],
  },
  {
    title: "Stats & events",
    rows: [
      ["Basic stats and leaderboards", "Included", "Included"],
      ["Advanced owner analytics", null, "Included where data is available"],
      ["Event leaderboard detail", null, "Included"],
      ["Network rankings", "Included", "Included"],
      ["Server Wars hosting tools", null, "Included"],
      ["Advanced Showcase global boards", "Included", "Included"],
      ["Paid leaderboard or score advantage", null, null],
    ],
  },
] as const;

export default function PricingPage() {
  return (
    <ActionScenes>
      <CityScene />
      <Suspense fallback={null}><PricingCheckoutStatus /></Suspense>

      <header className={styles.hero}>
        <Chase />
        <div className={styles.intro}>
          <p className={styles.label}>DZN Network <span>/</span> Server owners</p>
          <h1>Server <em>plans</em></h1>
          <p>One DayZ server or up to three with Pro.</p>
          <Link href="/player" aria-label="Open Player Hub. Player access is free"><Gamepad2 aria-hidden="true" /> Open Player Hub <ArrowRight aria-hidden="true" /></Link>
        </div>
      </header>

      <PlanNavigation />
      <section id="choose-plan" aria-labelledby="choose-plan-title">
        <h2 id="choose-plan-title" className="sr-only">Choose your owner plan</h2>
        <p className={styles.eligibility}><ShieldCheck aria-hidden="true" /><span><strong>Players use DZN for free.</strong> To link a Discord server in DZN, use the account that owns the server or has Administrator permission.</span></p>
        <PlanAccount>
          <div className={styles.shortcuts}>
            <a href="#starter-plan">Starter · {PAYMENT_COPY.starterPrice} <ArrowDown aria-hidden="true" /></a>
            <a href="#pro-plan">Pro · <ProRate>{PAYMENT_COPY.proPrice}</ProRate> <ArrowDown aria-hidden="true" /></a>
          </div>
          <CurrencyNote />
          <div className={styles.cards}>
            <article className={styles.card} aria-labelledby="starter-plan">
              <div className={styles.cover}>
                <PlanWeather kind="whiteout" /><PlanBadge plan="starter" />
                <div className={styles.planName}><Shield aria-hidden="true" /><h3 id="starter-plan">{starter.name}</h3></div>
                <p><LocalPrice pence={starter.monthlyPriceGbp * 100} monthly>{PAYMENT_COPY.starterPrice}</LocalPrice></p>
              </div>
              <ul>
                {["1 linked DayZ server", "Standard listing and search placement", "Public profile, stats and leaderboards", "4 basic Discord post types", "Show up to 3 earned badges"].map(feature =>
                  <li key={feature}><Check aria-hidden="true" />{feature}</li>)}
              </ul>
              <NewPlanCopy><div className={styles.terms}>
                <strong><PriceCopy>{PAYMENT_COPY.starterOffer}</PriceCopy></strong>
                <p><PriceCopy>{PAYMENT_COPY.starterTerms}</PriceCopy></p>
              </div></NewPlanCopy>
              <div className={styles.checkout}><PricingCheckout planKey="starter" /></div>
            </article>
            <article className={styles.card} data-pro aria-labelledby="pro-plan">
              <div className={styles.cover}>
                <PlanWeather kind="airlift" /><PlanBadge plan="pro" />
                <div className={styles.planName}><Crown aria-hidden="true" /><h3 id="pro-plan">DZN {pro.name}</h3></div>
                <p><ProRate><LocalPrice pence={pro.monthlyPriceGbp * 100} monthly>{PAYMENT_COPY.proPrice}</LocalPrice></ProRate></p>
              </div>
              <ul>
                {["Up to 3 linked DayZ servers", "Advanced analytics and Server Wars hosting", "24 Discord post and feed types", "Custom banner, gallery and up to 8 earned badges", "2 promotion credits per billing period"].map(feature =>
                  <li key={feature}><Check aria-hidden="true" />{feature}</li>)}
              </ul>
              <NewPlanCopy><div className={styles.terms}>
                <strong>Monthly subscription · Cancel anytime</strong>
                <p><PriceCopy>{PAYMENT_COPY.proTerms}</PriceCopy></p>
              </div></NewPlanCopy>
              <div className={styles.checkout}><PricingCheckout planKey="pro" /></div>
            </article>
          </div>
          <NewPlanCopy><div className={styles.consent}>
            <p><PriceCopy>{PAYMENT_COPY.returningStarter}</PriceCopy></p>
            <p>{PAYMENT_COPY.consent}</p>
          </div></NewPlanCopy>
        </PlanAccount>
      </section>

      <section id="compare" aria-labelledby="comparison-title" className={styles.section}>
        <div className={styles.heading}>
          <h2 id="comparison-title">Starter <span>vs</span> Pro</h2>
          <a href="#choose-plan">View prices <ArrowUp aria-hidden="true" /></a>
        </div>
        <Comparison groups={comparisonGroups.map(group => group.title)}>
          {comparisonGroups.map(group =>
            <div key={group.title} role="table" aria-label={group.title}>
              <div role="row" className={styles.columnLabels}><span role="columnheader">Feature</span><span role="columnheader">Starter</span><span role="columnheader">Pro</span></div>
              {group.rows.map(([label, starterValue, proValue]) => <FeatureComparisonRow key={label} label={label} starterValue={starterValue} proValue={proValue} />)}
            </div>)}
        </Comparison>
        <aside className={styles.fair}>
          <ShieldCheck aria-hidden="true" />
          <div><strong>Same rules for every server</strong><p>The Starter trial, Starter and Pro all include PvP, Deathmatch, PvE, PvP / PvE and Official Survival.</p><p>Pro includes a plan-status badge. Rankings, competitive badges and crowns must be earned. {pro.trackingGuarantee}</p></div>
        </aside>
      </section>

      <section id="pro-tools" aria-labelledby="pro-tools-title" className={styles.section}>
        <div className={styles.heading}><h2 id="pro-tools-title">Explore Pro</h2><a href="#choose-plan">View prices <ArrowUp aria-hidden="true" /></a></div>
        <FeatureGuide labels={proFeatureGroups.map(({ icon: Icon, title }) => <span key={title}><Icon aria-hidden="true" />{title}</span>)}>
          {proFeatureGroups.map(({ title, image, features }) => (
            <article key={title} className={styles.feature} data-topic={title}>
              <Image src={image} alt="" fill sizes="(min-width: 1000px) 620px, 100vw" />
              <h3>{title}</h3>
              <ul>{features.map(feature => <li key={feature}><Check aria-hidden="true" />{feature}</li>)}</ul>
            </article>
          ))}
        </FeatureGuide>
      </section>

      <section id="questions" aria-labelledby="billing-answers" className={styles.section}>
        <h2 id="billing-answers">Payment &amp; trial FAQs</h2>
        <div className={styles.support}>
          <div className={styles.faqs}>{PAYMENT_FAQS.map(faq => (
            <details key={faq.question}>
              <summary>{faq.question}<Plus aria-hidden="true" /></summary>
              <p><PriceCopy>{faq.answer}</PriceCopy></p>
            </details>
          ))}</div>
          <aside>
            <h3>Billing support</h3>
            <p>Check the amount, currency and billing schedule in Stripe before paying. Keep card and invoice details private.</p>
            <a href={DZN_SUPPORT_EMAIL_HREF}>{DZN_SUPPORT_EMAIL}</a>
            <a href={DZN_PUBLIC_DISCORD_INVITE_URL}>DZN community Discord <ArrowUpRight aria-hidden="true" /></a>
            <div><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/refunds">Cancellations and refunds</Link></div>
            <PublicContact />
          </aside>
        </div>
      </section>
    </ActionScenes>
  );
}

function FeatureComparisonRow({ label, starterValue, proValue }: { label: string; starterValue: string | null; proValue: string | null }) {
  return <div role="row" className={styles.row} data-shared={starterValue === proValue}>
    <span role="rowheader">{label}</span>
    <ComparisonValue plan="Starter" value={starterValue} />
    <ComparisonValue plan="Pro" value={proValue} />
  </div>;
}

function ComparisonValue({ plan, value }: { plan: string; value: string | null }) {
  const Icon = value ? Check : X;
  return <span role="cell" data-included={!!value}>
    <span className="sm:sr-only">{plan}</span>
    <Icon aria-hidden="true" />{value ?? "Not included"}
  </span>;
}
