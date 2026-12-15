// The shop's rent wallet: a separate hot wallet used only to pay Marketapp
// rents. Marketapp requires the transaction to be sent from the same wallet the
// API token was issued for, so the server signs it.
//
// Secrets (Supabase Edge Function secrets only, never in the repo or client):
//   RENT_WALLET_MNEMONIC  24 words (TON standard) or a 12/18/24-word BIP39
//                         phrase (Tonkeeper 12 words, Trust, Bitget, ...)
//   RENT_WALLET_VERSION   v5r1 (default; Tonkeeper / Wallet W5) | v4r2 | v3r2
//                         | auto (try all, needs RENT_WALLET_ADDRESS)
//   RENT_WALLET_ADDRESS   its address; the server refuses to sign if the words
//                         give a different wallet. Required for BIP39 phrases:
//                         the derivation path is picked by matching it.
//
// Keep only a small working float on this wallet.
//
// Seqno is serialised through a DB lease (hm_rent_wallet_acquire), so two
// function instances never sign with the same seqno.

import { deriveEd25519Path, keyPairFromSeed, mnemonicToPrivateKey, mnemonicValidate, sha256, sign, type KeyPair } from "npm:@ton/crypto@3.3.0";
import { Buffer } from "node:buffer";
import { mnemonicToSeedSync, validateMnemonic } from "npm:@scure/bip39@1.5.4";
import { wordlist } from "npm:@scure/bip39@1.5.4/wordlists/english";
import {
  Address, beginCell, Cell, external, internal, loadStateInit, SendMode, storeMessage, storeStateInit,
  WalletContractV3R2, WalletContractV4, WalletContractV5R1,
} from "npm:@ton/ton@15.2.1";
import { db, rpc } from "./db.ts";
import { TonApiError, tonapi } from "./ton.ts";
import type { TonTx } from "./marketapp.ts";

type Contract = WalletContractV5R1 | WalletContractV4 | WalletContractV3R2;

interface Loaded {
  contract: Contract;
  key: KeyPair;
  raw: string;
  friendly: string;
  version: string;
}

let cached: Promise<Loaded> | null = null;

export class WalletError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export function walletConfigured(): boolean {
  return !!Deno.env.get("RENT_WALLET_MNEMONIC");
}

// BIP39 derivation paths used by TON wallets for 12/24-word phrases
// (SLIP-0010 ed25519, all hardened). The one that gives RENT_WALLET_ADDRESS wins.
const BIP39_PATHS: number[][] = [[44, 607, 0], [44, 607, 0, 0, 0], [44, 607, 0, 0]];

function makeContract(version: string, key: KeyPair): Contract {
  return version === "v4r2"
    ? WalletContractV4.create({ workchain: 0, publicKey: key.publicKey })
    : version === "v3r2"
    ? WalletContractV3R2.create({ workchain: 0, publicKey: key.publicKey })
    : WalletContractV5R1.create({ workchain: 0, publicKey: key.publicKey });
}

/** Candidate key pairs for the phrase: TON-native first, then BIP39 paths. */
async function candidateKeys(words: string[]): Promise<{ key: KeyPair; how: string }[]> {
  const out: { key: KeyPair; how: string }[] = [];
  if (words.length === 24 && await mnemonicValidate(words)) {
    out.push({ key: await mnemonicToPrivateKey(words), how: "ton" });
  }
  const phrase = words.join(" ");
  if (validateMnemonic(phrase, wordlist)) {
    const seed = Buffer.from(mnemonicToSeedSync(phrase));
    for (const path of BIP39_PATHS) {
      out.push({ key: keyPairFromSeed(await deriveEd25519Path(seed, path)), how: "bip39 m/" + path.map((i) => i + "'").join("/") });
    }
  }
  return out;
}

export function loadWallet(): Promise<Loaded> {
  if (cached) return cached;
  cached = (async () => {
    const words = (Deno.env.get("RENT_WALLET_MNEMONIC") ?? "").trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (![12, 15, 18, 21, 24].includes(words.length)) {
      throw new WalletError("wallet_not_configured", `RENT_WALLET_MNEMONIC: нужно 12 или 24 слова, указано ${words.length}`);
    }
    const keys = await candidateKeys(words);
    if (!keys.length) throw new WalletError("wallet_not_configured", "RENT_WALLET_MNEMONIC: слова не похожи на сид-фразу (проверьте опечатки и порядок)");

    const vEnv = (Deno.env.get("RENT_WALLET_VERSION") ?? "").toLowerCase().trim();
    const norm = vEnv === "v4" ? "v4r2" : vEnv === "v3" ? "v3r2" : vEnv === "w5" || vEnv === "v5" ? "v5r1" : vEnv;
    const versions = norm && norm !== "auto" ? [norm] : ["v5r1", "v4r2", "v3r2"];

    const expectRaw = (() => {
      const e = Deno.env.get("RENT_WALLET_ADDRESS");
      if (!e) return null;
      try { return Address.parse(e.trim()).toRawString(); } catch {
        throw new WalletError("wallet_not_configured", "RENT_WALLET_ADDRESS: неверный адрес");
      }
    })();

    if (!expectRaw) {
      // Without an address only the unambiguous case is allowed:
      // a TON-standard 24-word phrase with an explicit or default version.
      if (keys[0].how !== "ton" || (norm === "auto")) {
        throw new WalletError("wallet_not_configured", "Для этой сид-фразы укажите RENT_WALLET_ADDRESS: по нему сервер найдёт нужный кошелёк");
      }
      const version = versions[0];
      const contract = makeContract(version, keys[0].key);
      return { contract, key: keys[0].key, raw: contract.address.toRawString(), friendly: contract.address.toString({ bounceable: false, urlSafe: true }), version };
    }

    for (const k of keys) {
      for (const version of versions) {
        const contract = makeContract(version, k.key);
        if (contract.address.toRawString() === expectRaw) {
          return { contract, key: k.key, raw: expectRaw, friendly: contract.address.toString({ bounceable: false, urlSafe: true }), version };
        }
      }
    }
    throw new WalletError(
      "wallet_mismatch",
      `Сид-фраза не даёт кошелёк RENT_WALLET_ADDRESS (проверено версий: ${versions.join(", ")}). Проверьте адрес и слова` +
        (vEnv && vEnv !== "auto" ? " или уберите RENT_WALLET_VERSION" : "") + ".",
    );
  })();
  cached.catch(() => { cached = null; });
  return cached;
}

/** Account state of the wallet via tonapi. */
export async function walletState(): Promise<{ address: string; version: string; balanceNano: bigint; status: string }> {
  const w = await loadWallet();
  try {
    const a = await tonapi<{ balance: number | string; status: string }>(`/v2/accounts/${encodeURIComponent(w.raw)}`);
    return { address: w.friendly, version: w.version, balanceNano: BigInt(a.balance ?? 0), status: a.status ?? "unknown" };
  } catch (e) {
    if (e instanceof TonApiError && e.status === 404) return { address: w.friendly, version: w.version, balanceNano: 0n, status: "nonexist" };
    throw e;
  }
}

export async function currentSeqno(): Promise<number> {
  const w = await loadWallet();
  try {
    const r = await tonapi<{ seqno: number }>(`/v2/wallet/${encodeURIComponent(w.raw)}/seqno`);
    if (typeof r.seqno !== "number") throw new TonApiError("tonapi: нет seqno");
    return r.seqno;
  } catch (e) {
    // A wallet that never sent anything has no code yet: seqno 0.
    if (e instanceof TonApiError && (e.status === 404 || e.status === 400)) {
      const s = await walletState();
      if (s.status === "uninit" || s.status === "nonexist") return 0;
    }
    throw e;
  }
}

/** Signs the Marketapp transaction with the given seqno. Pure, no network. */
export async function signTx(tx: TonTx, seqno: number): Promise<{ boc: string; hash: string }> {
  const w = await loadWallet();
  const messages = tx.messages.map((m) => {
    const to = Address.parse(m.address);
    return internal({
      to,
      value: BigInt(m.amount),
      bounce: Address.isFriendly(m.address) ? Address.parseFriendly(m.address).isBounceable : true,
      body: m.payload ? Cell.fromBase64(m.payload) : undefined,
      init: m.stateInit ? loadStateInit(Cell.fromBase64(m.stateInit).beginParse()) : undefined,
    });
  });
  const args = {
    seqno,
    secretKey: w.key.secretKey,
    sendMode: SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS,
    timeout: tx.validUntil,
    messages,
  };
  // deno-lint-ignore no-explicit-any
  const body: Cell = (w.contract as any).createTransfer(args);
  const ext = beginCell()
    .store(storeMessage(external({ to: w.contract.address, init: seqno === 0 ? w.contract.init : undefined, body })))
    .endCell();
  return { boc: ext.toBoc().toString("base64"), hash: ext.hash().toString("hex") };
}

export async function broadcast(boc: string): Promise<void> {
  await tonapi(`/v2/blockchain/message`, { method: "POST", body: { boc }, timeoutMs: 15_000 });
}

/**
 * Signs and sends one Marketapp transaction from the rent wallet.
 *
 * A DB lease serialises signing. A sent message stays "pending" until the
 * wallet's seqno moves past it or its validUntil passes; until then a new
 * transfer would reuse the seqno and one of them would fail, so the call
 * answers `wallet_busy` and the caller retries later.
 *
 * `beforeSend(seqno, hash)` runs after signing and before broadcast: the order
 * records the seqno, so a crash after it can still be resolved from the chain.
 */
export async function sendTx(holder: string, tx: TonTx, beforeSend: (seqno: number, hash: string) => Promise<void>): Promise<{ seqno: number; hash: string; boc: string }> {
  const got = await rpc<boolean>("hm_rent_wallet_acquire", { p_holder: holder, p_seconds: 60 });
  if (!got) throw new WalletError("wallet_busy", "Кошелёк магазина занят другой операцией");
  try {
    const seqno = await currentSeqno();
    const { data: lock } = await db().from("rent_wallet_lock").select("pending_seqno, pending_until").eq("id", 1).single();
    if (lock?.pending_seqno != null && seqno <= Number(lock.pending_seqno) && lock.pending_until && new Date(lock.pending_until).getTime() > Date.now()) {
      throw new WalletError("wallet_busy", "Предыдущая транзакция кошелька ещё не подтверждена");
    }
    if (tx.validUntil * 1000 < Date.now() + 15_000) throw new WalletError("tx_expired", "Транзакция устарела");
    const signed = await signTx(tx, seqno);
    await beforeSend(seqno, signed.hash);
    await db().from("rent_wallet_lock").update({ pending_seqno: seqno, pending_until: new Date(tx.validUntil * 1000).toISOString() }).eq("id", 1);
    await broadcast(signed.boc);
    return { seqno, hash: signed.hash, boc: signed.boc };
  } finally {
    await rpc("hm_rent_wallet_release", { p_holder: holder }).catch(() => {});
  }
}

// ----------------------------------------------- TON Connect identity
// Fragment (fragment.com) links the shop wallet to its session the way a
// browser wallet does: the wallet's account (address, public key, state init)
// and a ton_proof signature. Only signatures leave the server, never the key.

/** TON Connect "account" of the shop wallet. */
export async function walletAccount(): Promise<{ address: string; publicKey: string; chain: string; walletStateInit: string }> {
  const w = await loadWallet();
  const init = beginCell().store(storeStateInit(w.contract.init)).endCell();
  return {
    address: w.raw,
    publicKey: Buffer.from(w.key.publicKey).toString("hex"),
    chain: "-239",
    walletStateInit: init.toBoc().toString("base64"),
  };
}

/** TON Connect ton_proof (ton-proof-item-v2) signed by the shop wallet. */
export async function tonProofSign(payload: string, timestamp: number, domain: string) {
  const w = await loadWallet();
  const addr = w.contract.address;
  const d = Buffer.from(domain, "utf8");
  const wc = Buffer.alloc(4); wc.writeInt32BE(addr.workChain);
  const dl = Buffer.alloc(4); dl.writeUInt32LE(d.length);
  const ts = Buffer.alloc(8); ts.writeBigUInt64LE(BigInt(timestamp));
  const msg = Buffer.concat([Buffer.from("ton-proof-item-v2/"), wc, addr.hash, dl, d, ts, Buffer.from(payload, "utf8")]);
  const digest = await sha256(Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from("ton-connect"), await sha256(msg)]));
  const signature = sign(digest, w.key.secretKey);
  return {
    timestamp,
    domain: { lengthBytes: d.length, value: domain },
    payload,
    signature: Buffer.from(signature).toString("base64"),
  };
}

/** Raw address of the shop wallet. */
export async function walletRaw(): Promise<string> {
  return (await loadWallet()).raw;
}
