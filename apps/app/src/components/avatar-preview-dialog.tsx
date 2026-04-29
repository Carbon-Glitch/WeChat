import { useEffect } from "react";
import { X } from "lucide-react";
import { Button } from "@yinjie/ui";
import { resolveAvatarDisplaySource } from "../lib/avatar-image";

type AvatarPreviewDialogProps = {
  open: boolean;
  name: string;
  src?: string | null;
  subtitle?: string | null;
  onClose: () => void;
};

export function AvatarPreviewDialog({
  open,
  name,
  src,
  subtitle = null,
  onClose,
}: AvatarPreviewDialogProps) {
  useEffect(() => {
    if (!open) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  const previewSrc = resolveAvatarDisplaySource(name, src);

  return (
    <div
      className="fixed inset-0 z-[90] bg-[rgba(7,12,20,0.84)] backdrop-blur-md"
      onClick={onClose}
      role="presentation"
    >
      <div className="absolute right-4 top-4 z-[1] sm:right-5 sm:top-5">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-10 w-10 rounded-full border border-white/10 bg-white/10 text-white hover:bg-white/18"
          aria-label="关闭头像预览"
          onClick={onClose}
        >
          <X size={18} />
        </Button>
      </div>

      <div className="flex h-full items-center justify-center p-5 sm:p-8">
        <div
          className="w-full max-w-[420px] rounded-[32px] border border-white/10 bg-[rgba(255,255,255,0.08)] p-5 shadow-[0_28px_72px_rgba(0,0,0,0.35)] backdrop-blur-xl sm:p-6"
          onClick={(event) => event.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={`${name} 的头像预览`}
        >
          <div className="overflow-hidden rounded-[28px] border border-white/12 bg-[rgba(255,255,255,0.92)] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]">
            <img
              src={previewSrc}
              alt={name}
              className="aspect-square w-full rounded-[22px] object-cover"
            />
          </div>

          <div className="px-1 pb-1 pt-4 text-center">
            <div className="truncate text-[20px] font-medium text-white">
              {name}
            </div>
            <div className="mt-1 text-[12px] text-white/72">
              {subtitle?.trim() || "头像预览"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
