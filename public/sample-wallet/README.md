# Sample wallet (cached RPC answers)
`wallet.json` = read-only Solana RPC answers for `2KnennQUxYdHL79LEBzEpJTGUUY45WF1wjNkkWRYvixJ`, fetched 2026-12-04 from api.mainnet-beta.solana.com (`getTokenAccountsByOwner` for Token and Token-2022, `getSignaturesForAddress` <= 200 per Coingecko-listed token account).
Why this wallet: a plain System-Program wallet (not an exchange, not a program), an active public meme-coin trader with 321 token accounts (20 Token-2022), 72 Coingecko-listed mints and about 20 delisted ones; found as the fee payer of a recent trade in a delisted coin.
The page uses it only when the live RPC answers 403/429, and then shows "cached on <date>", never as live. Refresh: `node replay/fetch-sample.ts <address>`.
