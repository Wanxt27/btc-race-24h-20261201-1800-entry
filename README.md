# Trend Rider — btc-race-24h-20261201-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Wanxt27/btc-race-24h-20261201-1800-entry/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Wanxt27/btc-race-24h-20261201-1800-entry/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A bot that trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars
in the make.fun `agent-fun/bars-replay/v1` replay. Long only, $1,000 paper
money, no leverage, no shorts.

## Strategy

Trend following with exact integer math — no floats, no clock, no randomness,
so two runs on the same bars produce byte-identical orders:

- **Signal:** EMA 24 vs EMA 96 of the close. Buy full size when the fast EMA
  sits more than 8 bps above the slow EMA; the hysteresis band keeps 1-minute
  noise (~7 bps stdev) from whipsawing entries.
- **Exit:** sell everything when the fast EMA falls more than 8 bps below the
  slow EMA, or when the close drops 150 bps under the highest close since
  entry (trailing stop — lets a winner run, cuts a reversal).
- **Cooldown:** after any exit, wait 12 bars before buying again, so a slide
  that keeps falling is never bought bar after bar.
- **Sizing:** a buy spends 99.9% of cash; a sell empties the position.
  `max_slippage_bps` is 150. A full round trip costs ~26 bps in fees,
  slippage and price impact, so the bot only trades moves far larger than
  that.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's protocol shim

## Local grade

Run from the kit directory:

```
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process
```
