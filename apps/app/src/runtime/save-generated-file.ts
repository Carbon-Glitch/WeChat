import {
  isNativeMobileBridgeAvailable,
  shareFileWithNativeShell,
} from "./mobile-bridge";

export type SaveGeneratedFileInput = {
  contents: string;
  fileName: string;
  mimeType?: string;
  dialogTitle?: string;
  kindLabel?: string;
};

export type SaveGeneratedFileResult = {
  status: "saved" | "started" | "cancelled" | "failed";
  message: string;
  savedPath?: string;
};

function resolveKindLabel(kindLabel: string | undefined) {
  return kindLabel?.trim() || "文件";
}

function normalizeGeneratedFileName(fileName: string) {
  const normalized = fileName.trim();
  return normalized || "download";
}

function saveGeneratedFileWithBrowser(
  input: SaveGeneratedFileInput,
): SaveGeneratedFileResult {
  if (typeof document === "undefined") {
    return {
      status: "failed",
      message: `${resolveKindLabel(input.kindLabel)}保存失败，请稍后再试。`,
    };
  }

  const blob = new Blob([input.contents], {
    type: input.mimeType?.trim() || "application/octet-stream",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = normalizeGeneratedFileName(input.fileName);
  anchor.rel = "noreferrer";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);

  return {
    status: "started",
    message: `${resolveKindLabel(input.kindLabel)}开始下载。`,
  };
}

async function saveGeneratedFileWithNativeShell(
  input: SaveGeneratedFileInput,
): Promise<SaveGeneratedFileResult> {
  const kindLabel = resolveKindLabel(input.kindLabel);
  const mimeType = input.mimeType?.trim() || "application/octet-stream";
  const result = await shareFileWithNativeShell({
    blob: new Blob([input.contents], {
      type: mimeType,
    }),
    fileName: normalizeGeneratedFileName(input.fileName),
    mimeType,
    title: input.dialogTitle,
  });

  if (!result.shared) {
    return {
      status: "failed",
      message: `${kindLabel}保存失败，请稍后再试。`,
    };
  }

  return {
    status: "started",
    message: `${kindLabel}已打开系统分享面板，可继续保存到文件或转发给其他应用。`,
  };
}

export async function saveGeneratedFile(
  input: SaveGeneratedFileInput,
): Promise<SaveGeneratedFileResult> {
  const fileName = normalizeGeneratedFileName(input.fileName);
  if (isNativeMobileBridgeAvailable()) {
    return saveGeneratedFileWithNativeShell({
      ...input,
      fileName,
    });
  }

  return saveGeneratedFileWithBrowser({
    ...input,
    fileName,
  });
}
