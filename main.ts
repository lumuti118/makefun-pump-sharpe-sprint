// SteadySnipe — Pump.fun Sharpe Sprint paper bot (main.ts, Node 22).
//
// Run by the grader as `node /bot/main.ts` with this directory mounted at /bot.
// See strategy.ts for the full design and README.md for the measured dev-window
// numbers (grade-local on the kit's frozen dev dataset).

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
