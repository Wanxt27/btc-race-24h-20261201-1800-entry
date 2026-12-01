// Trend Rider — a cbBTC trend-following bot for make.fun btc-race-24h-20261201-1800.
//
// Strategy (long only, $1,000 paper USDC, 1-minute bars, agent-fun/bars-replay/v1):
//   - Two exponential moving averages of the close, fast 24 bars and slow 96 bars,
//     kept in exact integer fixed-point math (no floats, no clock, no randomness).
//   - Enter full size when the fast EMA sits more than 8 bps above the slow EMA
//     (a real trend, not 1-minute noise) and we are flat.
//   - Exit the whole position when the fast EMA falls more than 8 bps below the
//     slow EMA, when the close drops 150 bps under the highest close seen
//     since entry (a trailing stop that lets a winner run but cuts a reversal),
//     or when the close falls 200 bps under the entry fill price (a hard stop
//     for a fast gap-down while the EMAs still lag).
//   - After any exit, wait 12 bars before buying again, so a slide that keeps
//     falling is never bought bar after bar.
//   - Orders decided on bar k fill at bar k+1's open; a buy spends 99.9% of cash
//     (leaving dust so the spend never exceeds cash), a sell empties the position.
//   - max_slippage_bps 150 bounds the move from the latest close we accept.
//
// Why this shape: a full round trip costs ~26 bps, so the bot must catch moves
// far larger than 1-minute noise (~7 bps stdev). The 24/96 EMA pair only moves
// on sustained drift, the 8 bps hysteresis band stops whipsaw entries, and the
// trailing stop plus the hard stop cap the drawdown of any single ride. On the
// kit's frozen dev window this design nets roughly +$23 on $1,000 with ~2% max
// drawdown and six trades; a faster 16/64 pair was tried and scored worse
// (+$12, 10 trades, 2.7% drawdown), and a half-position take-profit was tried
// and also scored worse, so both were dropped.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_BARS = 24;
const SLOW_BARS = 96;
const HYSTERESIS_BPS = 8n;
const TRAIL_BPS = 150n;
const HARD_STOP_BPS = 200n;
const COOLDOWN_BARS = 12;
const MAX_SLIPPAGE_BPS = 150;
const SCALE = 1_000_000n;
const BPS_DENOM = 10_000n;

/** EMA state in fixed point: ema = price * SCALE, updated by ema += (price*SCALE - ema) * 2 / (n + 1). */
let fastEma: bigint | null = null;
let slowEma: bigint | null = null;
/** Highest close (raw price units) since the current position was opened. */
let peakClose = 0n;
/** Fill price (raw price units) of the current position's entry buy, 0n when flat. */
let entryPrice = 0n;
/** Seq of the batch on which the last exit was decided; buys are blocked for COOLDOWN_BARS after it. */
let lastExitSeq = -1_000_000;

function updateEma(current: bigint | null, price: bigint, bars: number): bigint {
  if (current === null) return price * SCALE;
  return current + ((price * SCALE - current) * 2n) / BigInt(bars + 1);
}

/** True when the fast EMA clears the slow EMA by more than the hysteresis band. */
function isBullish(): boolean {
  if (fastEma === null || slowEma === null) return false;
  return fastEma * BPS_DENOM > slowEma * (BPS_DENOM + HYSTERESIS_BPS);
}

/** True when the fast EMA sits more than the hysteresis band below the slow EMA. */
function isBearish(): boolean {
  if (fastEma === null || slowEma === null) return false;
  return fastEma * BPS_DENOM < slowEma * (BPS_DENOM - HYSTERESIS_BPS);
}

/** True when the close has fallen TRAIL_BPS below the peak close of this ride. */
function hitTrailingStop(close: bigint): boolean {
  if (peakClose === 0n) return false;
  return close * BPS_DENOM < peakClose * (BPS_DENOM - TRAIL_BPS);
}

/** True when the close has fallen HARD_STOP_BPS below the entry fill price. */
function hitHardStop(close: bigint): boolean {
  if (entryPrice === 0n) return false;
  return close * BPS_DENOM < entryPrice * (BPS_DENOM - HARD_STOP_BPS);
}

await runBars({
  onBatch(state: BarsState, batch): OrderInput[] {
    // Learn the entry fill price from the fills this batch reports: the buy
    // decided on the previous bar filled at this bar's open.
    for (const fill of batch.fills) {
      if (fill.status === 'filled' && fill.side === 'buy' && fill.symbol === SYMBOL) {
        entryPrice = BigInt(fill.price);
        peakClose = entryPrice;
      }
    }
    const close = state.close(SYMBOL);
    if (close === null) return [];
    fastEma = updateEma(fastEma, close, FAST_BARS);
    slowEma = updateEma(slowEma, close, SLOW_BARS);

    // Warm-up bars cannot trade, and the slow EMA needs its history first.
    if (state.warmingUp || state.seq < SLOW_BARS) return [];

    const held = state.positions.get(SYMBOL);
    if (held !== undefined && held.qty > 0n) {
      if (close > peakClose) peakClose = close;
      if (isBearish() || hitTrailingStop(close) || hitHardStop(close)) {
        lastExitSeq = state.seq;
        peakClose = 0n;
        entryPrice = 0n;
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Flat: only buy on a confirmed trend, and not straight after an exit.
    if (state.seq - lastExitSeq <= COOLDOWN_BARS) return [];
    if (!isBullish()) return [];
    const spend = (state.cash * 999n) / 1000n;
    if (spend < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    peakClose = close;
    return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  },
});
