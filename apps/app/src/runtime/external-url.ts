import {
  isNativeMobileBridgeAvailable,
  openExternalUrl as openExternalUrlWithMobileBridge,
} from "./mobile-bridge";

function openExternalUrlWithBrowser(url: string) {
  if (typeof window === "undefined") {
    return false;
  }

  const nextWindow = window.open(url, "_blank", "noopener,noreferrer");
  return Boolean(nextWindow);
}

export async function openExternalUrl(url: string) {
  const normalizedUrl = url.trim();
  if (!normalizedUrl) {
    return false;
  }

  if (isNativeMobileBridgeAvailable()) {
    return openExternalUrlWithMobileBridge(normalizedUrl);
  }

  return openExternalUrlWithBrowser(normalizedUrl);
}
