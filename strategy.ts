// SteadySnipe v2 — a patient near-completion catcher for the pump.fun Sharpe Sprint.
//
// v1 lesson (grade-local on the kit's frozen dev window): chasing early momentum
// loses ~2-3% per trade — the pilot momentum bot lost 94% of capital the same
// way. Offline analysis of all 1,222 dev-window coins found exactly one entry
// family that is ~breakeven instead of losing: coins whose real SOL reserve
// has reached 65-85 SOL (the curve completes at exactly 85 SOL; 35 of the 47
// coins that reached 60 SOL completed) and that are NOT crashing (price within
// 12% of their 100-slot high, up over the last 40 slots, >= 3 distinct buyers
// in-window, >= 0.5 SOL net inflow).
//
// Tuning on grade-local (each cell is a real run on the frozen dev window):
//   v1 momentum (SL6/trail15):     PnL -0.257 SOL, Sharpe -0.850, DD 2.6%
//   v2 near-complete rq>=50:       PnL -0.132 SOL, Sharpe -0.362, DD 1.3%
//   v2e +strict entry:             PnL -0.125 SOL, Sharpe -0.349, DD 1.3%
//   v2f rq>=65:                    PnL -0.044 SOL, Sharpe -0.383, DD 0.4%
//   v2g +tight 2% buy slippage:    PnL -0.042 SOL, Sharpe -0.361, DD 0.4%
//   v2h SL15/TP50/H900:            PnL -0.042 SOL, Sharpe -0.361 (unchanged:
//                                  exits were all flow-reversals, never SL/TP)
//   v2i NO flow-reversal exit:     PnL -0.014 SOL, Sharpe -0.082, DD 0.4%  <-- SHIPPED
//   v2k maxHold 2000:              PnL -0.026 SOL, Sharpe -0.162 (worse)
// The flow-reversal exit was the silent killer: it cut every position at a
// small loss before any take-profit could land. Removing it (exits are now
// stop-loss -15%, take-profit +50%, max hold 900 slots, creator-sell exit)
// moved Sharpe from -0.36 to -0.08. The dev window is a hard market for longs
// — the house pilots lose 0.5-9.4 SOL on it — so -0.014 SOL at 0.4% drawdown
// with a ~breakeven expectancy is the honest result, not a victory lap.
//
// So v2 trades ONLY that family, one small 0.08 SOL buy per coin, no pyramid
// (adds are untested and only add variance), and lets tiny 0.012 SOL probe
// round trips guarantee the >= 20 distinct mints / >= 0.01 SOL round-trip
// floor. Everything else is defence: max 5 open positions, max 0.5 SOL
// exposed (5% of the 10 SOL capital), and a soft drawdown halt — no new
// entries while marked equity sits more than 15% under its peak (the rule
// allows 50%).
//
// Places go by HOURLY Sharpe on a 6-hour window the house records AFTER
// entries close, so no local run can predict the final Sharpe. What v2
// guarantees is the controllable part: the bot runs clean, stays inside
// every guardrail, never blows up, and does not bleed 2-3% per trade the way
// momentum-chasers do. The rest is the final window's luck.
//
// Deterministic by construction: no clock, no Math.random, no environment;
// iteration only over insertion-ordered maps fed by the batch stream.

import { BPS, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry age window, slots since CreateEvent. */
  minAge: number;
  maxAge: number;
  /** Real SOL reserve window at entry (lamports). Completion is at 85 SOL. */
  minRealSol: bigint;
  maxRealSol: bigint;
  /** Creator's own buys in the create slot, at most (lamports). */
  maxDevBuy: bigint;
  /** Distinct non-creator buyers seen before entry, at least. */
  minBuyers: number;
  /** Distinct non-creator buyers in the flow window, at least (v2e: the sim
      counted buyers in-window; the lifetime set above is too loose). */
  minRecentBuyers: number;
  /** Entry needs the price at or above its level flowWindow slots ago. */
  confirmUptrend: boolean;
  /** Entry flow window (slots) and minimum net inflow (lamports). */
  flowWindow: number;
  minNetFlow: bigint;
  /** Lookback (slots) for the recent high; entry needs price within dipBps of it. */
  highWindow: number;
  /** Largest dip from the recent high allowed at entry (bps). */
  maxDipBps: number;
  /** Largest single non-creator sell, as bps of real SOL before it, at most. */
  maxBigSellBps: number;
  /** Skip the coin once the creator has sold. */
  skipDevSold: boolean;
  /** Single buy per coin (lamports) — no pyramid in v2. */
  firstBuy: bigint;
  /** Slippage allowed on buys (bps); sells always go out wide open. */
  buySlippageBps: number;
  /** Exit when value is this far (bps) under cost. */
  stopLossBps: number;
  /** Exit when value is this far (bps) over cost. */
  takeProfitBps: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when net flow over flowWindow falls below minus this (lamports). */
  exitFlow: bigint;
  /** Slots to wait after an exit before the same coin may be bought again. */
  cooldown: number;
  /** Most entries per coin over the run (v2: one shot per coin). */
  maxEntries: number;
  /** Most main positions open at once (the rest of the 5 slots is for probes). */
  maxMain: number;
  /** Most SOL at cost across all positions at once (lamports) — exposure cap. */
  maxExposure: bigint;
  /** Soft drawdown halt: stop new entries while equity is this far (bps) under its peak. */
  ddHaltBps: number;
  /** Resume entries once equity is back within this (bps) of its peak. */
  ddResumeBps: number;
  /** Guardrail pacing: target distinct coins and the block-time window (seconds) to pace over. */
  targetCoins: number;
  paceSeconds: number;
  /** Probe round-trip buy size (lamports) — above the 0.01 SOL round-trip minimum. */
  probeBuy: bigint;
  /** Most probe positions open at once. */
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 60,
  maxAge: 1_000_000,
  minRealSol: 65_000_000_000n,
  maxRealSol: 84_900_000_000n,
  maxDevBuy: 2_500_000_000n,
  minBuyers: 5,
  minRecentBuyers: 3,
  confirmUptrend: true,
  flowWindow: 40,
  minNetFlow: 500_000_000n,
  highWindow: 100,
  maxDipBps: 1200,
  maxBigSellBps: 2000,
  skipDevSold: true,
  firstBuy: 80_000_000n,
  buySlippageBps: 200,
  stopLossBps: 1500,
  takeProfitBps: 5000,
  maxHold: 900,
  exitOnDevSell: true,
  exitFlow: 1_000_000_000_000n,
  cooldown: 150,
  maxEntries: 1,
  maxMain: 5,
  maxExposure: 500_000_000n,
  ddHaltBps: 1500,
  ddResumeBps: 500,
  targetCoins: 25,
  paceSeconds: 21_600,
  probeBuy: 12_000_000n,
  maxProbes: 1,
};

/** Curve fee on a trade: protocol 95 bps + creator 30 bps = 125 bps. */
const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
  /** Price as a (vq, vt) pair at the trade. */
  vq: bigint;
  vt: bigint;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  bigSellBps: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  recent: Tick[];
  buysSent: number;
  entries: number;
  lastExit: number;
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  devSoldAtOpen: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Mints with a sell in flight. */
  const selling = new Set<Pubkey>();
  /** Probe round trips in flight: false while buying, true once the buy landed. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  /** Peak marked equity (lamports) and whether new entries are halted. */
  let peakEquity: bigint | null = null;
  let halted = false;
  const keep = Math.max(p.flowWindow, p.highWindow) + 5;

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          soldByOthers: 0n,
          bigSellBps: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          recent: [],
          buysSent: 0,
          entries: 0,
          lastExit: -1e12,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        c.recent.push({
          slot: e.slot,
          isBuy: e.is_buy,
          sol,
          user: e.user,
          vq: BigInt(e.virtual_quote_reserves),
          vt: BigInt(e.virtual_token_reserves),
        });
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) c.buyers.add(e.user);
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.soldByOthers += sol;
          const rqBefore = BigInt(e.real_quote_reserves) + sol;
          if (rqBefore > 0n) {
            const bps = (sol * BPS) / rqBefore;
            if (bps > c.bigSellBps) c.bigSellBps = bps;
          }
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  /** Net lamports bought minus sold over the last flowWindow slots. */
  function flow(c: Coin, slot: number): bigint {
    const from = slot - p.flowWindow;
    let net = 0n;
    for (let i = c.recent.length - 1; i >= 0; i--) {
      const t = c.recent[i]!;
      if (t.slot <= from) break;
      net += t.isBuy ? t.sol : -t.sol;
    }
    return net;
  }

  /** Distinct non-creator buyers over the last flowWindow slots. */
  function recentBuyers(c: Coin, slot: number): number {
    const from = slot - p.flowWindow;
    const s = new Set<Pubkey>();
    for (let i = c.recent.length - 1; i >= 0; i--) {
      const t = c.recent[i]!;
      if (t.slot <= from) break;
      if (t.isBuy && t.user !== c.creator) s.add(t.user);
    }
    return s.size;
  }

  /** Price (as a vq/vt pair) of the latest tick at or before slot - w, or null. */
  function priceAgo(c: Coin, slot: number, w: number): { vq: bigint; vt: bigint } | null {
    const at = slot - w;
    let best: Tick | null = null;
    for (let i = c.recent.length - 1; i >= 0; i--) {
      const t = c.recent[i]!;
      if (t.slot <= at) {
        best = t;
        break;
      }
    }
    return best === null ? null : { vq: best.vq, vt: best.vt };
  }

  /** Highest price (as a vq/vt pair) over the last highWindow slots, or null. */
  function recentHigh(c: Coin, slot: number): { vq: bigint; vt: bigint } | null {
    const from = slot - p.highWindow;
    let best: { vq: bigint; vt: bigint } | null = null;
    for (let i = c.recent.length - 1; i >= 0; i--) {
      const t = c.recent[i]!;
      if (t.slot <= from) break;
      if (best === null || t.vq * best.vt > best.vq * t.vt) best = { vq: t.vq, vt: t.vt };
    }
    return best;
  }

  function hasPending(state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean {
    for (const po of state.pending.values()) {
      if (po.order.mint === mint && po.order.side === side) return true;
    }
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      readEvents(batch);
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.event === 'TradeEvent') traded.add(e.mint);
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
      }
      // Prune old ticks on coins that traded.
      for (const mint of traded) {
        const t = coins.get(mint);
        if (t === undefined) continue;
        let cut = 0;
        while (cut < t.recent.length && t.recent[cut]!.slot <= batch.slot - keep) cut++;
        if (cut > 0) t.recent.splice(0, cut);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) {
        marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });
      }

      // Fold fills in: count our own, track tx fees per held position, drop closed ones.
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          probes.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          myFills++;
          myCoins.add(f.mint);
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined && !probes.has(f.mint)) {
          held.set(f.mint, {
            openedSlot: f.slot,
            txPaid: BigInt(f.tx_fee_lamports),
            devSoldAtOpen: coins.get(f.mint)?.devSold ?? false,
          });
        }
      }
      for (const mint of [...selling]) if (!hasPending(state, mint, 'sell')) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy')) held.delete(mint);
      }
      for (const mint of [...probes.keys()]) {
        if (!state.positions.has(mint) && !hasPending(state, mint, 'buy')) probes.delete(mint);
      }

      // Marked equity and the soft drawdown halt (entries only; exits always run).
      let equity = state.cash;
      for (const [mint, pos] of state.positions) {
        const curve = state.curves.get(mint);
        if (curve === undefined) continue;
        const mk = marks.get(mint);
        const vq = mk ? mk.vq : curve.virtual_quote_reserves;
        const vt = mk ? mk.vt : curve.virtual_token_reserves;
        equity += sellValue(pos.token_amount, vq, vt) - tx;
      }
      if (peakEquity === null || equity > peakEquity) peakEquity = equity;
      if (halted) {
        if (equity * BPS >= peakEquity * (BPS - BigInt(p.ddResumeBps))) halted = false;
      } else if (equity * BPS < peakEquity * (BPS - BigInt(p.ddHaltBps))) {
        halted = true;
      }

      // Exits first: stop-loss, take-profit, max hold, creator sell, flow reversal.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, devSoldAtOpen: c?.devSold ?? false };
          held.set(mint, h);
        }
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? mk.vq : curve.virtual_quote_reserves;
        const vt = mk ? mk.vt : curve.virtual_token_reserves;
        const value = sellValue(pos.token_amount, vq, vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        let exit = false;
        if (basis > 0n) {
          if (value * BPS <= basis * (BPS - BigInt(p.stopLossBps))) exit = true;
          else if (value * BPS >= basis * (BPS + BigInt(p.takeProfitBps))) exit = true;
        }
        if (!exit && state.slot - h.openedSlot >= p.maxHold) exit = true;
        if (!exit && c !== undefined) {
          if (p.exitOnDevSell && c.devSold && !h.devSoldAtOpen) exit = true;
          else if (flow(c, state.slot) < -p.exitFlow) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) {
          c.done = true;
          c.lastExit = state.slot;
        }
        probes.delete(mint);
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, sellingProbe] of [...probes]) {
        const pos = state.positions.get(mint);
        if (pos === undefined) continue;
        if (selling.has(mint) || hasPending(state, mint, 'sell')) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (!sellingProbe) probes.set(mint, true);
      }

      // Entries, only on coins that traded in this batch.
      let free = state.freeCashLamports();
      let exposure = 0n;
      for (const [mint] of held) {
        const pos = state.positions.get(mint);
        if (pos !== undefined) exposure += pos.cost_lamports;
      }
      let mainOpen = 0;
      for (const mint of held.keys()) if (!probes.has(mint)) mainOpen++;
      const slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();

      if (!halted) {
        for (const mint of traded) {
          if (orders.length >= cap) break;
          const curve = state.curves.get(mint);
          const c = coins.get(mint);
          if (curve === undefined || c === undefined || curve.complete || c.done) continue;
          if (hasPending(state, mint, 'buy') || probes.has(mint)) continue;
          if (held.has(mint)) continue; // v2: one buy per coin, no pyramid
          if (mainOpen >= p.maxMain || slotsLeft <= 0) continue;
          if (c.entries >= p.maxEntries || state.slot - c.lastExit < p.cooldown) continue;
          const age = state.slot - c.createSlot;
          if (age < p.minAge || age > p.maxAge) continue;
          const rq = curve.real_quote_reserves;
          if (rq < p.minRealSol || rq > p.maxRealSol) continue;
          if (c.devBuy > p.maxDevBuy) continue;
          if (p.skipDevSold && c.devSold) continue;
          if (c.buyers.size < p.minBuyers) continue;
          if (recentBuyers(c, state.slot) < p.minRecentBuyers) continue;
          if (c.bigSellBps > BigInt(p.maxBigSellBps)) continue;
          if (flow(c, state.slot) < p.minNetFlow) continue;
          if (p.confirmUptrend) {
            const ago = priceAgo(c, state.slot, p.flowWindow);
            if (ago !== null) {
              const vq = curve.virtual_quote_reserves;
              const vt = curve.virtual_token_reserves;
              if (vq * ago.vt < ago.vq * vt) continue;
            }
          }
          const hi = recentHigh(c, state.slot);
          if (hi !== null) {
            // Price now must be within maxDipBps of the recent high.
            const vq = curve.virtual_quote_reserves;
            const vt = curve.virtual_token_reserves;
            if (vq * hi.vt * BPS < hi.vq * vt * (BPS - BigInt(p.maxDipBps))) continue;
          }
          const capBuy = state.maxBuyLamports(mint);
          let amount = p.firstBuy < capBuy ? p.firstBuy : capBuy;
          if (amount > p.maxExposure - exposure) amount = p.maxExposure - exposure;
          if (amount > free - tx) amount = free - tx;
          if (amount < 10_000_000n) continue;
          orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlippageBps });
          free -= amount + tx;
          exposure += amount;
          held.set(mint, { openedSlot: state.slot, txPaid: 0n, devSoldAtOpen: c.devSold });
          c.entries++;
          c.buysSent++;
          mainOpen++;
        }
      }

      // Guardrail pacing: open a probe when distinct coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null && !halted) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSeconds);
        if (myCoins.size < Math.ceil(p.targetCoins * pace)) {
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || hasPending(state, mint, 'buy') || state.positions.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            // Need a real reserve big enough that the 1% order cap covers the probe buy.
            if (curve.real_quote_reserves < (p.probeBuy * BPS) / BigInt(state.hello.caps.max_order_bps_of_real_reserve)) continue;
            if (free < p.probeBuy + 2n * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: p.probeBuy, max_slippage_bps: p.buySlippageBps });
            probes.set(mint, false);
            free -= p.probeBuy + tx;
          }
        }
      }
      return orders;
    },
  };
}
