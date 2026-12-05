// "Connect wallet (read only)": lists the Solana wallets found through the Wallet Standard and, on pick, asks only
// for the public address (standard:connect). The address goes into the replay exactly as if it had been pasted.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Wallet } from "@wallet-standard/base";
import { shortAddr } from "./format.ts";
import { connectReadOnly, disconnectWallet, isUserRejection, onAccountChange, phantomBrowseUrl, safeIcon, watchSolanaWallets } from "./wallet.ts";

export const READ_ONLY_LINE = "Read only: Graveyard only reads your public address. It never asks you to sign anything.";

interface Props {
  busy: boolean;
  onAddress: (address: string) => void;
  onDisconnect: () => void;
}

export function WalletConnect({ busy, onAddress, onDisconnect }: Props) {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [picking, setPicking] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [conn, setConn] = useState<{ wallet: Wallet; address: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const offChange = useRef<(() => void) | null>(null);

  useEffect(() => watchSolanaWallets(setWallets), []);
  useEffect(() => () => offChange.current?.(), []);

  const drop = () => { offChange.current?.(); offChange.current = null; setConn(null); };

  const connect = async (w: Wallet) => {
    setPicking(false); setMsg(null); setAsking(w.name);
    try {
      const address = await connectReadOnly(w);
      offChange.current?.();
      offChange.current = onAccountChange(w, (a) => {
        if (!a) { drop(); onDisconnect(); return; }
        setConn((c) => (c && c.address !== a ? { wallet: w, address: a } : c));
        onAddress(a);
      });
      setConn({ wallet: w, address });
      onAddress(address);
    } catch (e) {
      setMsg(isUserRejection(e)
        ? `Connection cancelled in ${w.name}. Nothing changed; you can still paste an address.`
        : `${w.name} did not connect (${(e as Error).message || "no reason given"}). You can still paste an address.`);
    } finally {
      setAsking(null);
    }
  };

  const disconnect = async () => {
    const w = conn?.wallet;
    drop(); setMsg(null); onDisconnect();
    if (w) await disconnectWallet(w);
  };

  const here = typeof location === "undefined" ? "https://graveyard-solana.pages.dev/" : location.href;
  const origin = typeof location === "undefined" ? "https://graveyard-solana.pages.dev" : location.origin;

  return (
    <div class="wallet-connect">
      {conn ? (
        <div class="replay-row wallet-on">
          <p class="small">Connected to {conn.wallet.name}: <span class="mono">{shortAddr(conn.address)}</span></p>
          <button type="button" class="btn btn-quiet" onClick={() => void disconnect()}>Disconnect</button>
        </div>
      ) : wallets.length === 0 ? (
        <p class="small wallet-none">
          <button type="button" class="btn btn-quiet" disabled>No Solana wallet found</button>
          <span>Install <a href="https://phantom.com" target="_blank" rel="noopener noreferrer">Phantom</a>, or on a phone{" "}
          <a href={phantomBrowseUrl(here, origin)} rel="noopener noreferrer">open this page in the Phantom app</a>. Pasting an address works without one.</span>
        </p>
      ) : (
        <div class="replay-row">
          <button type="button" class="btn btn-quiet" aria-expanded={wallets.length > 1 ? picking : undefined} disabled={busy || asking != null}
            onClick={() => (wallets.length === 1 ? void connect(wallets[0]!) : setPicking((p) => !p))}>
            {asking ? `Waiting for ${asking}` : "Connect wallet (read only)"}
          </button>
          {picking && (
            <ul class="wallet-pick" aria-label="Solana wallets found in this browser">
              {wallets.map((w) => {
                const icon = safeIcon(w.icon);
                return (
                  <li key={w.name}>
                    <button type="button" class="btn btn-quiet" onClick={() => void connect(w)}>
                      {icon && <img src={icon} alt="" width={20} height={20} />}{w.name}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <p class="small">{READ_ONLY_LINE}</p>
      {msg && <p class="notice" role="status">{msg}</p>}
    </div>
  );
}
