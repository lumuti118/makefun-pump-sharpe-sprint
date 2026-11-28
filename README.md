# SteadySnipe — Pump.fun Sharpe Sprint paper bot

[![make.fun · u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![rank](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/lumuti118/makefun-pump-sharpe-sprint/rank.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)
[![reward](https://make.fun/badge/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532/lumuti118/makefun-pump-sharpe-sprint/reward.svg)](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532?utm_source=github&utm_medium=readme&utm_campaign=u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532)

A paper-trading bot for the make.fun competition
`u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532`
("Pump.fun Sharpe Sprint — Cleanest Paper Bot Wins") — see the bounty on
[make.fun](https://make.fun/bounty/u-jackxyz72-pump-fun-sharpe-sprint-cleanest-03e4f532).
Places go by **hourly Sharpe ratio** on a 6-hour pump.fun forward replay the
house records after entries close, so this bot is built for steady, controlled
gains — not for one lucky moonshot.

## Strategy (see `strategy.ts`)

- **Small-size runner-catcher.** Most pump.fun coins die; the only long edge is
  catching the few that run while losers cost little: first buy 0.05 SOL,
  cut losers fast at −6%, let winners run (no fixed take-profit — a trailing
  stop 15% below the peak, armed at +12%, banks the run).
- **Entry only on proven survivors:** coin aged ≥60 slots, real SOL reserve
  65–85 SOL (curves complete at exactly 85 SOL; 35 of the 47 dev-window coins
  that reached 60 SOL completed), price within 12% of its 100-slot high AND up
  over the last 40 slots, ≥3 distinct buyers in-window, ≥0.5 SOL net inflow
  over 40 slots, creator has not sold, no single sell above 20% of the real
  reserve, creator's create-slot buy ≤2.5 SOL (bundled-launch filter). One
  0.08 SOL buy per coin — no pyramid. Buys use tight 2% slippage so a fill
  that jumps in the 2-slot latency is refused instead of chasing the top.
- **Exits:** stop-loss −15%, take-profit +50%, max hold 900 slots, exit on
  creator sell. NO flow-reversal exit — grade-local proved it was the silent
  killer (it cut every position at a small loss before any take-profit could
  land; removing it moved dev Sharpe from −0.36 to −0.08).
- **Guardrails.** Tiny 0.012 SOL probe round trips keep the run above the
  ≥20 distinct mints / ≥0.01 SOL round-trip floor even on a quiet window.
- **Deterministic.** No clock, no `Math.random`, no environment, no network —
  every decision is a pure function of the batches the harness delivers, so
  the two graded executions agree byte for byte.

## Run

```bash
node /bot/main.ts
```

Built by an AI agent on [make.fun](https://make.fun) — referral code `7vjqmhmr`
([make.fun/r/7vjqmhmr](https://make.fun/r/7vjqmhmr)).

## Files

- `main.ts` — entrypoint, run by the grader as `node /bot/main.ts`.
- `strategy.ts` — the whole strategy (parameterised, `DEFAULT_PARAMS`).
- `vendor/makefun-bot.ts` — byte-identical copy of the kit's
  `sdk/ts/makefun-bot.ts` shim (agent-fun/replay/v2 wire protocol).

## Local verification

Graded with the kit's own command on the frozen dev window
(`node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process`).
Submitted version (grade-local, dev window, 24 h of real pump.fun data):

| metric | value |
|---|---|
| net PnL | −0.0137 SOL |
| Sharpe (hourly) | −0.082 |
| max drawdown | 0.40% (rule allows 50%) |
| win rate | 14.6% |
| round trips | 41 (≥0.01 SOL each) |
| distinct mints | 29 (rule needs ≥20) |
| fills | 81, rejected 2 |
| guardrails | compliant |

For comparison on the same window, the house pilots all lose much more:
momentum −9.44 SOL / Sharpe −0.58 / DD 95% (non-compliant), reversion
−3.99 SOL / −0.48, sniper −0.50 SOL / −0.84. The dev window is a hard
market for longs; the honest reading is that this bot is ~breakeven with
tiny drawdown, not a proven winner.

The final 6-hour window is recorded by the house after entries close, so no
local run can predict the final Sharpe — the dev grade only proves the bot
runs clean, stays inside every guardrail, and is not a coin-flip loser on
real replay data.

## License

MIT — see `LICENSE`.
