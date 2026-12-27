"use client";

import { useEffect, useState } from "react";
import type { AuthResponse } from "@/components/onboarding/types";
import { formatPublicServerNameFromCandidates } from "@/lib/public-display-text";

type DirectoryServer = { id: string; slug: string; name: string; listed: boolean };

// Keep owner navigation separate from the anonymous member list. The management
// endpoint still checks the session and the chosen server on every request.
export function useDirectoryServers() {
  const [servers, setServers] = useState<DirectoryServer[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { credentials: "include", cache: "no-store", signal: controller.signal })
      .then(async response => response.ok ? await response.json() as AuthResponse : null)
      .then(account => {
        if (controller.signal.aborted) return;
        const owned = account?.authenticated ? account.linkedServers ?? [] : [];
        setServers(owned.map(server => ({
          id: server.id,
          slug: server.public_slug || "",
          name: formatPublicServerNameFromCandidates([server.display_name, server.hostname, server.server_name]),
          listed: server.status === "live" && server.listing_visibility !== "hidden" && !!server.public_slug,
        })));
      })
      .catch(() => { if (!controller.signal.aborted) setServers([]); });
    return () => controller.abort();
  }, []);
  return servers;
}

export function manageDirectoryHref(id: string) {
  return `/dashboard/community?serverId=${encodeURIComponent(id)}`;
}
