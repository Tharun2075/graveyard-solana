// Mutually exclusive wallet counts (retest/WALLET-COUNTS.md): matched coins = delisted + still-listed zombies + alive.
// "Dead" used to lump delisted and zombies together while "still listed" also held the zombies, so 72 - 42 looked wrong.
import type { ReplayView } from "./messages.ts";

export interface WalletCounts { matched: number; delisted: number; zombies: number; alive: number }

export function walletCounts(res: Pick<ReplayView, "touched">): WalletCounts {
  const delisted = res.touched.filter((t) => t.status === "inactive").length;
  const zombies = res.touched.filter((t) => t.dead && t.status !== "inactive").length;
  return { matched: res.touched.length, delisted, zombies, alive: res.touched.length - delisted - zombies };
}
