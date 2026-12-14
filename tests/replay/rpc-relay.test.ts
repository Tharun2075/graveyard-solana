// Pages Function /api/rpc: read-only allowlist, no batch, 4 KB cap, POST only, env URL never echoed, no client headers upstream.
import { describe, expect, it } from "vitest";
import { MAX_BODY, MAX_TX_RESPONSE, handleRpc } from "../../functions/api/rpc.ts";
import type { Deps } from "../../functions/api/rpc.ts";
import { HttpRpc, RpcHttpError } from "../../replay/rpc.ts";

const UPSTREAM = "https://rpc.example.test/?api-key=SECRETKEY-not-real-0123456789";
const env = { SOLANA_RPC_URL: UPSTREAM };
const WALLET = "2KnennQUxYdHL79LEBzEpJTGUUY45WF1wjNkkWRYvixJ";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

function deps(upstream: (url: string, init?: RequestInit) => Response = () => Response.json({ jsonrpc: "2.0", id: 1, result: { value: [] } })) {
  const seen: { url: string; init?: RequestInit; headers: Headers }[] = [];
  const d: Deps = {
    fetch: (async (url: string, init?: RequestInit) => { seen.push({ url, init, headers: new Headers(init?.headers) }); return upstream(url, init); }) as unknown as typeof fetch,
    perMinute: 1000,
  };
  return { d, seen };
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://graveyard.test/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://graveyard.test", cookie: "a=b", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

// a real-shaped signature: 64 bytes in base58
const SIG = "5".repeat(87) + "1";
const call = (method: string, params: unknown[] = [WALLET, { programId: TOKEN }, { encoding: "jsonParsed" }]) => ({ jsonrpc: "2.0", id: 7, method, params });

async function noLeak(res: Response) {
  const text = await res.clone().text();
  expect(text).not.toContain("SECRETKEY");
  expect(text).not.toContain("rpc.example.test");
  for (const [, v] of res.headers) expect(v).not.toContain("SECRETKEY");
  return text;
}

describe("/api/rpc relay", () => {
  it("forwards getTokenAccountsByOwner to the env URL with content-type only (no Origin, no client headers)", async () => {
    const { d, seen } = deps();
    const res = await handleRpc(post(call("getTokenAccountsByOwner")), env, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ jsonrpc: "2.0", id: 7, result: { value: [] } });
    expect(seen).toHaveLength(1);
    const [first] = seen;
    expect(first?.url).toBe(UPSTREAM);
    expect(first?.init?.method).toBe("POST");
    expect([...(first?.headers.keys() ?? [])]).toEqual(["content-type"]);
    expect(JSON.parse(String(first?.init?.body)).method).toBe("getTokenAccountsByOwner");
  });

  it("forwards getSignaturesForAddress", async () => {
    const { d, seen } = deps(() => Response.json({ jsonrpc: "2.0", id: 7, result: [{ signature: "x", blockTime: 1 }] }));
    const res = await handleRpc(post(call("getSignaturesForAddress", [WALLET, { limit: 200 }])), env, d);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { result: unknown[] }).result).toHaveLength(1);
    expect(seen).toHaveLength(1);
  });

  it("forwards getTransaction with the server's fixed options only (jsonParsed, v0, confirmed)", async () => {
    const { d, seen } = deps(() => Response.json({ jsonrpc: "2.0", id: 7, result: { blockTime: 1, meta: {} } }));
    const res = await handleRpc(post(call("getTransaction", [SIG, { encoding: "base64", commitment: "processed", maxSupportedTransactionVersion: 9, extra: 1 }])), env, d);
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    const sent = JSON.parse(String(seen[0]?.init?.body)) as { method: string; params: unknown[] };
    expect(sent.method).toBe("getTransaction");
    expect(sent.params).toEqual([SIG, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }]);
  });

  it("refuses getTransaction with a bad signature, an address, extra params or no params", async () => {
    for (const params of [["not-a-signature"], [WALLET], [SIG + "0"], [SIG.replace("5", "0")], [SIG, {}, {}], [], [123]]) {
      const { d, seen } = deps();
      const res = await handleRpc(post(call("getTransaction", params)), env, d);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: number } }).error.code).toBe(-32602);
      expect(seen).toHaveLength(0);
    }
  });

  it("refuses a getTransaction answer over the response cap", async () => {
    const big = "x".repeat(MAX_TX_RESPONSE + 10);
    const { d } = deps(() => new Response(JSON.stringify({ jsonrpc: "2.0", id: 7, result: { pad: big } }), { headers: { "content-type": "application/json" } }));
    const res = await handleRpc(post(call("getTransaction", [SIG])), env, d);
    expect(res.status).toBe(413);
    await noLeak(res);
  });

  it("getTransaction counts against the same per-IP limit", async () => {
    const { d } = deps(() => Response.json({ jsonrpc: "2.0", id: 7, result: null }));
    d.perMinute = 2;
    const ip = { "cf-connecting-ip": "203.0.113.77" };
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await handleRpc(post(call("getTransaction", [SIG]), ip), env, d)).status);
    expect(codes).toEqual([200, 200, 429]);
  });

  for (const m of ["sendTransaction", "simulateTransaction", "requestAirdrop", "getAccountInfo", "getBalance", "sendRawTransaction", "getBlock", "getProgramAccounts", "gettransaction"]) {
    it(`refuses ${m} with 400 and a JSON-RPC error, nothing forwarded`, async () => {
      const { d, seen } = deps();
      const res = await handleRpc(post(call(m)), env, d);
      expect(res.status).toBe(400);
      const body = JSON.parse(await noLeak(res)) as { error: { code: number } };
      expect(body.error.code).toBe(-32601);
      expect(seen).toHaveLength(0);
    });
  }

  it("refuses a batch", async () => {
    const { d, seen } = deps();
    const res = await handleRpc(post([call("getTokenAccountsByOwner"), call("getSignaturesForAddress")]), env, d);
    expect(res.status).toBe(400);
    expect(await noLeak(res)).toContain("batch");
    expect(seen).toHaveLength(0);
  });

  it("refuses a body over 4 KB", async () => {
    const { d, seen } = deps();
    const big = JSON.stringify({ ...call("getTokenAccountsByOwner"), pad: "x".repeat(MAX_BODY) });
    const res = await handleRpc(post(big), env, d);
    expect(res.status).toBe(400);
    expect(await noLeak(res)).toContain("4096");
    expect(seen).toHaveLength(0);
  });

  it("refuses GET with 405", async () => {
    const { d, seen } = deps();
    const res = await handleRpc(new Request("https://graveyard.test/api/rpc"), env, d);
    expect(res.status).toBe(405);
    await noLeak(res);
    expect(seen).toHaveLength(0);
  });

  it("refuses bad JSON, bad params and cross-site callers", async () => {
    const { d, seen } = deps();
    expect((await handleRpc(post("{not json"), env, d)).status).toBe(400);
    expect((await handleRpc(post(call("getTokenAccountsByOwner", ["not-an-address"])), env, d)).status).toBe(400);
    expect((await handleRpc(post(call("getTokenAccountsByOwner"), { "sec-fetch-site": "cross-site" }), env, d)).status).toBe(403);
    expect(seen).toHaveLength(0);
  });

  it("answers 503 with a clear message when SOLANA_RPC_URL is missing", async () => {
    const { d, seen } = deps();
    const res = await handleRpc(post(call("getTokenAccountsByOwner")), {}, d);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("not configured");
    expect(seen).toHaveLength(0);
  });

  it("applies the per-IP soft limit", async () => {
    const { d } = deps();
    d.perMinute = 2;
    const h = { "cf-connecting-ip": "203.0.113.9" };
    expect((await handleRpc(post(call("getTokenAccountsByOwner"), h), env, d)).status).toBe(200);
    expect((await handleRpc(post(call("getTokenAccountsByOwner"), h), env, d)).status).toBe(200);
    const res = await handleRpc(post(call("getTokenAccountsByOwner"), h), env, d);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
  });

  it("never echoes the upstream URL: upstream refusal, failure, error message, unreachable", async () => {
    const cases: (() => Response)[] = [
      () => new Response(`blocked ${UPSTREAM}`, { status: 403 }),
      () => new Response(`busy ${UPSTREAM}`, { status: 429 }),
      () => new Response(`oops ${UPSTREAM}`, { status: 500 }),
      () => new Response(`not json ${UPSTREAM}`, { status: 200 }),
      () => Response.json({ jsonrpc: "2.0", id: 7, error: { code: -32000, message: `failed at ${UPSTREAM}` } }),
      () => { throw new Error(`connect ${UPSTREAM}`); },
    ];
    const statuses: number[] = [];
    for (const up of cases) {
      const res = await handleRpc(post(call("getTokenAccountsByOwner")), env, deps(up).d);
      statuses.push(res.status);
      await noLeak(res);
    }
    expect(statuses).toEqual([503, 503, 502, 502, 200, 502]);
  });

  it("never leaks part of the key: URL straddling the 200-char cut, key quoted without the URL", async () => {
    const messages = [`${"x".repeat(170)} ${UPSTREAM}`, `bad api-key SECRETKEY-not-real-0123456789 given`];
    for (const message of messages) {
      const up = () => Response.json({ jsonrpc: "2.0", id: 7, error: { code: -32000, message } });
      const res = await handleRpc(post(call("getTokenAccountsByOwner")), env, deps(up).d);
      const text = await noLeak(res);
      expect(text).not.toContain("SECRETKEY-not");
      expect(text).not.toContain("0123456789");
    }
  });

  it("HttpRpc maps the relay's 503 to RpcHttpError so the cached fallback runs", async () => {
    const rpc = new HttpRpc({
      ratePerSec: 1000,
      fetch: (async (_u: string, init?: RequestInit) => handleRpc(new Request("https://graveyard.test/api/rpc", { method: "POST", body: init?.body as string }), {}, deps().d)) as unknown as typeof fetch,
    });
    expect(rpc.endpoint).toBe("/api/rpc");
    await expect(rpc.getTokenAccountsByOwner(WALLET, TOKEN)).rejects.toBeInstanceOf(RpcHttpError);
  });
});
