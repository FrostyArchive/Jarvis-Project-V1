import type { Connectivity } from "../types";

export const PROBE_URLS = ["https://www.gstatic.com/generate_204", "https://www.cloudflare.com/cdn-cgi/trace"];
export const PROBE_TIMEOUT_MS = 4000;

/** navigator.onLine alone only says a network interface exists, so callers should normally use probeInternet(). */
export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * Checks for real internet reachability. A no-cors request still rejects when the
 * network is down and resolves (opaquely) when a request reaches the endpoint.
 */
export async function probeInternet(signal?: AbortSignal): Promise<Connectivity> {
  const offline: Connectivity = { online: false, latencyMs: null, checkedAt: Date.now() };
  if (isBrowserOffline()) return offline;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener("abort", forwardAbort, { once: true });
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();

  try {
    // Resolve as soon as either independent endpoint answers; one blocked host won't look like "offline".
    await Promise.any(
      PROBE_URLS.map((url) =>
        fetch(url, {
          method: "GET",
          mode: "no-cors",
          cache: "no-store",
          signal: controller.signal,
        }),
      ),
    );
    const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;
    return { online: true, latencyMs: Math.max(1, Math.round(elapsed)), checkedAt: Date.now() };
  } catch {
    return offline;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", forwardAbort);
  }
}
