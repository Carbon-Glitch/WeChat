export type DesktopLockSnapshot = {
  passcodeDigest: string | null;
  passcodeLength: number | null;
  isLocked: boolean;
  lockedAt: string | null;
};

const DESKTOP_LOCK_STORAGE_KEY = "yinjie-desktop-lock-state";
const defaultDesktopLockSnapshot: DesktopLockSnapshot = {
  passcodeDigest: null,
  passcodeLength: null,
  isLocked: false,
  lockedAt: null,
};


function getStorage() {
  if (typeof window === "undefined") {
    return null;
  }

  return window.localStorage;
}

function hashPasscode(passcode: string) {
  let hash = 2166136261;

  for (let index = 0; index < passcode.length; index += 1) {
    hash ^= passcode.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `lock-${(hash >>> 0).toString(16)}`;
}

function normalizeDesktopLockSnapshot(
  snapshot: Partial<DesktopLockSnapshot> | null | undefined,
): DesktopLockSnapshot {
  return {
    passcodeDigest:
      typeof snapshot?.passcodeDigest === "string"
        ? snapshot.passcodeDigest
        : null,
    passcodeLength:
      typeof snapshot?.passcodeLength === "number"
        ? snapshot.passcodeLength
        : null,
    isLocked: snapshot?.isLocked === true,
    lockedAt: typeof snapshot?.lockedAt === "string" ? snapshot.lockedAt : null,
  };
}

function parseDesktopLockSnapshot(raw: string | null | undefined) {
  if (!raw) {
    return { ...defaultDesktopLockSnapshot };
  }

  try {
    return normalizeDesktopLockSnapshot(
      JSON.parse(raw) as Partial<DesktopLockSnapshot>,
    );
  } catch {
    return { ...defaultDesktopLockSnapshot };
  }
}

function hasDesktopLockSnapshotData(snapshot: DesktopLockSnapshot) {
  return Boolean(
    snapshot.passcodeDigest ||
      snapshot.passcodeLength !== null ||
      snapshot.isLocked ||
      snapshot.lockedAt,
  );
}

function getDesktopLockSnapshotTimestamp(snapshot: DesktopLockSnapshot) {
  if (!snapshot.lockedAt) {
    return 0;
  }

  const parsed = Date.parse(snapshot.lockedAt);
  return Number.isFinite(parsed) ? parsed : 0;
}

function writeSnapshot(snapshot: DesktopLockSnapshot) {
  const storage = getStorage();
  if (!storage) {
    return snapshot;
  }

  if (hasDesktopLockSnapshotData(snapshot)) {
    storage.setItem(DESKTOP_LOCK_STORAGE_KEY, JSON.stringify(snapshot));
  } else {
    storage.removeItem(DESKTOP_LOCK_STORAGE_KEY);
  }

  return snapshot;
}

export function readDesktopLockSnapshot(): DesktopLockSnapshot {
  const storage = getStorage();
  if (!storage) {
    return { ...defaultDesktopLockSnapshot };
  }

  const raw = storage.getItem(DESKTOP_LOCK_STORAGE_KEY);
  return parseDesktopLockSnapshot(raw);
}

export function hydrateDesktopLockSnapshotFromNative() {
  return readDesktopLockSnapshot();
}

export function saveDesktopLockPasscode(passcode: string) {
  const current = readDesktopLockSnapshot();
  const nextSnapshot: DesktopLockSnapshot = {
    ...current,
    passcodeDigest: hashPasscode(passcode),
    passcodeLength: passcode.length,
  };

  writeSnapshot(nextSnapshot);
  return nextSnapshot;
}

export function setDesktopLocked(locked: boolean) {
  const current = readDesktopLockSnapshot();
  const nextSnapshot: DesktopLockSnapshot = {
    ...current,
    isLocked: locked,
    lockedAt: locked ? new Date().toISOString() : current.lockedAt,
  };

  writeSnapshot(nextSnapshot);
  return nextSnapshot;
}

export function clearDesktopLocked() {
  const current = readDesktopLockSnapshot();
  const nextSnapshot: DesktopLockSnapshot = {
    ...current,
    isLocked: false,
  };

  writeSnapshot(nextSnapshot);
  return nextSnapshot;
}

export function verifyDesktopLockPasscode(passcode: string) {
  const current = readDesktopLockSnapshot();
  if (!current.passcodeDigest) {
    return false;
  }

  return current.passcodeDigest === hashPasscode(passcode);
}
