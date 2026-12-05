// Hero money line plus its label: the end-value view was added after results, so the pre-declared pp gap sits right under it.
import { cutWords, moneyGap } from "./model.ts";
import { pp, usd } from "./format.ts";

export function HeroMoney({ survivors, all }: { survivors: number; all: number }) {
  const gap = moneyGap(survivors, all);
  return (
    <>
      <h1 id="headline">
        $10,000 → <span class="num">{usd(gap.survivorsUsd)}</span> testing only coins still listed; → <span class="num">{usd(gap.allUsd)}</span> with
        the dead ones kept: <span class="hl-cut">{cutWords(gap.cut)} money</span>.
      </h1>
      <p class="hl-label" data-testid="hl-label">
        End-value view <span class="tag">added after results</span>. Pre-declared gap: <b class="num">{pp(all - survivors)}</b>.
      </p>
    </>
  );
}
