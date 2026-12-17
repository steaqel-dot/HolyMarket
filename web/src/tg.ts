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

// Colour theme: white by default, black on request (Профиль → Настройки).
export type Theme = "light" | "dark";
const THEME_KEY = "hm.theme";
const themeSubs = new Set<() => void>();
export function getTheme(): Theme {
  try { return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light"; } catch { return "light"; }
}
function applyTheme() {
  const t = getTheme();
  document.documentElement.dataset.theme = t;
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
  try { wa?.setHeaderColor?.(bg); wa?.setBackgroundColor?.(bg); } catch { /* older clients */ }
}
export function setTheme(t: Theme) {
  try { localStorage.setItem(THEME_KEY, t); } catch { /* private mode */ }
  applyTheme();
  themeSubs.forEach((f) => f());
}
export function subscribeTheme(f: () => void) { themeSubs.add(f); return () => { themeSubs.delete(f); }; }

export function setupTheme() {
  applyTheme();
  wa?.onEvent("themeChanged", applyTheme);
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
