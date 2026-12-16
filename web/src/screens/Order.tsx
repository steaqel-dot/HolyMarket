import { useCallback, useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, ApiError, type Order } from "../api";
import { dateTime } from "../format";
import { money } from "../money";
import { openLink } from "../tg";
import { Copy, Mark, Notice, toast } from "../ui/kit";
import { Holi } from "../ui/HoliLazy";

const FINAL = new Set(["completed", "refunded"]);

export function OrderScreen({ id, nav, active }: { id: string; nav: Nav; active: boolean }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [code, setCode] = useState<{ code: string | null; text: string | null } | null>(null);
  const timer = useRef<number>();

  const load = useCallback(async () => {
    try {
      const r = await api<{ order: Order }>(`/accounts/orders/${id}`);
      setOrder((prev) => {
        if (prev && !FINAL.has(prev.status) && FINAL.has(r.order.status)) {
          nav.refreshMe();
          toast(r.order.status === "completed" ? "Аккаунт получен" : "Покупка не состоялась, деньги вернулись", r.order.status === "completed" ? "ok" : "err");
        }
        return r.order;
      });
      setError(null);
    } catch (e) { setError(e as ApiError); }
  }, [id, nav]);

  useEffect(() => { load(); }, [load]);
  // Poll while the purchase is being verified.
  useEffect(() => {
    clearTimeout(timer.current);
    if (active && order && !FINAL.has(order.status)) timer.current = window.setTimeout(load, 4000);
    return () => clearTimeout(timer.current);
  }, [order, active, load]);

  const action = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try { await fn(); } catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(null); }
  };

  if (error && !order) return <Notice title="Заказ не найден" text={error.message} action="К покупкам" onAction={() => nav.tab({ name: "orders" })} />;
  if (!order) return <div className="band"><div className="sk line w70" style={{ height: 28 }} /></div>;
  const c = order.credentials;
  // Holi celebrates only a purchase made just now, not every visit to an old order.
  const fresh = Date.now() - new Date(order.createdAt).getTime() < 5 * 60_000;

  return (
    <article className="order">
      {order.status === "completed" && (
        <div className="success band">
          {fresh
            ? <Holi size={104} emotion="excited" greet="jump" />
            : <svg className="success-ring" viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="36" /><path d="M26 41l9 9 19-20" /></svg>}
          <h1>Покупка завершена</h1>
          <p className="muted small">Данные для входа ниже. Смените пароль сразу после входа.</p>
        </div>
      )}
      <div className="item-hero band">
        <Mark mark={order.mark} image={order.image} cat={order.category} size={64} />
        <div className="item-head">
          <p className="muted small">{order.categoryTitle} · {dateTime(order.createdAt)}</p>
          <h1>{order.title}</h1>
          <p><span className={`status ${order.status}`}>{order.statusLabel}</span> <span className="muted">· {money(order.price)}</span></p>
        </div>
      </div>

      {!FINAL.has(order.status) && (
        <div className="band"><div className="progress-note">
          <span className="pulse" aria-hidden="true" />
          <div>
            <p>Проверяем покупку</p>
            <p className="small muted">Средства зарезервированы. Если лот не будет куплен, они вернутся на баланс автоматически.</p>
          </div>
        </div></div>
      )}

      {order.status === "refunded" && (
        <div className="band"><div className="alert">{order.error ?? "Покупка не состоялась"}. {money(order.price)} возвращены на баланс.</div></div>
      )}

      {order.status === "completed" && (
        <section className="band">
          <div className="sec-head">
            <h2>Данные для входа</h2>
            {c && <button className="link" onClick={() => setReveal(!reveal)}>{reveal ? "Скрыть" : "Показать"}</button>}
          </div>
          {c ? (
            <div className="creds">
              {c.login && <Cred label="Логин" value={c.login} />}
              {c.password && <Cred label="Пароль" value={c.password} hidden={!reveal} />}
              {c.raw && <Cred label="Строкой" value={c.raw} hidden={!reveal} />}
              {c.email && (
                <>
                  <p className="creds-sub">Почта</p>
                  {c.email.login && <Cred label="Адрес" value={c.email.login} />}
                  {c.email.password && <Cred label="Пароль" value={c.email.password} hidden={!reveal} />}
                </>
              )}
              {c.tempEmail && <Cred label="Временная почта" value={c.tempEmail} />}
              {c.accountLinks.length > 0 && (
                <div className="links">{c.accountLinks.map((l) => <button key={l.link} className="link" onClick={() => openLink(l.link)}>{l.text}</button>)}</div>
              )}
            </div>
          ) : (
            <Notice title="Данные ещё не получены" text="Данные пришли не сразу. Запросите их повторно." />
          )}

          <div className="actions">
            {order.actions.emailCode && (
              <button className="btn ghost" disabled={!!busy} onClick={() => action("email", async () => {
                setCode(await api(`/accounts/orders/${order.id}/code`, { method: "POST", body: { type: "email" } }));
              })}>{busy === "email" ? "Ждём письмо…" : "Код из почты"}</button>
            )}
            {order.actions.steamGuard && (
              <button className="btn ghost" disabled={!!busy} onClick={() => action("guard", async () => {
                setCode(await api(`/accounts/orders/${order.id}/code`, { method: "POST", body: { type: "steam_guard" } }));
              })}>{busy === "guard" ? "Запрашиваем…" : "Код Steam Guard"}</button>
            )}
            {order.actions.telegramCode && (
              <button className="btn ghost" disabled={!!busy} onClick={() => action("tg", async () => {
                setCode(await api(`/accounts/orders/${order.id}/code`, { method: "POST", body: { type: "telegram" } }));
              })}>{busy === "tg" ? "Запрашиваем…" : "Код входа Telegram"}</button>
            )}
            <button className="btn ghost" disabled={!!busy} onClick={() => action("refresh", async () => {
              const r = await api<{ order: Order }>(`/accounts/orders/${order.id}/refresh`, { method: "POST" });
              setOrder(r.order); toast("Данные обновлены");
            })}>{busy === "refresh" ? "Обновляем…" : "Обновить данные"}</button>
          </div>

          {code && (
            <div className="code-box">
              {code.code && <><p className="code">{code.code}</p><Copy value={code.code} /></>}
              {code.text && <p className="small muted pre">{code.text}</p>}
            </div>
          )}
          <p className="small muted">Смените пароль и почту сразу после входа. Данные хранятся в зашифрованном виде и доступны только вам.</p>
        </section>
      )}

      {order.includes.length > 0 && (
        <section className="band"><h2>В комплекте</h2><ul className="includes">{order.includes.map((x) => <li key={x}>{x}</li>)}</ul></section>
      )}
      {order.characteristics.length > 0 && (
        <section className="band">
          <h2>Характеристики на момент покупки</h2>
          <dl className="specs">{order.characteristics.map((s) => <div key={s.label}><dt>{s.label}</dt><dd>{s.value}</dd></div>)}</dl>
        </section>
      )}
    </article>
  );
}

function Cred({ label, value, hidden }: { label: string; value: string; hidden?: boolean }) {
  return (
    <div className="cred">
      <span className="muted small">{label}</span>
      <code className={hidden ? "masked" : ""}>{hidden ? "•".repeat(Math.min(12, value.length)) : value}</code>
      <Copy value={value} />
    </div>
  );
}
