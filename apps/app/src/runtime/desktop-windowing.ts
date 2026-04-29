export const DESKTOP_MAIN_WINDOW_NAVIGATE_EVENT =
  "yinjie:desktop:navigate-main-window";
export const DESKTOP_STANDALONE_WINDOW_NAVIGATE_EVENT =
  "yinjie:desktop:navigate-standalone-window";

export type DesktopMainWindowNavigatePayload = {
  targetPath?: string;
};

export type DesktopStandaloneWindowNavigatePayload = {
  targetPath: string;
};

export type DesktopStandaloneWindowOptions = {
  label: string;
  url: string;
  title: string;
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
};

function normalizeWindowLabelSegment(value: string) {
  const normalized = value.trim().replace(/[^a-zA-Z0-9\-/:_]/g, "_");
  return normalized || "window";
}

export function buildDesktopStandaloneWindowLabel(
  prefix: string,
  identifier: string,
) {
  return `${normalizeWindowLabelSegment(prefix)}:${normalizeWindowLabelSegment(identifier)}`;
}

export function openBrowserStandaloneWindow(options: {
  label: string;
  url: string;
  features: string;
}) {
  if (typeof window === "undefined") {
    return false;
  }

  const openedWindow = window.open(
    options.url,
    options.label.trim() || "_blank",
    options.features,
  );
  if (!openedWindow) {
    return false;
  }

  try {
    openedWindow.focus();
  } catch {
    // Ignore browser focus failures.
  }

  return true;
}

export async function openDesktopStandaloneWindow(
  options: DesktopStandaloneWindowOptions,
) {
  return openBrowserStandaloneWindow({
    label: options.label,
    url: options.url,
    features: [
      "popup=yes",
      `width=${options.width}`,
      `height=${options.height}`,
      `left=${Math.max(24, Math.round((window.screen.availWidth - options.width) / 2))}`,
      `top=${Math.max(24, Math.round((window.screen.availHeight - options.height) / 2))}`,
    ].join(","),
  });
}

export function getCurrentWindowTargetPath() {
  if (typeof window === "undefined") {
    return "";
  }

  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function shouldNavigateCurrentWindow(targetPath: string) {
  const nextTarget = targetPath.trim();
  return Boolean(nextTarget) && getCurrentWindowTargetPath() !== nextTarget;
}

export async function focusMainDesktopWindow(_targetPath?: string) {
  return false;
}

export async function focusStandaloneDesktopWindow(
  _label: string,
  _targetPath?: string,
) {
  return false;
}

export async function closeCurrentDesktopWindow() {
  return false;
}
