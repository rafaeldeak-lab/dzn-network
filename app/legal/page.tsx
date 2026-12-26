import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, FileText, RotateCcw, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "Legal & Policies | DZN Network",
  description: "Read DZN Network's terms, privacy policy, and information about cancellations and refunds.",
  alternates: { canonical: "/legal" },
};

const policies = [
  {
    href: "/terms",
    title: "Terms of service",
    description: "How to use DZN, including community chat rules and safety.",
    Icon: FileText,
  },
  {
    href: "/privacy",
    title: "Privacy policy",
    description: "How DZN handles your information, chat checks, retention and privacy choices.",
    Icon: ShieldCheck,
  },
  {
    href: "/refunds",
    title: "Cancellations and refunds",
    description: "Find information about cancellations, refunds and billing support.",
    Icon: RotateCcw,
  },
];

export default function LegalPage() {
  return (
    <main className="min-h-screen bg-[#05070d] px-4 py-12 text-white sm:px-6 sm:py-20">
      <div className="mx-auto w-full max-w-5xl">
        <header className="max-w-2xl">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-violet-300">DZN Network</p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">Legal &amp; policies</h1>
          <p className="mt-5 text-base leading-7 text-zinc-400">Everything you need to know about using DZN, your privacy, and billing support, all in one place.</p>
        </header>

        <nav aria-label="Legal policies" className="mt-10 grid gap-4 md:grid-cols-3">
          {policies.map(({ href, title, description, Icon }) => (
            <Link key={href} href={href} className="group flex min-h-56 flex-col rounded-2xl border border-violet-300/15 bg-[#11101e] p-6 transition-colors hover:border-violet-400/60 hover:bg-[#181329] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-300">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300"><Icon aria-hidden="true" size={22} /></span>
              <h2 className="mt-6 text-lg font-bold">{title}</h2>
              <p className="mt-2 flex-1 text-sm leading-6 text-zinc-400">{description}</p>
              <span className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-violet-300">Read policy <ArrowRight aria-hidden="true" size={16} className="transition-transform group-hover:translate-x-1" /></span>
            </Link>
          ))}
        </nav>

        <p className="mt-10 text-sm leading-6 text-zinc-400">Looking for plan details? Visit <Link href="/pricing" className="font-bold text-violet-300 underline underline-offset-4 hover:text-violet-200">pricing</Link>.</p>
      </div>
    </main>
  );
}
