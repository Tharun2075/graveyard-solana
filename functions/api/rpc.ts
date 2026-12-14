// Cloudflare Pages Function: POST /api/rpc — read-only Solana JSON-RPC relay for the wallet replay.
// Why: public Solana RPCs refuse browser calls (403 when an Origin header is sent, checked 2026-12-05) and some refuse
// Cloudflare egress, so the browser asks this Function, which forwards to a keyed RPC URL held in env.SOLANA_RPC_URL.
// Only the two read methods replay/rpc.ts uses are forwarded; no batch, no send/simulate/request method, body <= 4 KB.
// The upstream URL can carry a key: it is never logged, echoed or put in any response.
import { isSolanaAddress, isSolanaSignature } from "../../replay/base58.ts";
import { json } from "./token-ohlcv.ts";

export interface Env {
  SOLANA_RPC_URL?: string;
}

export interface Deps {
  fetch: typeof fetch;
  /** Soft limit per client IP per minute, per isolate. */
  perMinute?: number;
  now?: () => number;
}

export const ALLOWED_METHODS = new Set(["getTokenAccountsByOwner", "getSignaturesForAddress", "getTransaction"]);
/** getTransaction answers larger than this are refused (one parsed transaction is normally 5-60 KB). */
export const MAX_TX_RESPONSE = 512 * 1024;
/** The only options getTransaction may run with; client options are dropped, not merged. */
export const TX_OPTIONS = { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" } as const;
export const MAX_BODY = 4096;
const hits = new Map<string, { minute: number; n: number }>();

function rpcError(status: number, id: unknown, code: number, message: string, extra: Record<string, string> = {}): Response {
  const safeId = typeof id === "number" || typeof id === "string" ? id : null;
  return json(status, { jsonrpc: "2.0", id: safeId, error: { code, message } }, extra);
}

export async function handleRpc(request: Request, env: Env, deps: Deps): Promise<Response> {
  if (request.method !== "POST") return rpcError(405, null, -32600, "POST only", { allow: "POST" });
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return rpcError(403, null, -32600, "cross-site requests are not allowed");
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY) return rpcError(400, null, -32600, `body over ${MAX_BODY} bytes`);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY) return rpcError(400, null, -32600, `body over ${MAX_BODY} bytes`);

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return rpcError(400, null, -32700, "parse error");
  }
  if (Array.isArray(body)) return rpcError(400, null, -32600, "batch requests are not allowed");
  if (typeof body !== "object" || body === null) return rpcError(400, null, -32600, "invalid request");
  const req = body as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
  if (req.jsonrpc !== "2.0") return rpcError(400, req.id, -32600, 'jsonrpc must be "2.0"');
  if (typeof req.method !== "string" || !ALLOWED_METHODS.has(req.method)) {
    return rpcError(400, req.id, -32601, `method not allowed; allowed: ${[...ALLOWED_METHODS].join(", ")}`);
  }
  let params: unknown[];
  if (req.method === "getTransaction") {
    // One signature per request, read-only, always jsonParsed: the client cannot pick another encoding or commitment.
    if (!Array.isArray(req.params) || req.params.length < 1 || req.params.length > 2 || !isSolanaSignature(req.params[0])) {
      return rpcError(400, req.id, -32602, "getTransaction takes one transaction signature (base58, 64 bytes)");
    }
    params = [req.params[0], { ...TX_OPTIONS }];
  } else {
    if (!Array.isArray(req.params) || req.params.length < 1 || req.params.length > 3 || !isSolanaAddress(String(req.params[0]))) {
      return rpcError(400, req.id, -32602, "params must start with a Solana address");
    }
    params = req.params;
  }

  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const minute = Math.floor((deps.now?.() ?? Date.now()) / 60_000);
  const seen = hits.get(ip);
  const count = seen && seen.minute === minute ? seen.n + 1 : 1;
  hits.set(ip, { minute, n: count });
  if (hits.size > 5000) hits.clear();
  if (count > (deps.perMinute ?? 300)) return rpcError(429, req.id, -32005, "too many requests, try again in a minute", { "retry-after": "60" });

  const upstreamUrl = env.SOLANA_RPC_URL;
  if (!upstreamUrl) return rpcError(503, req.id, -32603, "Solana RPC relay not configured on this server");

  // Rebuilt body: only the four JSON-RPC fields go upstream, with content-type and nothing from the client's headers.
  const forward = JSON.stringify({ jsonrpc: "2.0", id: req.id ?? null, method: req.method, params });
  let upstream: Response;
  try {
    upstream = await deps.fetch(upstreamUrl, { method: "POST", headers: { "content-type": "application/json" }, body: forward });
  } catch {
    return rpcError(502, req.id, -32603, "Solana RPC unreachable");
  }
  if (upstream.status === 403 || upstream.status === 429) {
    return rpcError(503, req.id, -32603, `Solana RPC refused (HTTP ${upstream.status})`, { "retry-after": "30" });
  }
  if (!upstream.ok) return rpcError(502, req.id, -32603, `Solana RPC answered HTTP ${upstream.status}`);
  let out: { result?: unknown; error?: { code?: unknown; message?: unknown } };
  try {
    const raw = await upstream.text();
    if (req.method === "getTransaction" && raw.length > MAX_TX_RESPONSE) {
      return rpcError(413, req.id, -32603, `transaction answer over ${MAX_TX_RESPONSE} bytes, refused`);
    }
    out = JSON.parse(raw);
  } catch {
    return rpcError(502, req.id, -32603, "Solana RPC sent invalid JSON");
  }
  if (out && typeof out === "object" && out.error) {
    const code = typeof out.error.code === "number" ? out.error.code : -32603;
    let msg = typeof out.error.message === "string" ? out.error.message : "error";
    // scrub the upstream URL and any key-like query value before cutting, so a cut can never leave part of a key
    msg = msg.split(upstreamUrl).join("[rpc]");
    for (const v of secretParts(upstreamUrl)) msg = msg.split(v).join("[key]");
    return json(200, { jsonrpc: "2.0", id: req.id ?? null, error: { code, message: msg.slice(0, 200) } });
  }
  return json(200, { jsonrpc: "2.0", id: req.id ?? null, result: out?.result ?? null }, { "cache-control": "no-store" });
}

interface PagesContext {
  request: Request;
  env: Env;
}

export const onRequest = (context: PagesContext): Promise<Response> =>
  handleRpc(context.request, context.env, { fetch: (input, init) => fetch(input, init) });

function secretParts(url: string): string[] {
  try {
    const u = new URL(url);
    const parts = [...u.searchParams.values(), ...u.pathname.split("/"), u.password];
    return parts.filter((v) => v.length >= 8);
  } catch {
    return [];
  }
}
