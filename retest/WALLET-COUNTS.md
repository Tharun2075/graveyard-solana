# WALLET-COUNTS: what the numbers on the sample wallet card count (check 4 of RETEST.md)

Source: offline replay of `public/sample-wallet/wallet.json` with the repo's own `replayWallet` (cached RPC answers + cached price answers, same call as `src/worker.ts`), dataset v2. Raw counts: `retest/out/wallet-counts.json`.

## What each number counts (from the code)
| card text | value | code | what it counts |
|---|---|---|---|
| token accounts | 321 | `replay/replay.ts` `tokenAccounts: byProgram.token + byProgram["token-2022"]` | token accounts of the wallet, both token programs, empty ones included. Here every mint has one account, so it is also 321 distinct mints. |
| coins in our data | 72 | `src/replay-panel.tsx` `res.touched.length`; `touched` = mints matched by exact Solana address to the 10,763-coin dataset | mints that are a CoinGecko Solana coin in our list (listed or delisted) |
| dead | 42 | `res.touched.filter(t => t.dead)`; `dead` = coin is in `listDeadCoins(ds)`, which takes every coin with a death date **or** status inactive | **20 delisted + 22 still listed but zombie** (zombie = dead by the volume/drawdown rule, still listed on CoinGecko) |
| not on CoinGecko | 249 | `untracked = holdings.length - matched.length` | mints with no address match in our CoinGecko Solana list (not counted per token account, per mint) |
| "only the 52 still listed" | 52 | `bt.survivorCoins = sub.universe.filter(c => c.status !== "inactive").length` | priced coins whose CoinGecko status is not delisted: **30 alive + 22 zombies** |
| "all 72 with the dead ones kept" | 72 | `bt.coins` | every priced matched coin (all 72 have a price here; 0 unpriced) |

So 72 - 20 delisted = 52 still listed. The arithmetic is right; 72 - 42 = 30 is the count of listed coins that are not zombies.

## Verdict: unclear, not wrong
"Dead" counts delisted and zombie coins together (42), while "still listed" also counts the zombies (52). The 22 zombies sit in both numbers, so a reader who does 72 - 42 gets 30 and thinks the card is wrong. Only the 20 delisted coins leave the survivors line (method item 7); the 22 zombies trade in both lines, so the gap on this card comes from 20 coins, not 42.

## Exact fix (not applied)
- `src/replay-panel.tsx` facts list: replace `<dt>Of those, dead</dt><dd>{count(dead.length)}</dd>` with two rows:
  `Of those, delisted` = `touched.filter(t => t.status === "inactive").length` (20) and `Still listed but zombie` = `touched.filter(t => t.dead && t.status !== "inactive").length` (22).
- `src/replay-panel.tsx` result line: "only the {survivorCoins} still listed" -> "only the {survivorCoins} still listed ({zombies} of them zombies, kept in both lines)"; "all {coins} with the dead ones kept" -> "all {coins} with the {coins - survivorCoins} delisted ones kept".
- `src/wallet-card.tsx` meta line: "{tokenAccounts} token accounts, {dead} dead coins." -> "{tokenAccounts} token accounts, {touched} coins in our data: {delisted} delisted, {zombies} still listed but zombie." (sample: "321 token accounts, 72 coins in our data: 20 delisted, 22 still listed but zombie.")
- Optional: "Not on CoinGecko" -> "Not in our CoinGecko Solana list" (the match is by Solana address only).
