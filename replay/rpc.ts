// Read-only Solana JSON-RPC over plain fetch (4 methods). No signing method exists in this module.
// REUSE: raw fetch JSON-RPC instead of @solana/kit: three read calls do not justify a dependency in the browser bundle.

/** Browser default: the site's read-only relay (functions/api/rpc.ts). Public RPCs refuse browser Origins (403). */
export const DEFAULT_RPC = "/api/rpc";
/** Full URL for Node scripts and tests (answers calls without an Origin header). */
export const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
/** Token-2022 (many pump.fun-era mints). Checked 2026-12-04: owner of 9 of 100 inactive Solana mints sampled. */
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const TOKEN_PROGRAMS = [TOKEN_PROGRAM, TOKEN_2022_PROGRAM] as const;

/** One entry of getTokenAccountsByOwner (jsonParsed), the fields replay reads. */
export interface RpcTokenAccount {
  pubkey: string;
  account: {
    owner?: string;
    data: {
      program?: string;
      parsed: {
        type?: string;
        info: {
          mint: string;
          owner: string;
          state?: string;
          tokenAmount: { amount: string; decimals: number; uiAmount?: number | null; uiAmountString?: string };
        };
      };
    };
  };
}

export interface RpcSignature {
  signature: string;
  slot?: number;
  blockTime: number | null;
  err?: unknown;
}

/** One pre/post token balance of a jsonParsed transaction. */
export interface RpcTokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string; decimals: number };
}

/** getTransaction (jsonParsed), only the fields replay reads: when, did it fail, token balances before and after. */
export interface RpcTransaction {
  blockTime: number | null;
  meta: { err: unknown; preTokenBalances?: RpcTokenBalance[]; postTokenBalances?: RpcTokenBalance[] } | null;
}

/** Keeps only the wallet's own token balances (what replay needs), so the cached sample stays small. */
export function trimTransaction(tx: RpcTransaction | null, owner: string): RpcTransaction | null {
  if (!tx) return null;
  const keep = (list?: RpcTokenBalance[]) => (list ?? []).filter((b) => b.owner === owner)
    .map((b) => ({ accountIndex: b.accountIndex, mint: b.mint, owner: b.owner, uiTokenAmount: { amount: b.uiTokenAmount.amount, decimals: b.uiTokenAmount.decimals } }));
  return { blockTime: tx.blockTime, meta: tx.meta ? { err: tx.meta.err ?? null, preTokenBalances: keep(tx.meta.preTokenBalances), postTokenBalances: keep(tx.meta.postTokenBalances) } : null };
}

/** The read-only surface replay needs. Live RPC and the cached sample wallet both implement it. */
export interface WalletRpc {
  readonly endpoint: string;
  getTokenAccountsByOwner(owner: string, programId: string): Promise<RpcTokenAccount[]>;
  getSignaturesForAddress(address: string, limit: number): Promise<RpcSignature[]>;
  /** Parsed transaction, or null when the node no longer has it. Optional: older cached wallets lack it. */
  getTransaction?(signature: string): Promise<RpcTransaction | null>;
}

/** HTTP-level refusal (403 / 429 / 503 relay not configured or upstream busy / other). `status` drives the cached fallback. */
export class RpcHttpError extends Error {
  readonly status: number;
  readonly method: string;
  constructor(status: number, method: string) {
    super(`Solana RPC ${method}: HTTP ${status}`);
    this.status = status;
    this.method = method;
    this.name = "RpcHttpError";
  }
}

export class RpcError extends Error {
  readonly code: number | undefined;
  readonly method: string;
  constructor(code: number | undefined, method: string, message: string) {
    super(`Solana RPC ${method}: ${message}`);
    this.code = code;
    this.method = method;
    this.name = "RpcError";
  }
}

export interface HttpRpcOptions {
  endpoint?: string;
  /** Requests per second across all calls of this client. Default 4 (public RPC is strict). */
  ratePerSec?: number;
  fetch?: typeof fetch;
  /** Injected clock for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Retries after HTTP 429 (backoff 1 s, 2 s, 4 s or Retry-After up to 8 s; a longer Retry-After throws at once). Default 3. */
  retries?: number;
}

export class HttpRpc implements WalletRpc {
  readonly endpoint: string;
  private readonly gapMs: number;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly retries: number;
  private next = 0;
  private id = 0;

  constructor(opts: HttpRpcOptions = {}) {
    this.endpoint = opts.endpoint ?? DEFAULT_RPC;
    this.gapMs = 1000 / (opts.ratePerSec ?? 4);
    this.doFetch = opts.fetch ?? ((...a) => fetch(...a));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.retries = opts.retries ?? 3;
  }

  private async call<T>(method: string, params: unknown[]): Promise<T> {
    const now = Date.now();
    const wait = Math.max(0, this.next - now);
    this.next = Math.max(now, this.next) + this.gapMs;
    if (wait > 0) await this.sleep(wait);
    const body0 = JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params });
    let res: Response;
    // A 429 mid-replay used to drop the remaining signature lookups, so those coins entered at their first price day and a
    // live replay disagreed with the cached one for the same wallet. Retry 429 a few times, honouring a short Retry-After.
    for (let attempt = 0; ; attempt++) {
      res = await this.doFetch(this.endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: body0 });
      if (res.status !== 429 || attempt >= this.retries) break;
      const after = Number(res.headers?.get?.("retry-after"));
      // A long Retry-After (the relay sends 60 s) means every retry would land inside the limiter window: fall back at once.
      if (Number.isFinite(after) && after > 8) break;
      await this.sleep(Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * 2 ** attempt);
    }
    if (!res.ok) throw new RpcHttpError(res.status, method);
    const body = (await res.json()) as { result?: T; error?: { code?: number; message?: string } };
    if (body.error) throw new RpcError(body.error.code, method, body.error.message ?? "error");
    return body.result as T;
  }

  async getTokenAccountsByOwner(owner: string, programId: string): Promise<RpcTokenAccount[]> {
    const r = await this.call<{ value: RpcTokenAccount[] }>("getTokenAccountsByOwner", [
      owner,
      { programId },
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    return r.value;
  }

  async getSignaturesForAddress(address: string, limit: number): Promise<RpcSignature[]> {
    return this.call<RpcSignature[]>("getSignaturesForAddress", [address, { limit, commitment: "confirmed" }]);
  }

  async getTransaction(signature: string): Promise<RpcTransaction | null> {
    return this.call<RpcTransaction | null>("getTransaction", [signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
  }
}

/** Cached RPC answers for one wallet (public/sample-wallet/wallet.json). */
export interface CachedWallet {
  address: string;
  /** ISO time the answers were fetched. Shown as "cached on <date>", never as live. */
  fetchedAt: string;
  endpoint: string;
  why?: string;
  tokenAccounts: Record<string, RpcTokenAccount[]>;
  /** Token account -> getSignaturesForAddress answer (trimmed fields). */
  signatures: Record<string, RpcSignature[]>;
  signatureLimit: number;
  /** Mint -> before (unix s, UTC day) -> [timestamp, close] pairs: the /api/token-ohlcv answers the live replay of this
   *  wallet would get, so the cached and live replays price the same coins (replay/fetch-sample-prices.ts). */
  ohlcv?: Record<string, Record<string, [number, number][]>>;
  /** Signature -> getTransaction answer trimmed to the wallet's own token balances (replay/fetch-sample-txs.ts). */
  transactions?: Record<string, RpcTransaction | null>;
}

/** Serves a CachedWallet through the WalletRpc surface, so live and cached replays share one code path. */
export class CachedRpc implements WalletRpc {
  readonly endpoint: string;
  readonly cached: CachedWallet;
  constructor(cached: CachedWallet) {
    this.cached = cached;
    this.endpoint = `cache:${cached.endpoint}`;
  }
  async getTokenAccountsByOwner(owner: string, programId: string): Promise<RpcTokenAccount[]> {
    if (owner !== this.cached.address) throw new Error(`cached wallet is ${this.cached.address}, not ${owner}`);
    return this.cached.tokenAccounts[programId] ?? [];
  }
  async getSignaturesForAddress(address: string, limit: number): Promise<RpcSignature[]> {
    return (this.cached.signatures[address] ?? []).slice(0, limit);
  }
  async getTransaction(signature: string): Promise<RpcTransaction | null> {
    const t = this.cached.transactions;
    if (!t || !(signature in t)) throw new Error(`transaction ${signature.slice(0, 8)}... not in the cached sample`);
    return t[signature] ?? null;
  }
}
