import { lazy, Suspense, type PropsWithChildren } from "react";
import { MobileShell } from "../../components/mobile-shell";
import { useDesktopLayout } from "./use-desktop-layout";

const DesktopShell = lazy(async () => {
  const mod = await import("./desktop-shell");
  return { default: mod.DesktopShell };
});

export function AppShell({ children }: PropsWithChildren) {
  const isDesktopLayout = useDesktopLayout();

  if (isDesktopLayout) {
    return (
      <Suspense fallback={<div className="h-dvh w-full bg-[color:var(--bg-canvas)]" />}>
        <DesktopShell>{children}</DesktopShell>
      </Suspense>
    );
  }

  return <MobileShell>{children}</MobileShell>;
}
