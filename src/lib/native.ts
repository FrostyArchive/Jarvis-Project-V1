import { Capacitor } from "@capacitor/core";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isNativeShell(): boolean {
  return isTauriRuntime() || (typeof window !== "undefined" && Capacitor.isNativePlatform());
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean };
  return (
    isNativeShell() ||
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: window-controls-overlay)").matches ||
    navigatorWithStandalone.standalone === true
  );
}

export function normalizeExternalUrl(target: string): string {
  const trimmed = target.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
  } catch {
    // Not a full URL yet.
  }
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(trimmed)) return `https://${trimmed}`;
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

export async function openExternal(url: string): Promise<void> {
  const safeUrl = normalizeExternalUrl(url);
  if (isTauriRuntime()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(safeUrl);
    return;
  }
  if (typeof window !== "undefined" && Capacitor.isNativePlatform()) {
    window.open(safeUrl, "_system");
    return;
  }
  window.open(safeUrl, "_blank", "noopener,noreferrer");
}
