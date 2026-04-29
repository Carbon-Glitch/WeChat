import defaultAvatarDusk from "../assets/default-avatar-dusk.svg";
import defaultAvatarEmber from "../assets/default-avatar-ember.svg";
import defaultAvatarMint from "../assets/default-avatar-mint.svg";
import defaultOwnerAvatar from "../assets/default-owner-avatar.svg";
import { resolveAppCoreApiBaseUrl } from "./runtime-config";

const fallbackAvatars = [
  defaultOwnerAvatar,
  defaultAvatarEmber,
  defaultAvatarMint,
  defaultAvatarDusk,
];

export function resolveAvatarDisplaySource(
  name?: string | null,
  src?: string | null,
  loadFailed = false,
) {
  const trimmedSrc = src?.trim() ?? "";
  const fallbackSrc = pickFallbackAvatar(name, trimmedSrc);
  if (loadFailed || !isLikelyImageSource(trimmedSrc)) {
    return fallbackSrc;
  }

  return resolveAvatarSource(trimmedSrc);
}

function isLikelyImageSource(value: string) {
  if (!value) {
    return false;
  }

  return (
    value.startsWith("/") ||
    value.startsWith("./") ||
    value.startsWith("../") ||
    value.startsWith("blob:") ||
    /^https?:\/\//i.test(value) ||
    /^data:image\//i.test(value) ||
    /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i.test(value)
  );
}

function resolveAvatarSource(value: string) {
  if (!value.startsWith("/api/")) {
    return value;
  }

  try {
    return new URL(value, `${resolveAppCoreApiBaseUrl()}/`).toString();
  } catch {
    return value;
  }
}

function pickFallbackAvatar(name?: string | null, src?: string | null) {
  const seedParts = [name?.trim(), src?.trim()].filter(Boolean);
  const seed = seedParts.join(":") || "yinjie-avatar";
  let hash = 0;

  for (const character of seed) {
    hash = (hash * 33 + (character.codePointAt(0) ?? 0)) >>> 0;
  }

  return fallbackAvatars[hash % fallbackAvatars.length] ?? defaultOwnerAvatar;
}
