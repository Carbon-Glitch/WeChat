import { useEffect, useState } from "react";
import { cn } from "@yinjie/ui";
import { resolveAvatarDisplaySource } from "../lib/avatar-image";

export function AvatarChip({
  name,
  src,
  size = "md",
  className,
}: {
  name?: string | null;
  src?: string | null;
  size?: "sm" | "md" | "lg" | "xl" | "wechat";
  className?: string;
}) {
  const [loadFailed, setLoadFailed] = useState(false);
  const classes =
    size === "sm"
      ? "h-9 w-9 rounded-[16px] text-sm"
      : size === "xl"
        ? "h-16 w-16 rounded-full text-2xl"
        : size === "wechat"
          ? "h-12 w-12 rounded-xl text-base"
          : size === "lg"
            ? "h-14 w-14 rounded-full text-xl"
            : "h-11 w-11 rounded-full text-base";
  const trimmedSrc = src?.trim() ?? "";
  const resolvedSrc = resolveAvatarDisplaySource(name, trimmedSrc, loadFailed);

  useEffect(() => {
    setLoadFailed(false);
  }, [trimmedSrc]);

  return (
    <img
      src={resolvedSrc}
      alt={name ?? "avatar"}
      loading="lazy"
      onError={() => {
        if (!loadFailed) {
          setLoadFailed(true);
        }
      }}
      className={cn(
        classes,
        "border border-white/80 object-cover shadow-[var(--shadow-soft)]",
        className,
      )}
    />
  );
}
