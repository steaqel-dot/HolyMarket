// Balance top-up with the buyer's own TON wallet (TON Connect).
// Loaded lazily: the TON Connect bundle is only fetched when this screen opens.
import { useCallback, useEffect, useRef, useState } from "react";
import { TonConnectUIProvider, useTonConnectUI, useTonWallet, type Wallet } from "@tonconnect/ui-react";
import type { Nav } from "../App";
import { api, ApiError, newKey } from "../api";
import { dateTime } from "../format";
import { money, useMoney } from "../money";
import { haptic, openLink } from "../tg";
import { Copy, Notice, Rows, toast } from "../ui/kit";
import { AnimatedMoney } from "../ui/parts";

const MANIFEST = new URL("tonconnect-manifest.json", new URL(import.meta.env.BASE_URL, location.href)).href;
const RETURN_URL = import.meta.env.VITE_TWA_RETURN_URL as `${string}://${string}` | undefined;

type Asset = "usdt" | "ton";
// TON is called Gram everywhere in the app; the network keeps its name (TON).
const COIN: Record<Asset, string> = { usdt: "USD₮", ton: "Gram" };

interface WalletInfo {
  enabled: boolean; minUsd: number; maxUsd: number; assets: Asset[]; shopAddress: string | null;
  wallet: { address: string; raw: string; linkedAt: string } | null;
}
interface Invoice {
  id: string; code: string; asset: Asset; fiat?: "USD" | "RUB"; amountUsd: number; amountCoin: string; rateUsd: number;
  status: "pending" | "paid" | "expired"; expiresAt: string; paidAt: string | null; creditedUsd: number;
  payTo: string; link: string; createdAt: string;
  tonconnect?: { validUntil: number; messages: { address: string; amount: string; payload?: string }[] } | null;
  tonconnectError?: string | null;
}

export default function TopUp({ nav, active }: { nav: Nav; active: boolean }) {
  return (
    <TonConnectUIProvider manifestUrl={MANIFEST} actionsConfiguration={RETURN_URL ? { twaReturnUrl: RETURN_URL } : undefined}>
      <TopUpInner nav={nav} active={active} />
    </TonConnectUIProvider>
  );
}

function TopUpInner({ nav, active }: { nav: Nav; active: boolean }) {
  const [info, setInfo] = useState<WalletInfo | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [history, setHistory] = useState<Invoice[] | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setInfo(await api<WalletInfo>("/wallet")); } catch (e) { setError(e as ApiError); }
    api<{ invoices: Invoice[] }>("/deposits").then((r) => setHistory(r.invoices)).catch(() => setHistory([]));
  }, []);
  useEffect(() => { if (active) load(); }, [active, load]);

  if (error && !info) return <Notice title="Не удалось открыть пополнение" text={error.message} action="Повторить" onAction={load} />;
  if (!info) return <Rows n={3} />;

  return (
    <div>
      <div className="hero band">
        <h1>Пополнение</h1>
        <p className="muted">Сейчас на балансе <b className="num" style={{ color: "var(--ink)" }}><AnimatedMoney value={nav.me?.balance ?? 0} /></b></p>
      </div>
      {!info.enabled ? (
        <Notice title="Пополнение пока недоступно" text="Магазин ещё не настроил приём платежей. Попробуйте позже." />
      ) : invoice ? (
        <InvoiceView invoice={invoice} setInvoice={setInvoice} onDone={() => { setInvoice(null); nav.refreshMe(); load(); }} />
      ) : (
        <>
          <NewInvoice info={info} onCreated={setInvoice} />
          <WalletBlock info={info} setInfo={setInfo} />
        </>
      )}
      {!invoice && history && history.length > 0 && (
        <section>
          <h2 className="band">История пополнений</h2>
          <div className="list">
            {history.map((i) => (
              <button key={i.id} className="row" onClick={() => setInvoice(i)}>
                <div className="row-main">
                  <div className="row-title">{i.amountCoin} {COIN[i.asset]}</div>
                  <div className="row-meta"><span className={`status ${STATUS_CLASS[i.status]}`}>{STATUS_LABEL[i.status]}</span><span className="muted">{dateTime(i.createdAt)}</span></div>
                </div>
                <div className={`row-price ${i.status === "paid" ? "pos" : ""}`}>{i.fiat === "RUB" /* invoice from before the switch to USD */
                  ? `${i.status === "paid" ? "+" : ""}${i.status === "paid" ? i.creditedUsd : i.amountUsd} ₽`
                  : i.status === "paid" ? `+${money(i.creditedUsd)}` : money(i.amountUsd)}</div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

const STATUS_LABEL = { pending: "Ожидает оплаты", paid: "Зачислено", expired: "Истёк" } as const;
const STATUS_CLASS = { pending: "processing", paid: "completed", expired: "refunded" } as const;

// ------------------------------------------------------------- wallet
function WalletBlock({ info, setInfo }: { info: WalletInfo; setInfo: (w: WalletInfo) => void }) {
  const [ui] = useTonConnectUI();
  const wallet = useTonWallet();
  const [busy, setBusy] = useState(false);
  const linking = useRef(false);

  // When the wallet comes back from the connect modal with a ton_proof, send it to the server.
  useEffect(() => {
    return ui.onStatusChange(async (w: Wallet | null) => {
      if (!w || !linking.current) return;
      linking.current = false;
      const tp = w.connectItems?.tonProof;
      if (!tp || !("proof" in tp)) {
        toast("Кошелёк не подтвердил владение адресом. Попробуйте другой кошелёк.", "err");
        await ui.disconnect().catch(() => {});
        setBusy(false);
        return;
      }
      try {
        const r = await api<WalletInfo>("/wallet/link", {
          method: "POST",
          body: { address: w.account.address, stateInit: w.account.walletStateInit, proof: tp.proof },
        });
        setInfo(r); haptic("success"); toast("Кошелёк подключён");
      } catch (e) {
        toast((e as ApiError).message, "err");
        await ui.disconnect().catch(() => {});
      } finally { setBusy(false); }
    });
  }, [ui, setInfo]);

  const connect = async () => {
    setBusy(true);
    try {
      if (ui.connected) await ui.disconnect();
      ui.setConnectRequestParameters({ state: "loading" });
      const { payload } = await api<{ payload: string }>("/wallet/proof-payload", { method: "POST" });
      ui.setConnectRequestParameters({ state: "ready", value: { tonProof: payload } });
      linking.current = true;
      await ui.openModal();
      // Closing the modal without connecting: release the button.
      const off = ui.onModalStateChange((s) => { if (s.status === "closed") { off(); if (!ui.connected) { linking.current = false; setBusy(false); } } });
    } catch (e) {
      linking.current = false; setBusy(false);
      toast((e as ApiError).message ?? "Не удалось открыть кошельки", "err");
    }
  };

  const linked = info.wallet;
  const sessionMatches = !!(linked && wallet && wallet.account.address === linked.raw);

  return (
    <section className="band">
      <h2>TON-кошелёк</h2>
      {linked ? (
        <>
          <dl className="specs">
            <div><dt>Адрес</dt><dd className="mono">{short(linked.address)}</dd></div>
            <div><dt>Подключён</dt><dd>{dateTime(linked.linkedAt)}</dd></div>
          </dl>
          {!sessionMatches && <p className="small muted">Чтобы оплатить в один шаг, откройте этот кошелёк ещё раз — или оплатите переводом по реквизитам.</p>}
          <div className="inline-form">
            {!sessionMatches && <button className="btn ghost" disabled={busy} onClick={connect}>{busy ? "Ждём кошелёк…" : "Открыть кошелёк"}</button>}
            <button className="btn ghost" disabled={busy} onClick={async () => {
              setBusy(true);
              try { setInfo(await api<WalletInfo>("/wallet", { method: "DELETE" })); await ui.disconnect().catch(() => {}); toast("Кошелёк отвязан"); }
              catch (e) { toast((e as ApiError).message, "err"); } finally { setBusy(false); }
            }}>Отвязать</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">Подключите TON-кошелёк (Telegram Wallet, Tonkeeper и другие): перевод откроется в нём уже заполненным, останется подтвердить.</p>
          <button className="btn ghost wide" disabled={busy} onClick={connect}>{busy ? "Ждём кошелёк…" : "Подключить кошелёк"}</button>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------ invoice
const PRESETS = { usd: [5, 10, 25, 50], gram: [2, 5, 10, 25] };

function NewInvoice({ info, onCreated }: { info: WalletInfo; onCreated: (i: Invoice) => void }) {
  const [ui] = useTonConnectUI();
  const wallet = useTonWallet();
  const [asset, setAsset] = useState<Asset>("usdt");
  const { tonUsd } = useMoney();
  // The amount is typed in the coin being paid: $ for USD₮, Gram for Gram.
  const unit = asset === "ton" && tonUsd ? "Gram" : "$";
  const presets = unit === "Gram" ? PRESETS.gram : PRESETS.usd;
  const [amount, setAmount] = useState(String(presets[1]));
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  // The balance is always credited in USD.
  const n = Number(amount);
  const usdAmount = Math.round((unit === "Gram" ? n * tonUsd! : n) * 100) / 100;
  const valid = Number.isFinite(n) && n > 0 && usdAmount >= info.minUsd && usdAmount <= info.maxUsd;
  const unitRef = useRef(unit);
  useEffect(() => { if (unitRef.current !== unit) { unitRef.current = unit; setAmount(String(presets[1])); } }, [unit]); // eslint-disable-line react-hooks/exhaustive-deps
  const canSign = !!(info.wallet && wallet && wallet.account.address === info.wallet.raw);

  const create = async () => {
    setBusy(true);
    try {
      const { invoice } = await api<{ invoice: Invoice }>("/deposits", { method: "POST", body: { asset, amountUsd: usdAmount, idempotencyKey: key.current } });
      key.current = newKey();
      onCreated(invoice);
      if (canSign && invoice.tonconnect) {
        await sendTx(ui, invoice);
      } else if (canSign && invoice.tonconnectError) {
        toast(invoice.tonconnectError, "err");
      }
    } catch (e) {
      toast((e as ApiError).message, "err");
    } finally { setBusy(false); }
  };

  return (
    <section className="band">
      <h2>Способ оплаты</h2>
      <div className="methods" role="radiogroup" aria-label="Способ оплаты">
        {info.assets.map((a) => (
          <button key={a} role="radio" aria-checked={asset === a} className={`method ${asset === a ? "on" : ""}`} onClick={() => { haptic("select"); setAsset(a); }}>
            <span className={`coin ${a}`} aria-hidden="true">{a === "usdt" ? "₮" : "G"}</span>
            <span className="mt"><b>{COIN[a]}</b><span className="small muted">{a === "usdt" ? "Сеть TON · 1:1 к доллару" : "Сеть TON · по курсу"}</span></span>
            <span className="radio" aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="amount">
        <label htmlFor="topup-amount" className="small muted">Зачислить на баланс</label>
        <div className="amount-input">
          {unit === "$" && <b>$</b>}
          <input id="topup-amount" inputMode="decimal" value={amount} style={{ width: `${Math.max(1, amount.length) + 0.6}ch` }} onChange={(e) => setAmount(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""))} />
          {unit === "Gram" && <b>Gram</b>}
        </div>
        <div className="chips">
          {presets.map((p) => (
            <button key={p} className={n === p ? "chip on" : "chip"} onClick={() => { haptic("select"); setAmount(String(p)); }}>{unit === "Gram" ? `${p} Gram` : `$${p}`}</button>
          ))}
        </div>
      </div>
      <p className="small muted" style={{ margin: "12px 0" }}>
        {unit === "Gram" && valid ? `≈ $${usdAmount.toFixed(2)} на баланс. ` : ""}
        От {money(info.minUsd)} до {money(info.maxUsd)}. {asset === "usdt" ? "USD₮ зачисляется 1:1 к доллару." : "Сумма в Gram считается по курсу и фиксируется на 30 минут."}
      </p>
      <button className="btn wide" disabled={!valid || busy} onClick={create}>
        {busy ? "Готовим счёт…" : canSign ? "Оплатить из кошелька" : "Получить реквизиты"}
      </button>
    </section>
  );
}

async function sendTx(ui: ReturnType<typeof useTonConnectUI>[0], invoice: Invoice) {
  if (!invoice.tonconnect) return;
  try {
    await ui.sendTransaction({ validUntil: invoice.tonconnect.validUntil, messages: invoice.tonconnect.messages });
    toast("Перевод отправлен, ждём подтверждения сети");
  } catch {
    toast("Перевод не подтверждён в кошельке", "err");
  }
}

function InvoiceView({ invoice, setInvoice, onDone }: { invoice: Invoice; setInvoice: (i: Invoice) => void; onDone: () => void }) {
  const [ui] = useTonConnectUI();
  const wallet = useTonWallet();
  const [now, setNow] = useState(Date.now());

  // Poll while the invoice waits for payment; the server scans the chain.
  useEffect(() => {
    if (invoice.status !== "pending") return;
    let stop = false;
    const tick = async () => {
      try {
        const { invoice: fresh } = await api<{ invoice: Invoice }>(`/deposits/${invoice.id}`);
        if (stop) return;
        if (fresh.status !== "pending") {
          setInvoice({ ...invoice, ...fresh });
          if (fresh.status === "paid") { haptic("success"); toast(`Зачислено ${money(fresh.creditedUsd)}`); }
        }
      } catch { /* keep polling */ }
    };
    const t = setInterval(tick, 4000);
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => { stop = true; clearInterval(t); clearInterval(c); };
  }, [invoice.id, invoice.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const left = Math.max(0, new Date(invoice.expiresAt).getTime() - now);
  const mm = String(Math.floor(left / 60000)).padStart(2, "0"), ss = String(Math.floor(left / 1000) % 60).padStart(2, "0");

  if (invoice.status === "paid") {
    return (
      <section className="band">
        <Notice title={`Зачислено ${money(invoice.creditedUsd)}`} text={`Платёж ${invoice.amountCoin} ${COIN[invoice.asset]} получен${invoice.paidAt ? ` ${dateTime(invoice.paidAt)}` : ""}.`} action="Готово" onAction={onDone} />
      </section>
    );
  }
  if (invoice.status === "expired") {
    return (
      <section className="band">
        <Notice title="Счёт истёк" text="Если вы уже отправили перевод, он не потеряется: платёж увидит администратор и зачислит его вручную." action="Новый счёт" onAction={onDone} />
      </section>
    );
  }

  return (
    <section className="band">
      <div className="amount" style={{ marginTop: 0 }}>
        <span className="small muted">К оплате</span>
        <p className="wallet-amount" style={{ marginTop: 0 }}>{invoice.amountCoin} <span className="muted" style={{ fontSize: 22 }}>{COIN[invoice.asset]}</span></p>
        <span className="small muted">Зачислим {money(invoice.amountUsd)} · счёт действует <span className="timer">{mm}:{ss}</span></span>
      </div>
      <div className="progress-note"><span className="pulse" />Ждём перевод в сети TON — обычно до минуты</div>

      {invoice.tonconnect && wallet && (
        <button className="btn wide" onClick={() => sendTx(ui, invoice)}>Открыть перевод в кошельке</button>
      )}
      {invoice.tonconnectError && <p className="alert">{invoice.tonconnectError}</p>}

      <h3>Или переведите вручную</h3>
      <dl className="specs">
        <div><dt>Сеть</dt><dd>TON</dd></div>
        <div><dt>Монета</dt><dd>{COIN[invoice.asset]}{invoice.asset === "usdt" ? " (jetton)" : ""}</dd></div>
        <div><dt>Сумма</dt><dd className="mono">{invoice.amountCoin} <Copy value={invoice.amountCoin} /></dd></div>
        <div><dt>Адрес</dt><dd className="mono">{short(invoice.payTo)} <Copy value={invoice.payTo} /></dd></div>
        <div><dt>Комментарий</dt><dd className="mono"><b>{invoice.code}</b> <Copy value={invoice.code} /></dd></div>
      </dl>
      <p className="small muted">Комментарий обязателен — по нему мы находим ваш платёж. Без него или с другой монетой зачисление пройдёт только после проверки администратором.</p>
      <button className="btn ghost wide" onClick={() => openLink(invoice.link)}>Открыть ссылку на оплату</button>
      <button className="btn ghost wide" onClick={onDone}>Назад</button>
    </section>
  );
}

function short(a: string) { return a.length > 16 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a; }
