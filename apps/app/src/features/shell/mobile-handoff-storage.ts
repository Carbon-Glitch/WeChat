export type MobileHandoffCategory =
  | "messages"
  | "group_invite"
  | "official"
  | "mini_program"
  | "games"
  | "channel"
  | "shortcut"
  | "other";

export type MobileHandoffRecord = {
  id: string;
  label: string;
  description: string;
  path: string;
  sentAt: string;
  category?: MobileHandoffCategory;
};

const MOBILE_HANDOFF_STORAGE_KEY = "yinjie-desktop-mobile-handoff-history";
const MAX_HANDOFF_RECORDS = 8;

const mobileHandoffCategories = new Set<MobileHandoffCategory>([
  "messages",
  "group_invite",
  "official",
  "mini_program",
  "games",
  "channel",
  "shortcut",
  "other",
]);

function isMobileHandoffCategory(
  value: unknown,
): value is MobileHandoffCategory {
  return (
    typeof value === "string" &&
    mobileHandoffCategories.has(value as MobileHandoffCategory)
  );
}

function parseMobileHandoffRecord(input: unknown) {
  if (
    typeof input !== "object" ||
    input === null ||
    typeof (input as MobileHandoffRecord).id !== "string" ||
    typeof (input as MobileHandoffRecord).label !== "string" ||
    typeof (input as MobileHandoffRecord).description !== "string" ||
    typeof (input as MobileHandoffRecord).path !== "string" ||
    typeof (input as MobileHandoffRecord).sentAt !== "string"
  ) {
    return null;
  }

  return {
    id: (input as MobileHandoffRecord).id,
    label: (input as MobileHandoffRecord).label,
    description: (input as MobileHandoffRecord).description,
    path: (input as MobileHandoffRecord).path,
    sentAt: (input as MobileHandoffRecord).sentAt,
    ...(isMobileHandoffCategory((input as MobileHandoffRecord).category)
      ? { category: (input as MobileHandoffRecord).category }
      : {}),
  } satisfies MobileHandoffRecord;
}

function readLocalStorageHistory() {
  if (typeof window === "undefined") {
    return [] as MobileHandoffRecord[];
  }

  const raw = window.localStorage.getItem(MOBILE_HANDOFF_STORAGE_KEY);
  if (!raw) {
    return [] as MobileHandoffRecord[];
  }

  try {
    const parsed = JSON.parse(raw) as MobileHandoffRecord[];
    if (!Array.isArray(parsed)) {
      return [] as MobileHandoffRecord[];
    }

    return parsed.flatMap((item) => {
      const parsedItem = parseMobileHandoffRecord(item);
      return parsedItem ? [parsedItem] : [];
    });
  } catch {
    return [] as MobileHandoffRecord[];
  }
}

function writeLocalStorageHistory(history: MobileHandoffRecord[]) {
  if (typeof window === "undefined") {
    return history;
  }

  if (history.length) {
    window.localStorage.setItem(
      MOBILE_HANDOFF_STORAGE_KEY,
      JSON.stringify(history),
    );
  } else {
    window.localStorage.removeItem(MOBILE_HANDOFF_STORAGE_KEY);
  }

  return history;
}

function getLatestMobileHandoffTimestamp(history: MobileHandoffRecord[]) {
  return history.reduce((latest, item) => {
    const sentAt = Date.parse(item.sentAt);
    return Number.isFinite(sentAt) && sentAt > latest ? sentAt : latest;
  }, 0);
}

function parseMobileHandoffHistory(raw: string | null | undefined) {
  if (!raw) {
    return [] as MobileHandoffRecord[];
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [] as MobileHandoffRecord[];
    }

    return parsed.flatMap((item) => {
      const parsedItem = parseMobileHandoffRecord(item);
      return parsedItem ? [parsedItem] : [];
    });
  } catch {
    return [] as MobileHandoffRecord[];
  }
}

export function readMobileHandoffHistory() {
  return readLocalStorageHistory();
}

export function hydrateMobileHandoffHistoryFromNative() {
  return readLocalStorageHistory();
}

export function pushMobileHandoffRecord(input: {
  description: string;
  label: string;
  path: string;
  category?: MobileHandoffCategory;
}) {
  if (typeof window === "undefined") {
    return [] as MobileHandoffRecord[];
  }

  const nextRecord: MobileHandoffRecord = {
    id: `mobile-handoff-${input.path}`,
    label: input.label,
    description: input.description,
    path: input.path,
    sentAt: new Date().toISOString(),
    ...(input.category ? { category: input.category } : {}),
  };

  const nextHistory = [
    nextRecord,
    ...readMobileHandoffHistory().filter((item) => item.path !== input.path),
  ].slice(0, MAX_HANDOFF_RECORDS);

  writeLocalStorageHistory(nextHistory);
  return nextHistory;
}

export function resolveMobileHandoffLink(path: string) {
  return typeof window === "undefined"
    ? path
    : `${window.location.origin}${path}`;
}
