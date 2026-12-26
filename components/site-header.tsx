"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  CalendarDays,
  Crown,
  Gamepad2,
  Home,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageCircle,
  Plus,
  Server,
  ShieldCheck,
  ShoppingBag,
  Trophy,
  User,
  Wrench,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { LoginNotice } from "@/components/vault/login-streak";
import { DznPulseBell, DznPulseProvider } from "@/components/dzn-pulse/dzn-pulse-provider";
import { clearClientAuthState, logoutAndRedirect } from "@/components/onboarding/api";
import type { AuthNavigationSummary } from "@/components/onboarding/types";
import { DZN_PUBLIC_DISCORD_INVITE_URL } from "@/lib/public-discord";

type SiteHeaderActive = "network" | "player" | "games" | "leaderboards" | "servers" | "store" | "pricing" | "stats" | "events" | "community" | "dashboard";

type SiteHeaderProps = {
  active?: SiteHeaderActive;
  authenticated?: boolean;
  checkingAccount?: boolean;
  navigation?: AuthNavigationSummary | null;
  returnTo?: string;
  showLogout?: boolean;
};

type SiteHeaderAuthStateProps = Pick<SiteHeaderProps, "authenticated" | "checkingAccount" | "navigation" | "returnTo">;
type HeaderNavLink = {
  href: string;
  label: string;
  active?: SiteHeaderActive;
  icon: LucideIcon;
};
type HeaderAuthProbeState = {
  authenticated: boolean;
  navigation: AuthNavigationSummary | null;
};
type HeaderPlanTier = AuthNavigationSummary["plan_tier"];
type HeaderPrimaryAction = AuthNavigationSummary["primary_action"];
type AuthMeResponse = {
  authenticated?: boolean;
  navigation?: AuthNavigationSummary | null;
};

const logoSources = {
  webm: "/media/server-wars-logo/dzn-server-wars-logo-loop-v2.webm",
  mp4: "/media/server-wars-logo/dzn-server-wars-logo-loop-v2.mp4",
  poster: "/media/server-wars-logo/dzn-server-wars-logo-poster-v2.jpg",
};

const rootHeaderHiddenPrefixes = [
  "/games",
  "/dashboard",
  "/dzn-pulse",
  "/login",
  "/owner",
  "/seasons",
  "/setup",
  "/signup",
  "/test",
];

const loggedOutHeaderLinks: HeaderNavLink[] = [
  { href: "/", label: "Network", active: "network", icon: Home },
  { href: "/servers", label: "Servers", active: "servers", icon: Server },
  { href: "/community", label: "Chat & Help", active: "community", icon: MessageCircle },
  { href: "/store", label: "Store & Vaults", active: "store", icon: ShoppingBag },
  { href: "/pricing", label: "Pricing", active: "pricing", icon: Crown },
];

const starterHeaderLinks: HeaderNavLink[] = [
  { href: "/", label: "Network", active: "network", icon: Home },
  { href: "/player", label: "Player Hub", active: "player", icon: User },
  { href: "/games", label: "Games", active: "games", icon: Gamepad2 },
  { href: "/store", label: "Store & Vaults", active: "store", icon: ShoppingBag },
  { href: "/leaderboards", label: "Leaderboards", active: "leaderboards", icon: Trophy },
  { href: "/servers", label: "Servers", active: "servers", icon: Server },
  { href: "/events", label: "Events", active: "events", icon: CalendarDays },
  { href: "/community", label: "Chat & Help", active: "community", icon: MessageCircle },
];

const proHeaderLinks: HeaderNavLink[] = [
  { href: "/", label: "Network", active: "network", icon: Home },
  { href: "/player", label: "Player Hub", active: "player", icon: User },
  { href: "/games", label: "Games", active: "games", icon: Gamepad2 },
  { href: "/store", label: "Store & Vaults", active: "store", icon: ShoppingBag },
  { href: "/leaderboards", label: "Leaderboards", active: "leaderboards", icon: Trophy },
  { href: "/servers", label: "Servers", active: "servers", icon: Server },
  { href: "/#stats", label: "Stats", active: "stats", icon: Activity },
  { href: "/events", label: "Events", active: "events", icon: CalendarDays },
  { href: "/community", label: "Chat & Help", active: "community", icon: MessageCircle },
];

let pageHeaderAuthState: SiteHeaderAuthStateProps | null = null;
const pageHeaderAuthListeners = new Set<() => void>();

export function SiteHeaderAuthState({ authenticated, checkingAccount, navigation, returnTo }: SiteHeaderAuthStateProps) {
  useEffect(() => {
    pageHeaderAuthState = { authenticated, checkingAccount, navigation, returnTo };
    notifyPageHeaderAuthListeners();

    return () => {
      pageHeaderAuthState = null;
      notifyPageHeaderAuthListeners();
    };
  }, [authenticated, checkingAccount, navigation, returnTo]);

  return null;
}

export function SiteHeaderRoot() {
  const pathname = usePathname();
  const [authState, setAuthState] = useState(pageHeaderAuthState);

  useEffect(() => {
    const listener = () => setAuthState(pageHeaderAuthState);
    pageHeaderAuthListeners.add(listener);

    return () => {
      pageHeaderAuthListeners.delete(listener);
    };
  }, []);

  if (rootHeaderHiddenPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return null;
  }

  return (
    <SiteHeader
      active={activeFromPathname(pathname)}
      authenticated={authState?.authenticated}
      checkingAccount={authState?.checkingAccount}
      navigation={authState?.navigation}
      returnTo={authState?.returnTo ?? pathname ?? "/"}
    />
  );
}

export function SiteHeader({
  active,
  authenticated,
  checkingAccount = false,
  navigation,
  returnTo = "/",
  showLogout = true,
}: SiteHeaderProps) {
  const [fetchedAuthState, setFetchedAuthState] = useState<HeaderAuthProbeState>({ authenticated: false, navigation: null });
  const [checking, setChecking] = useState(authenticated === undefined);
  const mobileMenu = useRef<HTMLDetailsElement>(null);
  const mobileMenuSummary = useRef<HTMLElement>(null);
  const mobileLinksId = useId();
  const mobileActionsId = useId();
  const pathname = usePathname();
  const menuPathname = useRef(pathname);

  useEffect(() => {
    if (pathname !== menuPathname.current && mobileMenu.current) {
      mobileMenu.current.open = false;
    }
    menuPathname.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (authenticated !== undefined) return;

    let activeRequest = true;
    fetch("/api/auth/me", { cache: "no-store", credentials: "include" })
      .then(async (response) => {
        if (!activeRequest) return;
        if (!response.ok) {
          setFetchedAuthState({ authenticated: false, navigation: null });
          return;
        }

        const payload = await response.json().catch(() => null) as AuthMeResponse | null;
        setFetchedAuthState({
          authenticated: Boolean(payload?.authenticated),
          navigation: normalizeHeaderNavigation(payload?.navigation),
        });
      })
      .catch(() => {
        if (activeRequest) setFetchedAuthState({ authenticated: false, navigation: null });
      })
      .finally(() => {
        if (activeRequest) setChecking(false);
      });

    return () => {
      activeRequest = false;
    };
  }, [authenticated]);

  async function signOut() {
    clearClientAuthState();
    setFetchedAuthState({ authenticated: false, navigation: null });
    await logoutAndRedirect();
  }

  const authProbePending = checkingAccount || checking;
  const resolvedAuthenticated = authenticated ?? fetchedAuthState.authenticated;
  const resolvedNavigation = resolvedAuthenticated
    ? normalizeHeaderNavigation(authenticated === undefined ? fetchedAuthState.navigation : navigation)
    : null;
  const planTier = resolvedNavigation?.plan_tier ?? "free";
  const navLinks = resolvedAuthenticated ? authenticatedHeaderLinksForTier(planTier) : loggedOutHeaderLinks;
  const primaryAction = resolvedNavigation?.primary_action ?? defaultPrimaryActionForTier(planTier);
  const showAddServer = resolvedAuthenticated && (resolvedNavigation?.can_link_more_servers ?? true);
  const mobileQuickLinkOrder: SiteHeaderActive[] = resolvedAuthenticated
    ? ["network", "leaderboards", "servers", "events", "player"]
    : ["network", "servers", "community", "store", "pricing"];
  const mobileQuickLinks = mobileQuickLinkOrder
    .map((activeLink) => navLinks.find((link) => link.active === activeLink))
    .filter((link): link is HeaderNavLink => Boolean(link));

  return (
    <DznPulseProvider enableAccountDecisionPopups>
      {resolvedAuthenticated && <LoginNotice />}
      <header className="dzn-header-shell">
      <nav
        className={`dzn-header-nav ${resolvedAuthenticated ? "dzn-header-nav--authenticated" : "dzn-header-nav--logged-out"}`}
        aria-label="Main navigation"
        onKeyDown={(event) => {
          if (event.key === "Escape" && mobileMenu.current?.open && mobileMenuSummary.current?.offsetWidth) {
            mobileMenu.current.open = false;
            mobileMenuSummary.current.focus();
          }
        }}
        aria-busy={authProbePending}
        data-auth-state={resolvedAuthenticated ? "authenticated" : authProbePending ? "checking-public" : "anonymous"}
      >
        <SiteHomeLink />
        <details ref={mobileMenu} className="dzn-header-mobile-menu">
          <summary
            ref={mobileMenuSummary}
            className="dzn-header-menu-button"
            aria-controls={`${mobileLinksId} ${mobileActionsId}`}
          >
            <Menu className="dzn-header-menu-icon-open" aria-hidden="true" />
            <X className="dzn-header-menu-icon-close" aria-hidden="true" />
            Menu
          </summary>
        </details>

        <div id={mobileLinksId} className="dzn-header-links">
          {navLinks.map((link) => {
            const LinkIcon = link.icon;
            const NavLink = link.active === "stats" && pathname === "/" ? "a" : Link;
            return (
              <NavLink key={link.href} href={link.href} aria-current={active === link.active ? "page" : undefined}>
                <LinkIcon className="dzn-header-link-icon" aria-hidden="true" />
                <span>{link.label}</span>
              </NavLink>
            );
          })}
        </div>

        <div id={mobileActionsId} className="dzn-header-actions">
          {resolvedAuthenticated ? <DznPulseBell className="dzn-header-pulse-bell" /> : null}
          <a href={DZN_PUBLIC_DISCORD_INVITE_URL} target="_blank" rel="noopener noreferrer" className="dzn-header-action dzn-header-action--discord">
            <MessageCircle className="dzn-header-action-icon" aria-hidden="true" />
            <span>Discord</span>
          </a>
          {resolvedAuthenticated ? (
            <>
              <span className={`dzn-header-plan dzn-header-plan--${planTier}`} title={headerPlanTitle(resolvedNavigation)}>
                <Crown className="dzn-header-plan-icon" aria-hidden="true" />
                <span className="dzn-header-plan-copy">
                  <span>{planTier === "free" ? "Free Player" : resolvedNavigation?.plan_label ?? "Free Player"}</span>
                  <small>{headerPlanDetail(resolvedNavigation)}</small>
                </span>
              </span>
              {!checkingAccount && resolvedNavigation?.can_open_owner_console === true ? (
                <Link href="/owner" className="dzn-header-action">
                  <ShieldCheck className="dzn-header-action-icon" aria-hidden="true" />
                  <span>Owner Console</span>
                </Link>
              ) : null}
              {primaryAction.href === "/dashboard" ? null : (
                <Link href="/dashboard" className="dzn-header-action">
                  <LayoutDashboard className="dzn-header-action-icon" aria-hidden="true" />
                  <span>Dashboard</span>
                </Link>
              )}
              {showAddServer ? (
                <Link href="/setup" className="dzn-header-action dzn-header-action--primary">
                  <Plus className="dzn-header-action-icon" aria-hidden="true" />
                  <span>{planTier === "free" ? "Start Setup" : "Add Your Server"}</span>
                </Link>
              ) : null}
              <Link href={primaryAction.href} className={`dzn-header-action dzn-header-action--package dzn-header-action--package-${primaryAction.tone}`}>
                <Wrench className="dzn-header-action-icon" aria-hidden="true" />
                <span>{primaryAction.label}</span>
              </Link>
            </>
          ) : null}
          {resolvedAuthenticated && showLogout ? (
            <button type="button" onClick={signOut} className="dzn-header-action dzn-header-action--logout">
              <LogOut className="dzn-header-action-icon" aria-hidden="true" />
              <span>Logout</span>
            </button>
          ) : (
            <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`} className="dzn-header-action dzn-header-action--logout">
              <LogIn className="dzn-header-action-icon" aria-hidden="true" />
              <span>Login</span>
            </Link>
          )}
        </div>
      </nav>
      <nav className="dzn-mobile-quick-nav" aria-label="Quick navigation">
        {mobileQuickLinks.map((link) => {
          const LinkIcon = link.icon;
          return (
            <Link key={link.href} href={link.href} aria-current={active === link.active ? "page" : undefined} title={link.label}>
              <LinkIcon aria-hidden="true" />
              <span>{link.label}</span>
            </Link>
          );
        })}
      </nav>
      </header>
    </DznPulseProvider>
  );
}

export function SiteHomeLink({ className = "" }: { className?: string }) {
  return <Link href="/" className={`dzn-header-logo ${className}`.trim()} aria-label="DZN Network home">
    <span className="dzn-header-logo-frame"><HeaderLogoVideo /></span>
  </Link>;
}

function HeaderLogoVideo() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [useVideo, setUseVideo] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotionPreference = () => setUseVideo(!media.matches);

    syncMotionPreference();
    media.addEventListener("change", syncMotionPreference);

    return () => {
      media.removeEventListener("change", syncMotionPreference);
    };
  }, []);

  useEffect(() => {
    if (!useVideo) return;

    const video = videoRef.current;
    if (!video) return;

    let disposed = false;
    const clearRetry = () => {
      document.removeEventListener("click", syncVisibility, true);
      document.removeEventListener("keydown", syncVisibility, true);
    };
    const syncVisibility = () => {
      clearRetry();
      if (document.hidden) {
        video.pause();
        return;
      }

      video.play().catch((error) => {
        if (disposed || document.hidden || error.name !== "NotAllowedError") return;
        // Some mobile browsers require a gesture even for muted inline video.
        document.addEventListener("click", syncVisibility, true);
        document.addEventListener("keydown", syncVisibility, true);
      });
    };

    video.muted = true;
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    window.addEventListener("pageshow", syncVisibility);

    return () => {
      disposed = true;
      clearRetry();
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("pageshow", syncVisibility);
      video.pause();
    };
  }, [useVideo]);

  if (!useVideo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logoSources.poster}
        alt=""
        aria-hidden="true"
        className="dzn-header-logo-media dzn-header-logo-poster"
        draggable={false}
      />
    );
  }

  return (
    <video
      ref={videoRef}
      className="dzn-header-logo-media dzn-header-logo-video"
      autoPlay
      muted
      loop
      playsInline
      disablePictureInPicture
      preload="metadata"
      poster={logoSources.poster}
      aria-hidden="true"
      tabIndex={-1}
    >
      <source src={logoSources.webm} type="video/webm" />
      <source src={logoSources.mp4} type="video/mp4" />
    </video>
  );
}

function activeFromPathname(pathname: string): SiteHeaderActive | undefined {
  if (pathname === "/" || pathname.startsWith("/network")) return "network";
  if (pathname.startsWith("/games")) return "games";
  if (pathname.startsWith("/store") || pathname.startsWith("/player/cabinet")) return "store";
  if (pathname.startsWith("/player")) return "player";
  if (pathname.startsWith("/leaderboards")) return "leaderboards";
  if (pathname.startsWith("/servers")) return "servers";
  if (pathname.startsWith("/events")) return "events";
  if (pathname.startsWith("/community")) return "community";
  if (pathname.startsWith("/dashboard")) return "dashboard";
  return undefined;
}

function notifyPageHeaderAuthListeners() {
  for (const listener of pageHeaderAuthListeners) {
    listener();
  }
}

function authenticatedHeaderLinksForTier(tier: HeaderPlanTier) {
  if (tier === "pro") return proHeaderLinks;
  return starterHeaderLinks;
}

function normalizeHeaderNavigation(value: unknown): AuthNavigationSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Partial<AuthNavigationSummary>;
  if (record.plan_tier !== "free" && record.plan_tier !== "starter" && record.plan_tier !== "pro") return null;
  if (!record.primary_action || typeof record.primary_action !== "object") return null;
  return record as AuthNavigationSummary;
}

function defaultPrimaryActionForTier(tier: HeaderPlanTier): HeaderPrimaryAction {
  if (tier === "pro") return { label: "Pro Tools", href: "/dashboard", tone: "pro" };
  if (tier === "starter") return { label: "Upgrade to Pro", href: "/pricing", tone: "upgrade" };
  return { label: "Owner Plans", href: "/pricing", tone: "trial" };
}

function headerPlanTitle(navigation: AuthNavigationSummary | null) {
  if (!navigation) return "DZN account plan loading";
  return `${navigation.plan_label} account - ${navigation.linked_server_count}/${navigation.linked_server_limit} server slots used`;
}

function headerPlanDetail(navigation: AuthNavigationSummary | null) {
  if (!navigation) return "Account";
  if (navigation.plan_tier === "pro") return "Pro tools";
  if (navigation.plan_tier === "starter") return navigation.plan_status.toLowerCase() === "trialing" ? "Trial access" : "Starter access";
  return "Player access";
}
