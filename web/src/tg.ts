// Thin wrapper over window.Telegram.WebApp with safe fallbacks for a browser.

type Btn = {
  setText(t: string): void; show(): void; hide(): void; enable(): void; disable(): void;
  showProgress(leaveActive?: boolean): void; hideProgress(): void;
  onClick(cb: () => void): void; offClick(cb: () => void): void;
  setParams?(p: Record<string, unknown>): void;
};

interface WebApp {
  initData: string;
  colorScheme: "light" | "dark";
  ready(): void; expand(): void;
  MainButton: Btn;
  BackButton: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  HapticFeedback?: { impactOccurred(s: string): void; notificationOccurred(s: string): void; selectionChanged(): void };
  setHeaderColor?(c: string): void; setBackgroundColor?(c: string): void;
  onEvent(e: string, cb: () => void): void;
  showAlert?(m: string): void;
  showConfirm?(m: string, cb: (ok: boolean) => void): void;
  openLink?(u: string): void;
  isVersionAtLeast?(v: string): boolean;
  disableVerticalSwipes?(): void;
  platform?: string;
  requestFullscreen?(): void;
}

declare global { interface Window { Telegram?: { WebApp?: WebApp } } }

export const wa: WebApp | undefined = window.Telegram?.WebApp?.initData ? window.Telegram.WebApp : undefined;
export const inTelegram = !!wa;
export const initData = wa?.initData ?? "";

export function haptic(kind: "light" | "medium" | "success" | "error" | "warning" | "select") {
  const h = wa?.HapticFeedback;
  if (!h) return;
  if (kind === "select") h.selectionChanged();
  else if (kind === "light" || kind === "medium") h.impactOccurred(kind);
  else h.notificationOccurred(kind);
}

export function openLink(url: string) {
  if (wa?.openLink) wa.openLink(url);
  else window.open(url, "_blank", "noopener");
}

export function setupTheme() {
  const apply = () => {
    // The store is always light, on a white background.
    document.documentElement.dataset.theme = "light";
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    try { wa?.setHeaderColor?.(bg); wa?.setBackgroundColor?.(bg); } catch { /* older clients */ }
  };
  apply();
  wa?.onEvent("themeChanged", apply);
  wa?.ready();
  wa?.expand();
  try { wa?.disableVerticalSwipes?.(); } catch { /* not supported */ }
  // Full screen on phones (Bot API 8.0+). Telegram's own buttons then float
  // over the top, so the layout keeps clear of --tg-*-safe-area-inset-top.
  const phone = wa?.platform === "ios" || wa?.platform === "android";
  if (phone && wa?.isVersionAtLeast?.("8.0")) {
    try { wa.requestFullscreen?.(); document.documentElement.classList.add("tg-full"); } catch { /* older clients */ }
  }
}

/** Native Telegram confirm dialog; window.confirm in a browser. */
export function confirmDialog(message: string): Promise<boolean> {
  if (wa?.showConfirm && wa.isVersionAtLeast?.("6.2")) return new Promise((r) => wa!.showConfirm!(message, r));
  return Promise.resolve(window.confirm(message));
}
