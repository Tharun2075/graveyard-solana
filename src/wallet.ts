// Read-only wallet connect through the Wallet Standard (@wallet-standard/app): find the Solana wallets the browser
// has registered, ask one for its public address with `standard:connect`, and nothing else. This module never
// touches a sign feature (solana:signTransaction, solana:signAndSendTransaction, solana:signMessage, solana:signIn).
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";

const CONNECT = "standard:connect";
const DISCONNECT = "standard:disconnect";
const EVENTS = "standard:events";

// The three feature shapes we use, typed locally (they are the published Wallet Standard shapes; the
// @wallet-standard/features package is types only and not worth a dependency for three signatures).
interface ConnectFeature { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly WalletAccount[] }> }
interface DisconnectFeature { disconnect(): Promise<void> }
interface EventsFeature { on(event: "change", listener: (p: { accounts?: readonly WalletAccount[] }) => void): () => void }

const feature = <T>(w: Wallet, name: string): T | null => (w.features as Record<string, unknown>)[name] as T ?? null;
const isSolanaChain = (c: string) => c.startsWith("solana:");

export function isSolanaWallet(w: Wallet): boolean {
  return w.chains.some(isSolanaChain) && feature<ConnectFeature>(w, CONNECT) != null;
}

// Some wallets register twice (an extension plus its injected shim); keep the first of each name.
export function solanaWallets(all: readonly Wallet[]): Wallet[] {
  const seen = new Set<string>();
  return all.filter((w) => isSolanaWallet(w) && !seen.has(w.name) && seen.add(w.name) != null);
}

// Calls back now and every time a wallet registers or unregisters (extensions may register after page load).
export function watchSolanaWallets(cb: (ws: Wallet[]) => void): () => void {
  const api = getWallets();
  const emit = () => cb(solanaWallets(api.get()));
  const offs = [api.on("register", emit), api.on("unregister", emit)];
  emit();
  return () => offs.forEach((off) => off());
}

// Wallet icons are data: URIs by the standard; anything else is not rendered.
export const safeIcon = (icon: string): string | null => (/^data:image\/(svg\+xml|webp|png|gif);base64,/.test(icon) ? icon : null);

const pickAccount = (accounts: readonly WalletAccount[]) =>
  accounts.find((a) => a.chains.includes("solana:mainnet")) ?? accounts.find((a) => a.chains.some(isSolanaChain)) ?? accounts[0] ?? null;

/** Asks the wallet for its public address. Only `standard:connect`; no signature is requested. */
export async function connectReadOnly(w: Wallet): Promise<string> {
  const c = feature<ConnectFeature>(w, CONNECT);
  if (!c) throw new Error(`${w.name} does not offer a connect step.`);
  const { accounts } = await c.connect();
  const acc = pickAccount(accounts.length ? accounts : w.accounts);
  if (!acc) throw new Error(`${w.name} shared no Solana account.`);
  return acc.address;
}

// Phone browsers have no extension: Phantom's universal link opens this page inside the Phantom in-app browser.
export const phantomBrowseUrl = (url: string, ref: string) =>
  `https://phantom.com/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}`;

export async function disconnectWallet(w: Wallet): Promise<void> {
  const d = feature<DisconnectFeature>(w, DISCONNECT);
  if (d) await d.disconnect().catch(() => undefined);
}

/** Account switch or disconnect inside the wallet: address of the new account, or null when none is shared. */
export function onAccountChange(w: Wallet, cb: (address: string | null) => void): () => void {
  const ev = feature<EventsFeature>(w, EVENTS);
  if (!ev) return () => undefined;
  return ev.on("change", (p) => { if (p.accounts) cb(pickAccount(p.accounts)?.address ?? null); });
}

// Wallets signal "user said no" as EIP-1193 style code 4001 or with a rejected/denied/cancelled message.
export function isUserRejection(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown; name?: unknown } | null;
  if (err?.code === 4001) return true;
  return /reject|denied|cancel|declin/i.test(`${String(err?.name ?? "")} ${String(err?.message ?? "")}`);
}
