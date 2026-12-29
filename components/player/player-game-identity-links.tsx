"use client";

import { psnMessages } from "@/lib/player-link-status";
import { playerPlatform, serverForCheck, type PlayerServer } from "@/lib/player-server-platform";
import { serverModeLabel } from "@/lib/server-modes";
import { AlertTriangle, CheckCircle2, Clock3, Gamepad2, KeyRound, Loader2, Search, ShieldCheck } from "lucide-react";
import { useActiveProof } from "./use-active-proof";
import { GameLinkGuide } from "./game-link-guide";
import field from "./profile-station.module.css";
import { publicMapLabel } from "@/lib/showcase-labels";
import Link from "next/link";
import { formatPublicServerName } from "@/lib/public-display-text";
import { DZN_SUPPORT_EMAIL_HREF } from "@/lib/support";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

type IdentityLinkRow = {
  id: string;
  linked_server_id: string;
  player_profile_id: string;
  player_id: string;
  player_name: string | null;
  status: "active" | "revoked";
  verified_source: "owner_approved" | "dzn_admin_approved" | "discord_psn";
  verified_at: string | null;
  revoked_at: string | null;
  server_name: string | null;
  public_slug: string | null;
};

type IdentityClaimRow = {
  id: string;
  linked_server_id: string;
  player_profile_id: string;
  player_id: string;
  player_name: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  requested_at: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  server_name: string | null;
  public_slug: string | null;
  reviewer_name: string | null;
  proof_status?: "none" | "issued" | "verified";
  proof_expires_at?: string | null;
  discord_delivery_status?: DiscordDeliveryStatus | null;
};

type DiscordDeliveryStatus = "queued" | "processing" | "retry" | "delivered" | "failed" | "skipped";

type IdentityPayload = {
  waits?: {id:string; public_slug:string; server_name:string; expires_at:string}[] | null;
  servers: PlayerServer[] | null;
  pilotId?: string | null;
  console_name?: string | null;
  ok: true;
  source: "player_game_identity_links" | "unavailable";
  private: true;
  presentation_only: true;
  active_links: IdentityLinkRow[];
  revoked_links?: Array<{ id: string; player_name: string | null; server_name: string | null; revoked_at: string; reason: string | null; discord_delivery_status?: DiscordDeliveryStatus | null }>;
  claims: IdentityClaimRow[];
  proof_flow: {
    player_step: string;
    owner_step: string;
    match_rule: string;
  };
  boundary: string;
};

type IdentityState =
  | { status: "loading"; data: null; message: null }
  | { status: "ready"; data: IdentityPayload; message: string | null }
  | { status: "error"; data: null; message: string };

type SubmitState =
  | { status: "idle"; message: null }
  | { status: "submitting"; message: string }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

type PublicServerOption = {
  linked_server_id?: string | null;
  public_slug?: string | null;
  slug?: string | null;
  server_name?: string | null;
  name?: string | null;
  server_type?: string | null;
  map_name?: string | null;
  platform?: string | null;
  current_players?: number | null;
  max_players?: number | null;
};

type PublicServersPayload = {
  ok?: boolean;
  servers?: PublicServerOption[];
  data?: { servers?: PublicServerOption[] };
};

type ServerChoice = {
  ref: string;
  name: string;
  meta: string;
  publicSlug: string | null;
  linkedServerId: string | null;
  mode: "xbox" | "pilot" | "pc" | "standard" | "unconfirmed" | "hidden";
  ownedId?: string;
};

type ServerPickerState =
  | { status: "loading"; options: ServerChoice[] }
  | { status: "ready"; options: ServerChoice[] }
  | { status: "error"; options: ServerChoice[]; message: string };

const emptyPayload: IdentityPayload = {
  servers: null,
  ok: true,
  source: "unavailable",
  private: true,
  presentation_only: true,
  active_links: [],
  claims: [],
  proof_flow: {
    player_step: "Choose the DayZ server from the list.",
    owner_step: "A reviewer checks matches that need more evidence.",
    match_rule: "DZN checks your verified PSN against recent activity on the selected server.",
  },
  boundary:
    "Verified game links only decide which stats appear on your profile. They do not affect payment, ownership, scoring, rankings, discovery, reviews, events, XP, calling cards, Server Wars, CTF, or eligibility.",
};

export function PlayerGameIdentityLinks() {
  const [identityState, setIdentityState] = useState<IdentityState>({ status: "loading", data: null, message: null });
  const [serverPickerState, setServerPickerState] = useState<ServerPickerState>({ status: "loading", options: [] });
  const [submitState, setSubmitState] = useState<SubmitState>({ status: "idle", message: null });
  const [selectedServerRef, setSelectedServerRef] = useState("");
  const [manualServerRef, setManualServerRef] = useState("");
  const [serverSearch, setServerSearch] = useState("");
  const [declared, setDeclared] = useState("");
  const [accountState, setAccountState] = useState("checking");
  const [psnNotice, setPsnNotice] = useState("");
  const waitPanel = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/player/main-account?summary=1", { cache: "no-store", signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted) setAccountState(data?.verification === "review" ? "review" : data?.state ?? "unavailable");
        if (data?.state === "declared" && data.name && !controller.signal.aborted) {
          setDeclared(data.name);
        }
      }).catch(() => { if (!controller.signal.aborted) setAccountState("unavailable"); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let activeRequest = true;
    loadIdentityLinks()
      .then((result) => {
        if (!activeRequest) return;
        setIdentityState(result);
        const url = new URL(location.href);
        const requestedGame = url.searchParams.get("gameServer");
        const notice = url.searchParams.get("psnResult");
        if (notice) {
          if (Object.hasOwn(psnMessages, notice)) setPsnNotice(psnMessages[notice]);
          url.searchParams.delete("psnResult");
          window.history.replaceState(window.history.state, "", url);
        }
        if (requestedGame) setSelectedServerRef(requestedGame);
        else if (result.status === "ready" && result.data.waits?.length && !url.searchParams.has("serverId"))
          setSelectedServerRef(result.data.waits[0].public_slug);
        else if (result.status === "ready" && result.data.servers?.length) {
          const requested = new URL(location.href).searchParams.get("serverId");
          const server = serverForCheck(result.data.servers, requested);
          if (server) setSelectedServerRef(server.slug ?? server.id);
        }
      })
      .catch(() => {
        if (activeRequest) {
          setIdentityState({ status: "error", data: null, message: "Game stat linking is not available right now." });
        }
      });

    return () => {
      activeRequest = false;
    };
  }, []);

  useEffect(() => {
    let activeRequest = true;
    loadServerChoices()
      .then((result) => {
        if (!activeRequest) return;
        setServerPickerState(result);
      })
      .catch(() => {
        if (activeRequest) {
          setServerPickerState({ status: "error", options: [], message: "The server list could not load right now." });
        }
      });

    return () => {
      activeRequest = false;
    };
  }, []);

  const data = identityState.status === "ready" ? identityState.data : null;
  const activeLinks = data?.active_links ?? [];
  const claims = data?.claims ?? [];
  const pending = claims.filter(claim => claim.status === "pending");
  const history = claims.filter(claim => claim.status !== "pending");
  const waits = data?.waits ?? [];
  const hasRows = activeLinks.length > 0 || claims.length > 0 || waits.length > 0;
  // The scheduled server check owns completion. This read only updates an open tab.
  useEffect(() => {
    if (!data?.waits?.length || submitState.status === "submitting") return;
    let closed = false, busy = false;
    async function refresh() {
      if (document.hidden || closed || busy) return;
      busy = true;
      try {
        const next = await loadIdentityLinks();
        if (closed || next.status !== "ready" || !next.data.waits) return;
        if (data?.waits?.some(w => !next.data.waits?.some(n => n.id === w.id))) {
          setIdentityState(next);
          setSubmitState({status:"idle", message:null});
          window.dispatchEvent(new Event("dzn:game-link"));
        }
      } catch { /* Keep the saved wait visible across temporary connection loss. */ }
      finally { busy = false; }
    }
    const interval = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      closed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [data,submitState.status]);
  const serverOptions = useMemo(() => {
    if (!data?.servers) return [];
    if (!data.servers.length) return serverPickerState.options;
    const owned = data.servers.map((server): ServerChoice => ({
      ref: server.slug ?? server.id, ownedId: server.id,
      name: formatPublicServerName(server.name), meta: server.platform + " · Your server",
      publicSlug: server.slug, linkedServerId: server.id,
      mode: server.platform === "Xbox" ? server.id === data.pilotId ? "pilot" : "xbox"
        : server.platform === "PC" ? "pc" : !server.psn ? "unconfirmed" : server.slug ? "standard" : "hidden",
    }));
    // Keep other compatible public servers searchable for personal game links.
    const others = serverPickerState.options.filter(option => option.mode === "standard" &&
      data.servers?.some(server => server.psn) &&
      !owned.some(server => server.ref === option.ref || server.ownedId === option.linkedServerId));
    return [...owned, ...others];
  }, [data, serverPickerState.options]);
  const hasServerOptions = serverOptions.length > 0;
  const normalizedManualServerRef = useMemo(() => manualServerRef.trim(), [manualServerRef]);
  const matchName = data?.console_name ?? "";
  const nameMismatch = Boolean(declared && matchName && declared.trim().toLowerCase() !== matchName.toLowerCase());
  const normalizedPlayerId = (declared || matchName).trim();
  const resolvedServerRef = hasServerOptions ? selectedServerRef : normalizedManualServerRef;
  const selectedServer = useMemo(() => serverOptions.find((server) => server.ref === selectedServerRef) ?? null, [selectedServerRef, serverOptions]);
  const filteredServerOptions = useMemo(() => {
    const query = serverSearch.trim().toLowerCase();
    const options = query
      ? serverOptions.filter((server) => `${server.name} ${server.meta}`.toLowerCase().includes(query))
      : serverOptions;
    return options;
  }, [serverOptions, serverSearch]);
  const mode = selectedServer?.mode ?? (!hasServerOptions && data?.servers?.length === 0 && normalizedManualServerRef ? "standard" : "choose");
  const fairLink = selectedServer?.ownedId ? "/player/fair-play?serverId=" + encodeURIComponent(selectedServer.ownedId) : "/player/fair-play";
  const psnLink = fairLink + "#psn";
  const selectedRow = (row: IdentityLinkRow | IdentityClaimRow) => !!selectedServer && (
    (!!selectedServer.linkedServerId && selectedServer.linkedServerId === row.linked_server_id) ||
    (!!selectedServer.publicSlug && selectedServer.publicSlug === row.public_slug)
  );
  const linkedHere = activeLinks.some(selectedRow);
  const pendingHere = pending.some(selectedRow);
  const waitHere = waits.find(w => w.public_slug === resolvedServerRef);
  const checkHref = "/api/auth/discord/start?returnTo=" + encodeURIComponent("/player/fair-play?connect=psn")
    + (selectedServer ? "&gameServer=" + encodeURIComponent(selectedServer.ref) : "");
  const fixName = "/player/main-account?next=" + encodeURIComponent("/player/profile" +
    (selectedServer ? "?gameServer=" + encodeURIComponent(selectedServer.ref) : "") + "#game-account");
  const canSubmit = !!data && data.source !== "unavailable" && data.waits !== null && !waitHere && !linkedHere &&
    !["unavailable", "checking", "required", "review"].includes(accountState) && Boolean(matchName) && !nameMismatch && mode === "standard" && serverPickerState.status !== "loading" && resolvedServerRef.length > 0 && normalizedPlayerId.length > 0 && submitState.status !== "submitting";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    await submit();
  }

  async function submit(cancelId?:string) {
    setSubmitState({ status: "submitting", message: cancelId ? "Cancelling automatic link…" : "Checking for your PSN on this server…" });
    try {
      const response = await fetch("/api/player/game-identities", {
        method: "POST",
        cache: "no-store",
        credentials: "include",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify(cancelId ? {action:"cancel_wait", wait_id:cancelId} : {
          server_slug: resolvedServerRef,
          player_reference: normalizedPlayerId,
        }),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; message?: string; waiting?:boolean } | null;
      if (!response.ok || !payload?.ok) {
        setSubmitState({ status: "error", message: friendlyIdentityMessage(payload?.message ?? "This link request could not be created.") });
        return;
      }

      if (!payload.waiting) setManualServerRef("");
      setServerSearch("");
      const nextState = await loadIdentityLinks();
      if (payload.waiting) requestAnimationFrame(() => {
        const panel = waitPanel.current;
        if (!panel) return;
        panel.focus({preventScroll:true});
        const bounds = panel.getBoundingClientRect();
        if (bounds.top < 145 || bounds.bottom > innerHeight - 72)
          panel.scrollIntoView({block:"start",behavior:"instant"});
      });
      setSubmitState(payload.waiting && nextState.status === "ready" && nextState.data.waits?.length
        ? {status:"idle",message:null}
        : { status:"success", message:friendlyIdentityMessage(payload.message ?? "Request sent. A server owner or DZN admin will check it.") });
      setIdentityState(nextState);
      window.dispatchEvent(new Event("dzn:game-link"));
    } catch {
      setSubmitState({ status: "error", message: "Couldn't confirm the latest status. Refresh Game Stats before trying again." });
    }
  }

  return (
    <section aria-busy={identityState.status === "loading" || serverPickerState.status === "loading"} className={field.linkStation}>
      <div className={field.flex}>
        <h2><Gamepad2 aria-hidden="true" />{activeLinks.length ? "My Game Stats" : "Link My Game Stats"}</h2>
        <a className={field.textLink} href={fairLink}><ShieldCheck aria-hidden="true" /> Fair Play</a>
      </div>

      {data && data.source !== "unavailable" && data.servers && !linkedHere && !waitHere && accountState !== "review" &&
        mode !== "hidden" && mode !== "unconfirmed" &&
        <GameLinkGuide mode={mode} confirmed={!!matchName && !nameMismatch} pending={pendingHere} />}

      {identityState.status === "loading" ? (
        <div className="mt-5 flex items-center gap-3 rounded-md border border-white/10 bg-white/6 p-4 text-sm font-semibold text-slate-300">
          <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-cyan-100" />
          Checking your linked stats...
        </div>
      ) : null}

      {identityState.status === "error" ? (
        <IdentityNotice tone="amber" text={identityState.message} />
      ) : null}

      {data?.source === "unavailable" ? (
        <IdentityNotice tone="amber" text="Game stat linking is not available in this environment yet. Older directly linked profiles still work." />
      ) : null}

      {data && data.source !== "unavailable" ? (
        <div className={field.linkGrid} data-pending={pending.length > 0}>
          <div className={field.connections}>
            <h3>Linked game profiles <b>{activeLinks.length}</b></h3>
            {data.waits === null && <p role="alert">Couldn’t check automatic links. Refresh Game Stats to try again.</p>}
            {waits.map(w => <a key={w.id} className={field.waitRow} href={"/player/profile?gameServer="+encodeURIComponent(w.public_slug)+"#game-account"}>
              <Clock3 size={16} aria-hidden="true"/><span>{formatPublicServerName(w.server_name)} · Waiting for activity</span>
            </a>)}
            {data.revoked_links?.length ? <section aria-label="Revoked game stats links" className="border-l-2 border-rose-400 pl-3">
              <h3 className="text-sm font-bold text-white">Revoked links</h3>
              {data.revoked_links.map(link => <div key={link.id} className="border-b border-white/10 py-3 text-sm [overflow-wrap:anywhere]">
                <p className="font-bold text-rose-100">{formatPublicServerName(link.server_name)} - {link.player_name ?? "Game account"}</p>
                <p className="mt-1 text-zinc-300">{link.reason ?? "Contact DZN support for the recorded reason."}</p>
                <p className="mt-1 text-xs text-zinc-400">Revoked {formatDate(link.revoked_at)}</p>
                <PlayerDiscordDeliveryStatus status={link.discord_delivery_status} />
                <a href={DZN_SUPPORT_EMAIL_HREF} className="mt-2 inline-block font-bold text-cyan-200 underline">Contact support</a>
              </div>)}
            </section> : null}
            {hasRows ? (
              <>
                {activeLinks.map((link) => (
                  <IdentityRow
                    key={link.id}
                    title={formatPublicServerName(link.server_name)}
                    subtitle={`${link.player_name ?? "Game profile"} - ${link.player_id}`}
                    statusLabel={link.verified_source === "discord_psn" ? "PSN matched" : link.verified_source === "dzn_admin_approved" ? "DZN checked" : "Owner checked"}
                    statusTone="emerald"
                    href={link.public_slug ? `/servers/profile?slug=${encodeURIComponent(link.public_slug)}` : null}
                    meta={link.verified_at ? `Linked ${formatDate(link.verified_at)}` : "Linked"}
                  />
                ))}
              {pending.map(claim => (
                <div key={claim.id}>
                  <IdentityRow title={formatPublicServerName(claim.server_name)}
                    subtitle={claim.player_name ?? "Game profile"}
                    statusLabel={friendlyStatusLabel(claim.status)} statusTone="violet"
                    href={claim.public_slug ? `/servers/profile?slug=${encodeURIComponent(claim.public_slug)}` : null}
                    meta={claim.requested_at ? "Sent " + formatDate(claim.requested_at) : "Request recorded"} />
                  <ProofCodeRedeemer claimId={claim.id} verified={claim.proof_status === "verified"} expiry={claim.proof_status === "issued" ? claim.proof_expires_at : null} />
                </div>
              ))}
              {history.length > 0 && <details className={field.fold}>
                <summary>Request history ({history.length})</summary>
                {history.map(claim => (
                  <div key={claim.id}>
                    <IdentityRow title={formatPublicServerName(claim.server_name)}
                      subtitle={claim.player_name ?? "Game profile"}
                      statusLabel={friendlyStatusLabel(claim.status)}
                      statusTone={claim.status === "approved" ? "emerald" : claim.status === "rejected" ? "red" : "violet"}
                      href={claim.public_slug ? `/servers/profile?slug=${encodeURIComponent(claim.public_slug)}` : null}
                      meta={claim.reviewed_at ? "Checked " + formatDate(claim.reviewed_at) : claim.requested_at ? "Sent " + formatDate(claim.requested_at) : "Request recorded"} />
                    {(claim.status === "approved" || claim.status === "rejected") && <PlayerDiscordDeliveryStatus status={claim.discord_delivery_status} />}
                  </div>
                ))}
              </details>}
              </>
            ) : (
              <p>{mode === "standard" ? "A server appears here when its DayZ stats are linked." : "Choose a server to check your game account."}</p>
            )}

            <details className={field.fold}>
              <summary>How verification works</summary>
              <p>Use one main DayZ account per Discord login. Choose a server to see the checks available for its platform.</p>
              <p>{friendlyBoundary(data.boundary)}</p>
            </details>
            <a href={fairLink} className={field.textLink}>Verification, reports and appeals →</a>
          </div>

          <form onSubmit={handleSubmit} className={field.linkForm}>
            <h3>{selectedServer?.ownedId ? "Your server" : "Where do you play?"}</h3>

            {psnNotice && mode === "standard" && <p role="alert" className="mt-3 rounded-lg border border-amber-200/30 bg-amber-200/10 p-3 text-sm text-amber-100">{psnNotice}</p>}
            {!data.servers ? <p role="status" className={field.hint}>Couldn’t check your linked servers. Refresh and try again.</p> :
            serverPickerState.status === "loading" && !hasServerOptions ? <p role="status" className={field.hint}>Loading servers…</p> :
            serverOptions.length === 1 && selectedServer?.ownedId ?
              <div className="mt-3 rounded-lg border border-cyan-200/20 bg-cyan-300/5 px-3 py-3 [overflow-wrap:anywhere]">
                <strong className="block text-sm text-white">{selectedServer.name}</strong>
                <span className="text-xs font-medium text-cyan-100">{selectedServer.meta}</span>
              </div> :
            <div className="mt-4">
              <div className="flex items-center justify-between gap-3">
                <label className="block text-xs font-black uppercase text-cyan-100" htmlFor={hasServerOptions ? "game-identity-server-search" : "game-identity-server-fallback"}>
                  Choose server
                </label>
                {serverPickerState.status === "loading" ? (
                  <span className="inline-flex items-center gap-1 text-[0.68rem] font-black uppercase text-slate-400">
                    <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
                    Loading
                  </span>
                ) : null}
              </div>

              {hasServerOptions ? (
                <div className="mt-2 space-y-2">
                  <div className="relative">
                    <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                    <input
                      id="game-identity-server-search"
                      value={serverSearch}
                      onChange={(event) => {
                        setServerSearch(event.target.value);
                        setSelectedServerRef("");
                        setPsnNotice("");
                        if (submitState.status !== "submitting") setSubmitState({ status: "idle", message: null });
                      }}
                      disabled={submitState.status === "submitting"}
                      autoComplete="off"
                      className="min-h-11 w-full rounded-md border border-white/12 bg-slate-950/80 py-2 pl-9 pr-3 text-sm font-semibold text-white outline-none transition focus:border-cyan-200"
                      placeholder="Search for your server"
                    />
                  </div>
                  <div className={field.options}>
                    {filteredServerOptions.length > 0 ? (
                      filteredServerOptions.map((server) => (
                        <button
                          key={server.ref}
                          type="button"
                          aria-pressed={selectedServerRef === server.ref}
                          disabled={submitState.status === "submitting"}
                          onClick={() => {
                            setSelectedServerRef(server.ref);
                            const url = new URL(location.href);
                            setPsnNotice("");
                            url.searchParams.set("gameServer",server.ref);
                            if (server.ownedId) url.searchParams.set("serverId", server.ownedId);
                            else url.searchParams.delete("serverId");
                            window.history.replaceState(window.history.state, "", url);
                            setSubmitState({ status: "idle", message: null });
                          }}
                          className={`flex w-full items-start justify-between gap-3 rounded-md border px-3 py-2 text-left transition ${
                            selectedServerRef === server.ref
                              ? "border-cyan-200/70 bg-cyan-300/16 text-white"
                              : "border-white/10 bg-white/5 text-slate-200 hover:border-cyan-200/35 hover:bg-cyan-300/10"
                          }`}
                        >
                          <span>
                            <span className="block text-sm font-black uppercase">{server.name}</span>
                            <span className="mt-1 block text-xs font-semibold text-slate-400">{server.meta}</span>
                          </span>
                          {server.mode !== "standard" && <b className={field.chip}>{{pilot:"Private test", xbox:"In testing", pc:"Coming soon", unconfirmed:"Check service", hidden:"Private"}[server.mode]}</b>}
                          {selectedServerRef === server.ref ? <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0 text-cyan-200" /> : null}
                        </button>
                      ))
                    ) : (
                      <p className="rounded-md border border-white/10 bg-white/5 p-3 text-sm font-semibold text-slate-300">
                        No servers match that search. Clear the search and try the server&apos;s public name.
                      </p>
                    )}
                  </div>
                  {selectedServer && <span className="sr-only" role="status">Selected server — {selectedServer.name}</span>}
                </div>
              ) : (
                <div className="mt-2 space-y-2">
                  <input
                    id="game-identity-server-fallback"
                    value={manualServerRef}
                    onChange={(event) => setManualServerRef(event.target.value)}
                    autoComplete="off"
                    className="min-h-11 w-full rounded-md border border-white/12 bg-slate-950/80 px-3 text-sm font-semibold text-white outline-none transition focus:border-cyan-200"
                    placeholder="Server code from owner"
                  />
                  <p className="text-xs font-semibold leading-5 text-amber-100">
                    The server list could not load. Ask the owner for the server code, or refresh and choose from the list.
                  </p>
                </div>
              )}
            </div>}

            {mode === "choose" ? null : mode === "pilot" ? (
              <div className={field.pilot} role="status">
                <strong>Xbox test</strong>
                <p>Check your gamertag on this server without changing your main account.</p>
                <a href={fairLink}>Open Xbox check →</a>
              </div>
            ) : mode === "xbox" ? <p role="status" className={field.pilot}>Xbox is in testing. New links are paused.</p>
              : mode === "pc" ? <p role="status" className={field.pilot}>PC coming soon</p>
              : mode === "unconfirmed" ? <p role="status" className={field.pilot}>This server’s platform is unconfirmed. Check the Nitrado service before linking.</p>
              : mode === "hidden" ? <p role="status" className={field.pilot}>Game stats linking requires a public server listing.</p> : <>
            {linkedHere ? <p role="status" className="mt-4 font-bold text-emerald-200">Stats already linked for this server. No further link request needed.</p> :
              accountState === "review" ? <a href="/player/fair-play#cases" className={field.textLink}>View your Fair Play review</a> :
              accountState === "checking" ? <p role="status">Checking your saved name…</p> :
              accountState === "unavailable" ? <p role="alert">Couldn’t check your saved name. <button type="button" onClick={() => location.reload()}>Refresh</button></p> :
              accountState === "required" ? <a className={field.textLink} href={fixName}>Save your main DayZ name</a> :
              waitHere ? <section className={field.waiting} ref={waitPanel} tabIndex={-1} aria-label="Automatic stats link">
                <div role="status">
                  <h4><Clock3 aria-hidden="true" size={18}/> Waiting for server activity</h4>
                  <p>PlayStation confirmed. We haven’t seen recent activity for <strong>{matchName}</strong> on <strong>{formatPublicServerName(waitHere.server_name)}</strong>. Your last visit may have been before tracking started.</p>
                  <p><strong>Join that server in DayZ with this PSN.</strong> No kills needed. If you’ve just played, give the server time to sync.</p>
                  <p>You can close this page. Once we find a unique match, we’ll link your stats automatically and notify you in DZN.</p>
                  <small>Checking until {formatDate(waitHere.expires_at.replace(" ","T")+"Z")}, when your PSN check expires.</small>
                </div>
                <button type="button" disabled={submitState.status==="submitting"} onClick={() => void submit(waitHere.id)}>Cancel automatic link</button>
                <a href="/player/fair-play#help">Need help?</a>
              </section> : <>
            {pendingHere && <p role="status" className={field.hint}>Request pending. You can check for new server activity without sending another request.</p>}
            {declared && <p className={field.hint}>Saved DayZ name · <strong>{declared}</strong> · <a href={fixName}>Correct my main name</a></p>}
            {!matchName ? <>
              {!psnNotice && <p className={field.hint}><strong>PlayStation check needed.</strong> In Discord, go to Settings → Connections → PlayStation Network and sign in to PSN if needed.</p>}
              <p className={field.hint}>Allow DZN to read your connections, then return here to match your stats.</p>
              <a className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-cyan-200 px-3 text-center font-bold text-slate-950" href={checkHref}>
                <ShieldCheck size={17}/>{psnNotice ? "Check PlayStation again" : "Check PlayStation with Discord"}
              </a>
              <p className={field.hint}><a href={psnLink}>Check your PSN in Fair Play →</a> or <a href="/player/fair-play#help">Get help</a></p>
            </> : nameMismatch ? <p role="alert" className={field.hint}>Your saved name differs from confirmed PSN <strong>{matchName}</strong>. <a href={fixName}>Correct the name</a> or <a href={checkHref}>recheck PSN</a>.</p> : <>
            <p className={field.hint}>{pendingHere ? "PlayStation confirmed. You can check again after the server syncs." : "PlayStation confirmed. Choose Link my stats once. If we haven’t seen you play yet, we’ll keep checking and notify you in DZN when your stats link."}</p>
            <label className="mt-4 block text-xs font-black uppercase text-cyan-100" htmlFor="game-identity-player-id">
              DayZ gamertag on this server
            </label>
            <input
              id="game-identity-player-id"
              readOnly
              value={declared || matchName}
              autoComplete="off"
              className="mt-2 min-h-11 w-full rounded-md border border-white/12 bg-slate-950/80 px-3 text-sm font-semibold text-white outline-none transition focus:border-cyan-200"
              placeholder="Your PSN online ID"
            />
            <button
              type="submit"
              disabled={!canSubmit}
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-cyan-200/60 bg-cyan-300 px-4 text-sm font-black uppercase text-slate-950 transition hover:bg-cyan-200 disabled:cursor-not-allowed disabled:border-slate-500 disabled:bg-slate-700 disabled:text-slate-300"
            >
              {submitState.status === "submitting" ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <CheckCircle2 aria-hidden="true" className="h-4 w-4" />}
              {submitState.status === "submitting" ? "Checking server…" : pendingHere ? "Check for new activity" : "Link my stats"}
            </button>
            </>}</>}
            </>}
            {submitState.message ? (
              <p role="status" className={`mt-3 rounded-md border px-3 py-2 text-sm font-semibold leading-6 ${submitState.status === "error" ? "border-red-300/25 bg-red-400/10 text-red-50" : "border-emerald-300/25 bg-emerald-400/10 text-emerald-50"}`}>
                {submitState.message}
              </p>
            ) : null}
          </form>
        </div>
      ) : null}
    </section>
  );
}

async function loadIdentityLinks(): Promise<IdentityState> {
  const response = await fetch("/api/player/game-identities", {
    cache: "no-store",
    credentials: "include",
    headers: { accept: "application/json" },
  });
  const payload = (await response.json().catch(() => null)) as IdentityPayload & { message?: string } | null;
  if (response.status === 401) {
    return { status: "error", data: null, message: payload?.message ?? "Log in with Discord to view linked game stats." };
  }
  if (!response.ok || !payload?.ok) {
    return { status: "ready", data: emptyPayload, message: payload?.message ?? "Linked game stats are not available right now." };
  }
  return { status: "ready", data: payload, message: null };
}

async function loadServerChoices(): Promise<ServerPickerState> {
  const response = await fetch("/api/public/servers?limit=120", {
    cache: "no-store",
    credentials: "include",
    headers: { accept: "application/json" },
  });
  const payload = (await response.json().catch(() => null)) as PublicServersPayload | null;
  if (!response.ok || !payload?.ok) {
    return { status: "error", options: [], message: "The server list could not load right now." };
  }

  const rows = payload.servers ?? payload.data?.servers ?? [];
  return { status: "ready", options: toServerChoices(rows) };
}

function toServerChoices(rows: PublicServerOption[]) {
  const choices = new Map<string, ServerChoice>();
  for (const row of rows) {
    const publicSlug = safeText(row.public_slug ?? row.slug);
    const linkedServerId = safeText(row.linked_server_id);
    const ref = publicSlug ?? linkedServerId;
    if (!ref || choices.has(ref)) continue;

    const name = formatPublicServerName(safeText(row.server_name ?? row.name));
    const platform = playerPlatform(row.platform);
    const details = [
      serverModeLabel(safeText(row.server_type), ""),
      row.map_name ? publicMapLabel(row.map_name) : null,
      platform,
      formatPlayerCount(row.current_players, row.max_players),
    ].filter(Boolean);
    choices.set(ref, {
      ref,
      name,
      meta: details.length > 0 ? details.join(" / ") : "Public DZN server",
      publicSlug,
      linkedServerId,
      mode: platform === "Xbox" ? "xbox" : platform === "PC" ? "pc" : platform === "PlayStation" ? "standard" : "unconfirmed",
    });
  }
  return Array.from(choices.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function ProofCodeRedeemer({ claimId, verified, expiry }: { claimId: string; verified: boolean; expiry?: string | null }) {
  const active = useActiveProof(expiry);
  const [code, setCode] = useState("");
  const [state, setState] = useState<{ status: "idle" | "loading" | "success" | "error"; message: string | null }>({ status: "idle", message: null });
  const normalized = code.trim().toUpperCase();

  if (verified || state.status === "success") {
    return <div className="border-l-2 border-emerald-300 bg-emerald-300/[0.06] p-3 text-sm font-semibold text-emerald-100"><span className="inline-flex items-center gap-2 font-black uppercase"><CheckCircle2 className="size-4" aria-hidden="true" /> Owner proof verified</span><p className="mt-1 text-xs font-semibold">This one-time check is recorded and waiting for the owner&apos;s final decision.</p></div>;
  }

  if (!active) return <p className={field.hint}>Waiting for review. No active code. You can select this server again to retry the automatic match after a sync.</p>;

  async function redeem() {
    if (!normalized || state.status === "loading") return;
    setState({ status: "loading", message: "Checking the one-time code..." });
    try {
      const response = await fetch("/api/player/game-identities/proof-code", {
        method: "POST", credentials: "include", cache: "no-store",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ claim_id: claimId, proof_code: normalized }),
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; message?: string } | null;
      if (!response.ok || !result?.ok) {
        setState({ status: "error", message: result?.message ?? "That proof code could not be accepted." });
        return;
      }
      setCode("");
      setState({ status: "success", message: result.message ?? "Proof code accepted." });
    } catch {
      setState({ status: "error", message: "The proof code could not be checked. Check your connection and try again." });
    }
  }

  return (
    <div className="border-l-2 border-cyan-300/40 bg-cyan-300/[0.05] p-3">
      <label htmlFor={`proof-code-${claimId}`} className="inline-flex items-center gap-2 text-xs font-black uppercase text-cyan-100"><KeyRound className="size-4" aria-hidden="true" /> Owner proof code</label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input id={`proof-code-${claimId}`} value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" placeholder="DZN-XXXX-XXXX" className="min-h-10 min-w-0 flex-1 rounded-md border border-white/12 bg-slate-950/80 px-3 text-sm font-black uppercase text-white outline-none focus:border-cyan-200 disabled:opacity-60" />
        <button type="button" onClick={() => void redeem()} disabled={!normalized || state.status === "loading"} className="inline-flex min-h-10 items-center justify-center rounded-md border border-cyan-300/30 bg-cyan-300/10 px-4 text-xs font-black uppercase text-cyan-100 disabled:opacity-50">{state.status === "loading" ? "Checking" : "Use code"}</button>
      </div>
      <p className={`mt-2 text-xs font-semibold ${state.status === "error" ? "text-rose-200" : "text-slate-400"}`}>{state.message ?? "A reviewer created a 30-minute code. Check PlayStation messages. If nothing arrived, use Get help in Fair Play."}</p>
    </div>
  );
}

function PlayerDiscordDeliveryStatus({ status }: { status?: DiscordDeliveryStatus | null }) {
  const copy: Record<DiscordDeliveryStatus, { label: string; detail: string; tone: string }> = {
    queued: { label: "Discord message queued", detail: "DZN is preparing your private Discord decision message.", tone: "border-cyan-300/30 bg-cyan-300/[0.06] text-cyan-100" },
    processing: { label: "Discord message sending", detail: "DZN is sending your private Discord decision message now.", tone: "border-cyan-300/30 bg-cyan-300/[0.06] text-cyan-100" },
    retry: { label: "Discord retry scheduled", detail: "Discord did not accept the last attempt. DZN will try again automatically.", tone: "border-amber-300/30 bg-amber-300/[0.06] text-amber-100" },
    delivered: { label: "Discord message delivered", detail: "The private Discord decision message was accepted for delivery.", tone: "border-emerald-300/30 bg-emerald-300/[0.06] text-emerald-100" },
    failed: { label: "Discord message not delivered", detail: "Automatic delivery could not complete. Your decision remains available here on DZN.", tone: "border-rose-300/30 bg-rose-300/[0.06] text-rose-100" },
    skipped: { label: "Discord message not requested", detail: "Discord notifications were unavailable or disabled. Your decision remains available here on DZN.", tone: "border-white/15 bg-white/[0.04] text-zinc-200" },
  };
  if (!status) return null;
  const item = copy[status];
  return <div className={`border-l-2 p-3 text-xs font-semibold leading-5 ${item.tone}`}><p className="font-black uppercase">{item.label}</p><p className="mt-1">{item.detail}</p></div>;
}

function IdentityRow({
  title,
  subtitle,
  statusLabel,
  statusTone,
  href,
  meta,
}: {
  title: string;
  subtitle: string;
  statusLabel: string;
  statusTone: "emerald" | "violet" | "red";
  href: string | null;
  meta: string;
}) {
  const body = (
    <>
      <span>
        <span className="block text-sm font-black uppercase text-white">{title}</span>
        <span className="mt-1 block text-xs font-semibold text-slate-400">{subtitle}</span>
        <span className="mt-2 block text-xs font-bold uppercase text-slate-500">{meta}</span>
      </span>
      <span className={`inline-flex w-fit shrink-0 rounded-md border px-2 py-1 text-[0.68rem] font-black uppercase ${statusToneClasses(statusTone)}`}>
        {statusLabel.replace(/_/g, " ")}
      </span>
    </>
  );

  if (href) {
    return (
      <Link href={href} className="flex items-start justify-between gap-3 rounded-md border border-white/10 bg-white/6 p-3 transition hover:border-cyan-200/45">
        {body}
      </Link>
    );
  }

  return <div className="flex items-start justify-between gap-3 rounded-md border border-white/10 bg-white/6 p-3">{body}</div>;
}

function IdentityNotice({ text, tone }: { text: string; tone: "amber" | "red" }) {
  return (
    <div className={`mt-5 flex items-start gap-3 rounded-md border p-4 text-sm font-semibold leading-6 ${tone === "red" ? "border-red-300/25 bg-red-400/10 text-red-50" : "border-amber-300/25 bg-amber-300/10 text-amber-50"}`}>
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </div>
  );
}


function statusToneClasses(tone: "emerald" | "violet" | "red") {
  if (tone === "emerald") return "border-emerald-300/30 bg-emerald-300/10 text-emerald-100";
  if (tone === "red") return "border-red-300/30 bg-red-400/10 text-red-50";
  return "border-violet-300/30 bg-violet-300/10 text-violet-100";
}

function friendlyStatusLabel(status: IdentityClaimRow["status"]) {
  if (status === "pending") return "Waiting for check";
  if (status === "approved") return "Approved";
  if (status === "rejected") return "Not approved";
  return "Cancelled";
}

function friendlyBoundary(value: string) {
  return value
    .replace("Verified game identity links are private account bridges for stats display only.", "Verified game links only decide which stats appear on your profile.")
    .replace("They do not affect billing, ownership, scoring, rankings, discovery, reviews, events, XP, calling cards, Server Wars, CTF, or competitive eligibility.", "They do not affect payment, ownership, scoring, rankings, discovery, reviews, events, XP, calling cards, Server Wars, CTF, or eligibility.");
}

function friendlyIdentityMessage(value: string) {
  return value
    .replaceAll("ADM player profile", "game profile")
    .replaceAll("ADM player ID", "game ID")
    .replaceAll("Identity claim", "Link request")
    .replaceAll("identity claim", "link request")
    .replaceAll("owner/admin", "owner or admin")
    .replaceAll("DZN will not match by player name.", "DZN will not guess from a player name.");
}

function safeText(value: unknown) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text || null;
}

function formatPlayerCount(current: unknown, max: unknown) {
  const currentNumber = typeof current === "number" && Number.isFinite(current) ? current : null;
  const maxNumber = typeof max === "number" && Number.isFinite(max) ? max : null;
  if (currentNumber === null && maxNumber === null) return null;
  if (currentNumber !== null && maxNumber !== null) return `${currentNumber}/${maxNumber} online`;
  if (currentNumber !== null) return `${currentNumber} online`;
  return `${maxNumber} slots`;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
