// Pages Function /api/token-ohlcv: mint validation, key only upstream, never echoed, 24 h cache.
import { describe, expect, it } from "vitest";
import { handleTokenOhlcv, onRequest } from "../../functions/api/token-ohlcv.ts";
import type { Deps, EdgeCache } from "../../functions/api/token-ohlcv.ts";

const KEY = "TESTKEY-not-real-0123456789abcdef";
const MINT = "CVU6QRwpHz94UGyPFFehm1G1sFYRH7xDk9UhZ9RApump";
const env = { COINGECKO_PRO_API_KEY: KEY };
const OK_BODY = {
  data: { id: "x", type: "ohlcv_request_response", attributes: { ohlcv_list: [[1764806400, 1, 2, 0.5, 1.5, 100], [1764720000, 1, 1, 1, 1, 0]] } },
  meta: { base: { name: "Zero", symbol: "000", coingecko_coin_id: "000-capital", address: MINT } },
};

function memCache(): EdgeCache & { store: Map<string, Response> } {
  const store = new Map<string, Response>();
  return {
    store,
    async match(k) { const r = store.get(k.url); return r ? r.clone() : undefined; },
    async put(k, r) { store.set(k.url, r); },
  };
}

function deps(upstream: (url: string, init?: RequestInit) => Response, cache: EdgeCache | null = memCache()) {
  const seen: { url: string; headers: Headers }[] = [];
  const pending: Promise<unknown>[] = [];
  const d: Deps = {
    fetch: (async (url: string, init?: RequestInit) => { seen.push({ url, headers: new Headers(init?.headers) }); return upstream(url, init); }) as unknown as typeof fetch,
    cache,
    waitUntil: (p) => { pending.push(p); },
    perMinute: 1000,
  };
  return { d, seen, settle: () => Promise.all(pending) };
}

const req = (q: string, init?: RequestInit) => new Request(`https://graveyard.pages.dev/api/token-ohlcv${q}`, init);

async function dump(res: Response): Promise<string> {
  return `${res.status} ${JSON.stringify([...res.headers])} ${await res.clone().text()}`;
}

describe("token-ohlcv Function", () => {
  it("rejects bad mints and unknown parameters with 400, without calling upstream", async () => {
    const { d, seen } = deps(() => new Response(JSON.stringify(OK_BODY)));
    for (const q of ["", "?mint=", "?mint=abc", `?mint=${MINT}0`, `?mint=${MINT.replace("V", "0")}`, `?mint=${MINT}&x=1`,
      `?mint=${MINT}&mint=${MINT}`, `?mint=${MINT}&before=yesterday`, `?mint=${MINT}&x_cg_pro_api_key=1`]) {
      const res = await handleTokenOhlcv(req(q), env, d);
      expect(res.status, q).toBe(400);
      expect(await res.text()).not.toContain(KEY);
    }
    expect(seen).toEqual([]);
  });

  it("rounds before down to the UTC day (shared cache key), rejects out-of-range before, short mints and cross-site callers", async () => {
    const cache = memCache();
    const { d, seen, settle } = deps(() => new Response(JSON.stringify(OK_BODY)), cache);
    d.now = () => 1_764_900_000_000;
    await handleTokenOhlcv(req(`?mint=${MINT}&before=1764806401`), env, d);
    await settle();
    const again = await handleTokenOhlcv(req(`?mint=${MINT}&before=1764890000`), env, d); // same day, later time
    expect(again.headers.get("x-graveyard-cache")).toBe("HIT");
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]!.url).searchParams.get("before_timestamp")).toBe("1764806400");
    for (const b of ["1577836799", "1764900000000", "2000000000", "0"]) {
      expect((await handleTokenOhlcv(req(`?mint=${MINT}&before=${b}`), env, d)).status, b).toBe(400);
    }
    const mint31 = "1".repeat(31); // 31 zero bytes, 31 chars
    expect((await handleTokenOhlcv(req(`?mint=${mint31}`), env, d)).status).toBe(400);
    expect((await handleTokenOhlcv(req(`?mint=${MINT}`, { headers: { "sec-fetch-site": "cross-site" } }), env, d)).status).toBe(403);
    expect((await handleTokenOhlcv(req(`?mint=${MINT}`, { headers: { "sec-fetch-site": "same-origin" } }), env, d)).status).toBe(200);
    expect(seen).toHaveLength(2);
  });

  it("rejects non-GET methods", async () => {
    const { d } = deps(() => new Response("{}"));
    expect((await handleTokenOhlcv(req(`?mint=${MINT}`, { method: "POST", body: "x" }), env, d)).status).toBe(405);
  });

  it("calls the Pro onchain token OHLCV day endpoint with the key header, answers without the key, caches 24 h", async () => {
    const cache = memCache();
    const { d, seen, settle } = deps(() => new Response(JSON.stringify(OK_BODY), { status: 200 }), cache);
    const res = await handleTokenOhlcv(req(`?mint=${MINT}&before=1764806400`), env, d);
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    const u = new URL(seen[0]!.url);
    expect(u.origin + u.pathname).toBe(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${MINT}/ohlcv/day`);
    expect(Object.fromEntries(u.searchParams)).toEqual({ include_inactive_source: "true", limit: "1000", currency: "usd", before_timestamp: "1764806400" });
    expect(seen[0]!.headers.get("x-cg-pro-api-key")).toBe(KEY);
    expect(seen[0]!.url).not.toContain(KEY);
    const text = await dump(res);
    expect(text).not.toContain(KEY);
    const body = await res.json() as { ohlcv: number[][]; base: { symbol: string } };
    expect(body.ohlcv).toEqual(OK_BODY.data.attributes.ohlcv_list);
    expect(body.base.symbol).toBe("000");
    expect(res.headers.get("cache-control")).toContain("s-maxage=86400");
    await settle();
    expect([...cache.store.keys()]).toEqual([`https://graveyard.pages.dev/api/token-ohlcv?mint=${MINT}&before=1764806400`]);

    const again = await handleTokenOhlcv(req(`?before=1764806400&mint=${MINT}`), env, d); // other order, same key
    expect(again.status).toBe(200);
    expect(again.headers.get("x-graveyard-cache")).toBe("HIT");
    expect(seen).toHaveLength(1);
    expect(await dump(again)).not.toContain(KEY);
  });

  it("never echoes the upstream body or the key on upstream errors", async () => {
    for (const status of [401, 500, 429]) {
      const { d, settle } = deps(() => new Response(`bad key ${KEY} x-cg-pro-api-key: ${KEY}`, { status }));
      const res = await handleTokenOhlcv(req(`?mint=${MINT}`), env, d);
      expect(res.status).toBe(status === 429 ? 503 : 502);
      expect(await dump(res)).not.toContain(KEY);
      await settle();
    }
  });

  it("caches a 404 (no on-chain data) and returns it as 404", async () => {
    const cache = memCache();
    const { d, settle } = deps(() => new Response("{}", { status: 404 }), cache);
    const res = await handleTokenOhlcv(req(`?mint=${MINT}`), env, d);
    expect(res.status).toBe(404);
    await settle();
    expect(cache.store.size).toBe(1);
  });

  it("answers 503 when the key is not configured, without calling upstream", async () => {
    const { d, seen } = deps(() => new Response("{}"));
    const res = await handleTokenOhlcv(req(`?mint=${MINT}`), {}, d);
    expect(res.status).toBe(503);
    expect(seen).toEqual([]);
  });

  it("soft-limits one client IP per minute", async () => {
    const { d } = deps(() => new Response(JSON.stringify(OK_BODY)), null);
    d.perMinute = 2;
    d.now = () => 42 * 60_000;
    const h = { "cf-connecting-ip": "203.0.113.9" };
    const codes = [];
    for (let k = 0; k < 3; k++) codes.push((await handleTokenOhlcv(req(`?mint=${MINT}`, { headers: h }), env, d)).status);
    expect(codes).toEqual([200, 200, 429]);
  });

  it("the Pages entry point works without a Cache API (local / tests)", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify(OK_BODY))) as typeof fetch;
    try {
      const res = await onRequest({ request: req(`?mint=${MINT}`), env, waitUntil: () => {} });
      expect(res.status).toBe(200);
      expect(await dump(res)).not.toContain(KEY);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
