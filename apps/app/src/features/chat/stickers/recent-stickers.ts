const RECENT_STICKERS_STORAGE_KEY = "yinjie.chat.recent-stickers";
const RECENT_STICKERS_LIMIT = 20;


export type RecentStickerItem = {
  sourceType?: "builtin" | "custom";
  packId?: string;
  stickerId: string;
  usedAt: number;
};

function normalizeRecentStickerItems(value: unknown): RecentStickerItem[] {
  if (!Array.isArray(value)) {
    return [] as RecentStickerItem[];
  }

  return value
    .filter(
      (item): item is RecentStickerItem =>
        typeof item?.stickerId === "string" &&
        typeof item?.usedAt === "number" &&
        ((item?.sourceType ?? "builtin") === "custom"
          ? true
          : typeof item?.packId === "string"),
    )
    .map<RecentStickerItem>((item) => ({
      sourceType: item.sourceType === "custom" ? "custom" : "builtin",
      packId: item.packId,
      stickerId: item.stickerId,
      usedAt: item.usedAt,
    }))
    .sort((left, right) => right.usedAt - left.usedAt)
    .slice(0, RECENT_STICKERS_LIMIT);
}

function parseRecentStickerItems(raw: string | null | undefined) {
  if (!raw) {
    return [] as RecentStickerItem[];
  }

  try {
    return normalizeRecentStickerItems(JSON.parse(raw) as RecentStickerItem[]);
  } catch {
    return [] as RecentStickerItem[];
  }
}

function readRecentStickersFromLocal() {
  if (typeof window === "undefined") {
    return [] as RecentStickerItem[];
  }

  return parseRecentStickerItems(
    window.localStorage.getItem(RECENT_STICKERS_STORAGE_KEY),
  );
}

function getLatestRecentStickerTimestamp(items: RecentStickerItem[]) {
  return items.reduce(
    (latest, item) => (item.usedAt > latest ? item.usedAt : latest),
    0,
  );
}

function writeRecentStickers(items: RecentStickerItem[]) {
  if (typeof window === "undefined") {
    return items;
  }

  if (items.length) {
    window.localStorage.setItem(
      RECENT_STICKERS_STORAGE_KEY,
      JSON.stringify(items),
    );
  } else {
    window.localStorage.removeItem(RECENT_STICKERS_STORAGE_KEY);
  }

  return items;
}

export function loadRecentStickers(): RecentStickerItem[] {
  return readRecentStickersFromLocal();
}

export function pushRecentSticker(input: {
  sourceType?: "builtin" | "custom";
  packId?: string;
  stickerId: string;
}) {
  if (typeof window === "undefined") {
    return [];
  }

  const next: RecentStickerItem[] = [
    {
      sourceType: input.sourceType ?? "builtin",
      packId: input.packId,
      stickerId: input.stickerId,
      usedAt: Date.now(),
    },
    ...loadRecentStickers().filter(
      (item) =>
        !(
          (item.sourceType ?? "builtin") === (input.sourceType ?? "builtin") &&
          (item.packId ?? "") === (input.packId ?? "") &&
          item.stickerId === input.stickerId
        ),
    ),
  ].slice(0, RECENT_STICKERS_LIMIT);

  writeRecentStickers(next);
  return next;
}

export function removeRecentSticker(input: {
  sourceType?: "builtin" | "custom";
  packId?: string;
  stickerId: string;
}) {
  if (typeof window === "undefined") {
    return [];
  }

  const next = loadRecentStickers().filter(
    (item) =>
      !(
        (item.sourceType ?? "builtin") === (input.sourceType ?? "builtin") &&
        (item.packId ?? "") === (input.packId ?? "") &&
        item.stickerId === input.stickerId
      ),
  );

  writeRecentStickers(next);
  return next;
}

export function hydrateRecentStickersFromNative() {
  return readRecentStickersFromLocal();
}
