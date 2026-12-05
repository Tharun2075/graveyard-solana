# Pitfalls: read-only wallet connect (Wallet Standard)

Researched 2026-12-05 before writing `src/wallet.ts` and `src/wallet-connect.tsx`. Each row ends with the test or code that covers it.

| Pitfall | Source | How it shows up | How we avoid it |
|---|---|---|---|
| Wallets can register after the first `get()` | https://github.com/wallet-standard/wallet-standard/tree/master/packages/core/app/src/wallets.ts | Phantom installed but the button says "No Solana wallet found" until reload | `watchSolanaWallets` listens to `register` and `unregister` and re-reads `get()` each time; test "a wallet that registers late appears" |
| Duplicate check is by object, not name | same file | The same wallet listed twice | `solanaWallets` keeps the first wallet of each `name` |
| Cached `get()` array goes stale | same file | A removed wallet still listed | Never store the array; re-read on every event |
| Errors in register listeners are swallowed (`guard` logs only) | same file | Silently empty list | Listener only calls `get()` and filters; no throwing code |
| Non-Solana wallets also register | https://github.com/wallet-standard/wallet-standard/tree/master/packages/core/base/src/wallet.ts, https://docs.phantom.com/developer-powertools/wallet-standard | EVM-only wallets in the list, connect gives a 0x address | Keep wallets with a `solana:*` chain and `standard:connect`; test with an EVM-only fake |
| Account chains are a subset of wallet chains | wallet.ts, Phantom wallet-standard page | First account is not a Solana account | `pickAccount` prefers an account with `solana:mainnet`, then any `solana:*` |
| Accounts change after connect (switch, disconnect in the wallet) | wallet.ts (`standard:events`) | Page keeps an old address | `onAccountChange` on `standard:events` `change`: new address re-runs the replay, no account clears the connection |
| `connect` may return an empty list; accounts may already exist | wallet.ts | Crash on `accounts[0]` | Fall back to `wallet.accounts`, else plain "shared no Solana account" message |
| Icons are base64 data URIs | wallet.ts, https://github.com/anza-xyz/wallet-standard/blob/master/WALLET.md | Icon injected as HTML could carry script | Only `<img src>` and only if it matches `data:image/(svg+xml|webp|png|gif);base64,` (`safeIcon`) |
| No standard rejection code (DESIGN.md says error codes are not settled) | https://github.com/wallet-standard/wallet-standard/blob/master/DESIGN.md | User says no and the page shows a scary error | Any failed connect is a plain message and the paste path stays; code 4001 or reject/cancel text gets the "cancelled" wording |
| `standard:disconnect` is optional | (not stated in the docs read; feature detect) | `undefined is not a function` | Call it only if present, else just clear the field |
| Only injected wallets are discoverable; mobile browsers have none | DESIGN.md, https://docs.phantom.com/phantom-deeplinks/deeplinks-ios-and-android, https://docs.phantom.com/phantom-deeplinks/other-methods/browse.md | Phone users see an empty list | "No Solana wallet found" with links to phantom.com and the Phantom in-app browser (`https://phantom.com/ul/browse/<url>?ref=<ref>`, both encoded); paste stays the main path |
| Extension success does not prove the mobile app | Phantom wallet-standard page | Works on desktop, not in the app | Mobile path is paste-first; claimed scope in the README is "Wallet Standard wallets in the browser" only |
| Any sign feature breaks the read-only promise (GUARDRAILS stay-away) | IDEA.md T6 | Wallet pops a signature request | Code reads only `standard:connect`, `standard:disconnect`, `standard:events`; test fails if any `solana:sign*` spy is called |
