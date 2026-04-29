export type DetailedTimestampModeState = {
  enabled: boolean;
  updatedAt: string | null;
};

const DETAILED_TIMESTAMP_MODE_STORAGE_KEY = "chat-detailed-timestamp-mode";
const DETAILED_TIMESTAMP_MODE_UPDATED_AT_STORAGE_KEY =
  "chat-detailed-timestamp-mode-updated-at";
const defaultState: DetailedTimestampModeState = {
  enabled: false,
  updatedAt: null,
};


function normalizeState(
  value?: Partial<DetailedTimestampModeState> | null,
): DetailedTimestampModeState {
  return {
    enabled: typeof value?.enabled === "boolean" ? value.enabled : false,
    updatedAt: typeof value?.updatedAt === "string" ? value.updatedAt : null,
  };
}

function parseState(raw: string | null | undefined) {
  if (!raw) {
    return defaultState;
  }

  if (raw === "1" || raw === "0") {
    return {
      enabled: raw === "1",
      updatedAt: null,
    } satisfies DetailedTimestampModeState;
  }

  try {
    return normalizeState(JSON.parse(raw) as Partial<DetailedTimestampModeState>);
  } catch {
    return defaultState;
  }
}

function readLocalState() {
  if (typeof window === "undefined") {
    return defaultState;
  }

  const raw = window.localStorage.getItem(DETAILED_TIMESTAMP_MODE_STORAGE_KEY);
  const rawUpdatedAt = window.localStorage.getItem(
    DETAILED_TIMESTAMP_MODE_UPDATED_AT_STORAGE_KEY,
  );
  const parsed = parseState(raw);

  if (parsed.updatedAt) {
    return parsed;
  }

  return normalizeState({
    ...parsed,
    updatedAt: rawUpdatedAt,
  });
}

function hasStateData(state: DetailedTimestampModeState) {
  return state.enabled || state.updatedAt !== null;
}

function getStateTimestamp(state: DetailedTimestampModeState) {
  const timestamp = Date.parse(state.updatedAt ?? "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function writeLocalState(state: DetailedTimestampModeState) {
  if (typeof window !== "undefined") {
    if (hasStateData(state)) {
      window.localStorage.setItem(
        DETAILED_TIMESTAMP_MODE_STORAGE_KEY,
        state.enabled ? "1" : "0",
      );
      if (state.updatedAt) {
        window.localStorage.setItem(
          DETAILED_TIMESTAMP_MODE_UPDATED_AT_STORAGE_KEY,
          state.updatedAt,
        );
      } else {
        window.localStorage.removeItem(
          DETAILED_TIMESTAMP_MODE_UPDATED_AT_STORAGE_KEY,
        );
      }
    } else {
      window.localStorage.removeItem(DETAILED_TIMESTAMP_MODE_STORAGE_KEY);
      window.localStorage.removeItem(
        DETAILED_TIMESTAMP_MODE_UPDATED_AT_STORAGE_KEY,
      );
    }
  }

  return state;
}

export function readDetailedTimestampModeEnabled() {
  return readLocalState().enabled;
}

export function writeDetailedTimestampModeEnabled(enabled: boolean) {
  return writeLocalState({
    enabled,
    updatedAt: new Date().toISOString(),
  });
}

export function hydrateDetailedTimestampModeFromNative() {
  return readLocalState();
}
