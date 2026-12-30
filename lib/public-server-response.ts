type PublicServerResponseStatus = {
  source?: string;
  data?: { source?: string };
};

/** A safe empty fallback means the listing could not be loaded, not that it is empty. */
export function assertPublicServersAvailable(response: PublicServerResponseStatus): void {
  if (response.source === "empty_no_cache" || response.data?.source === "empty_no_cache") {
    throw new Error("The server list is temporarily unavailable. Please try again.");
  }
}
