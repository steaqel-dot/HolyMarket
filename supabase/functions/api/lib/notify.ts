// Telegram notifications to the shop's admins (ADMIN_TELEGRAM_IDS) via the
// same bot. An admin must have started the bot once to receive messages.

import { rpc } from "./db.ts";
import { adminIds } from "./auth.ts";

/**
 * Sends `text` to every admin. `throttleKey` limits a kind of alert to one
 * per `everySeconds` across all function instances (DB rate bucket).
 */
export async function notifyAdmins(text: string, throttleKey?: string, everySeconds = 3600): Promise<void> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const ids = [...adminIds()];
  if (!token || !ids.length) return;
  try {
    if (throttleKey) {
      const ok = await rpc<boolean>("hm_rate_take", { p_bucket: `notify:${throttleKey}`, p_limit: 1, p_window_seconds: everySeconds });
      if (!ok) return;
    }
    await Promise.all(ids.map(async (chatId) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      try {
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
        });
      } finally {
        clearTimeout(t);
      }
    }));
  } catch (e) {
    console.error("notifyAdmins failed", e);
  }
}
