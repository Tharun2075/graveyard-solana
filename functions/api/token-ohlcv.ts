// Cloudflare Pages Function: GET /api/token-ohlcv?mint=<base58>[&before=<unix seconds>]
// Proxies Coingecko Pro "Token OHLCV Chart by Token Address" (daily, Solana) so the key stays server side.
// Upstream (probe/PROBE.md section 1, docs read 2026-12-04):
//   GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/{mint}/ohlcv/day
//       ?include_inactive_source=true&limit=1000&currency=usd[&before_timestamp=<unix>]   header x-cg-pro-api-key
// Max 6-month range per call; page back with before = oldest timestamp - 1.
// The key is read from env.COINGECKO_PRO_API_KEY (wrangler pages secret put); it is never logged or echoed.
import { isSolanaAddress } from "../../replay/base58.ts";

export interface Env {
  COINGECKO_PRO_API_KEY?: string;
}

/** The parts of the Workers Cache API used here (caches.default). */
export interface EdgeCache {
  match(key: Request): Promise<Response | undefined>;
  put(key: Request, res: Response): Promise<void>;
}

export interface Deps {
  fetch: typeof fetch;
  cache: EdgeCache | null;
  waitUntil: (p: Promise<unknown>) => void;
  /** Soft limit per client IP per minute, per isolate. */
  perMinute?: number;
  now?: () => number;
}

const UPSTREAM = "https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens";
const TTL = 86_400;
const MIN_BEFORE = 1_577_836_800; // 2020-01-01 UTC
const ALLOWED = new Set(["mint", "before"]);
const hits = new Map<string, { minute: number; n: number }>();

export function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", ...extra },
  });
}

export async function handleTokenOhlcv(request: Request, env: Env, deps: Deps): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return json(405, { error: "GET only" }, { allow: "GET" });
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return json(403, { error: "cross-site requests are not allowed" });
  const url = new URL(request.url);
  for (const k of url.searchParams.keys()) {
    if (!ALLOWED.has(k)) return json(400, { error: `unknown parameter "${k.slice(0, 32)}"; allowed: mint, before` });
  }
  if (url.searchParams.getAll("mint").length > 1 || url.searchParams.getAll("before").length > 1) {
    return json(400, { error: "each parameter at most once" });
  }
  const mint = url.searchParams.get("mint") ?? "";
  if (!isSolanaAddress(mint)) return json(400, { error: "mint must be a Solana address (base58, 32-44 characters)" });
  const beforeRaw = url.searchParams.get("before");
  let beforeDay: number | null = null;
  if (beforeRaw !== null) {
    const nowSec = Math.floor((deps.now?.() ?? Date.now()) / 1000);
    const n = /^[0-9]{9,10}$/.test(beforeRaw) ? Number(beforeRaw) : NaN;
    if (!(n >= MIN_BEFORE && n <= nowSec + 86_400)) return json(400, { error: "before must be unix seconds between 2020-01-01 and tomorrow" });
    beforeDay = n - (n % 86_400); // round down to the UTC day so cache hits are shared
  }

  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const minute = Math.floor((deps.now?.() ?? Date.now()) / 60_000);
  const seen = hits.get(ip);
  const count = seen && seen.minute === minute ? seen.n + 1 : 1;
  hits.set(ip, { minute, n: count });
  if (hits.size > 5000) hits.clear();
  if (count > (deps.perMinute ?? 60)) return json(429, { error: "too many requests, try again in a minute" }, { "retry-after": "60" });

  const key = env.COINGECKO_PRO_API_KEY;
  if (!key) return json(503, { error: "price proxy not configured" });

  // Normalised cache key: same origin, fixed parameter order, nothing from the client's headers.
  const cacheKey = new Request(`${url.origin}/api/token-ohlcv?mint=${mint}${beforeDay !== null ? `&before=${beforeDay}` : ""}`, { method: "GET" });
  if (deps.cache) {
    const hit = await deps.cache.match(cacheKey);
    if (hit) {
      const r = new Response(hit.body, hit);
      r.headers.set("x-graveyard-cache", "HIT");
      return r;
    }
  }

  const params = new URLSearchParams({ include_inactive_source: "true", limit: "1000", currency: "usd" });
  if (beforeDay !== null) params.set("before_timestamp", String(beforeDay));
  let upstream: Response;
  try {
    upstream = await deps.fetch(`${UPSTREAM}/${mint}/ohlcv/day?${params}`, {
      headers: { accept: "application/json", "x-cg-pro-api-key": key },
    });
  } catch {
    return json(502, { error: "upstream unreachable" });
  }

  let res: Response;
  if (upstream.ok) {
    let body: { data?: { attributes?: { ohlcv_list?: unknown } }; meta?: { base?: Record<string, unknown> } };
    try {
      body = await upstream.json();
    } catch {
      return json(502, { error: "upstream sent invalid JSON" });
    }
    const list = body?.data?.attributes?.ohlcv_list;
    const ohlcv = Array.isArray(list) ? list.filter((c) => Array.isArray(c) && c.every((v) => typeof v === "number")) : [];
    const base = body?.meta?.base;
    res = json(200, {
      mint,
      before: beforeDay,
      ohlcv,
      base: base ? { name: base.name ?? null, symbol: base.symbol ?? null, coingecko_coin_id: base.coingecko_coin_id ?? null } : null,
      source: "On-chain data provided by GeckoTerminal (Coingecko API)",
    }, { "cache-control": `public, max-age=${TTL}, s-maxage=${TTL}`, "x-graveyard-cache": "MISS" });
  } else if (upstream.status === 404) {
    res = json(404, { mint, error: "no on-chain price data for this mint" }, { "cache-control": `public, max-age=${TTL}, s-maxage=${TTL}` });
  } else if (upstream.status === 429) {
    return json(503, { error: "price source busy, try again shortly" }, { "retry-after": "30" });
  } else {
    // Never pass the upstream body through: it is not ours to echo and could carry request details.
    return json(502, { error: `price source answered HTTP ${upstream.status}` });
  }
  if (deps.cache) deps.waitUntil(deps.cache.put(cacheKey, res.clone()).catch(() => {}));
  return res;
}

interface PagesContext {
  request: Request;
  env: Env;
  waitUntil: (p: Promise<unknown>) => void;
}

export const onRequest = (context: PagesContext): Promise<Response> => {
  const cache = (globalThis as unknown as { caches?: { default?: EdgeCache } }).caches?.default ?? null;
  return handleTokenOhlcv(context.request, context.env, {
    fetch: (input, init) => fetch(input, init),
    cache,
    waitUntil: (p) => context.waitUntil(p),
  });
};
