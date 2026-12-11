# AGENTS.md — AI Trading Research

Project context and operating notes for AI coding agents. Read this before changing code.

## What this project is

A single-page **natural-language → trading strategy → backtest** research tool.

1. User types a plain-English idea, e.g. _"Buy SPY when SMA 20 crosses above SMA 50, sell when SMA 20 crosses below SMA 50 with 5% stop loss."_
2. `POST /api/parse-strategy` compiles it into a validated **strategy JSON** (via AWS Bedrock, or a local heuristic fallback).
3. `POST /api/backtest` fetches OHLCV data, runs a deterministic long-only bar-by-bar simulation, and returns metrics, trades, and an equity curve.
4. The UI renders metrics, five chart tabs, a trade table, multi-symbol tabs, exports (trades CSV, equity CSV, JSON), and share links.

This is a research/demo app — not production trading infrastructure. It has no auth and does not place orders. It is currently long-only, single-position, and has no commissions/slippage.

## Stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16.3.4 (App Router), React 19.2.8, TypeScript strict |
| Styling | Tailwind CSS v4, shadcn/ui (new-york, neutral), Radix, lucide-react |
| Charts | Recharts 3 |
| Validation | Zod 4 |
| Cache / rate limit | Redis via ioredis 6 (optional, degrades silently) |
| Persistence | AWS S3 (optional) |
| LLM | AWS Bedrock Converse API (optional) |
| Market data | Yahoo Finance (primary), Alpaca (optional fallback), S3/Redis caches, deterministic mock |
| Tests | Vitest 5 (`src/**/*.test.ts`) |

Path alias: `@/*` → `./src/*`.

## Quick start

```bash
npm install
docker compose up -d      # Redis on :6379 (optional)
cp .env.example .env.local
npm run dev               # http://localhost:3000
```

Works fully offline: no Redis/AWS keys → heuristic parser + live Yahoo data. Tick **"Use deterministic mock data"** in the UI (or send `useMock: true` to the API) for reproducible offline runs.

Scripts:

```bash
npm run dev        # Next dev server
npm run build      # production build
npm run start      # production server
npm run lint       # ESLint
npm run typecheck  # tsc --noEmit
npm test           # Vitest (single run)
npm run test:watch # Vitest (watch)
```

CI runs `typecheck`, `lint`, `test`, and `build` on Node 22 (`.github/workflows/ci.yml`).

## Request flows

### Parse strategy

`src/app/api/parse-strategy/route.ts`

- Rate limit bucket `parse` (30 req/min/IP).
- Rejects prompts longer than 2000 characters.
- Redis cache key `strategy:nl:<sha256(prompt)>`, TTL 1h.
- `src/lib/strategy/parser.ts`:
  - Uses Bedrock if `AWS_ACCESS_KEY_ID`, `AWS_PROFILE`, or `NODE_ENV=production`; otherwise heuristic.
  - Bedrock model: `BEDROCK_MODEL_ID` (default `anthropic.claude-3-5-sonnet-20241022-v2:0`), temp 0.2, max 2048 tokens.
  - If Bedrock fails, the heuristic parser is used and Bedrock is skipped for 60 seconds to avoid repeated credential/network failures.
  - Heuristic supports SMA/moving-average crossover, RSI mean reversion, MACD crossover, Bollinger Band mean reversion, and a generic `close > SMA(20)` fallback.
  - Symbols are matched case-insensitively against `data/tickers.json` (plus uppercase tokens after a trading cue); default `["SPY"]`.
  - Risk percentages are assigned per clause, so `"stop loss 5% and take profit 10%"` yields SL 5 / TP 10.

### Backtest

`src/app/api/backtest/route.ts`

- Rate limit bucket `backtest` (20 req/min/IP).
- Body: `{ strategy, initialCapital?, useMock?, startDate?, endDate? }`.
- Strategy date fields take precedence over body dates. Default window is the last 1 year.
- Max 5 symbols (deduped, uppercased); multi-symbol fan-out uses a 30s abort timeout propagated into provider fetches.
- `useMock` defaults to **false** (live Yahoo data). Mock is deterministic GBM seeded by symbol/timeframe/start and clipped to the resolved date window.
- Redis backtest cache is read **and** written. Key:
  `backtest:v2:<symbol>:<strategyHash>:<timeframe>:<resolvedStart>_<resolvedEnd>:<initialCapital>:<mock|live>`, TTL 5 min.
- Best-effort writes full artifacts to S3 under `backtests/<ts>-<symbol>-<name>.json` (S3 artifacts are write-only; they are not read back).
- One symbol → returns the enriched result object directly.
- Multiple symbols → `{ results: { [symbol]: result }, errors?, meta }`, status 207 on partial failure. The UI renders per-symbol tabs.
- Unsupported/typo'd condition expressions produce a 400 with an actionable message listing supported operands.

## Core data model

`src/lib/strategy/schema.ts` defines `Strategy` (Zod). Shape:

```json
{
  "name": "SMA 20/50 Crossover",
  "description": "Buy SPY when ...",
  "universe": { "symbols": ["SPY"], "timeframe": "1d" },
  "indicators": [{ "type": "SMA", "period": 20 }, { "type": "SMA", "period": 50 }],
  "entry": { "logic": "AND", "conditions": [{ "left": "SMA(20)", "operator": "crosses_above", "right": "SMA(50)" }] },
  "exit": { "logic": "AND", "conditions": [{ "left": "SMA(20)", "operator": "crosses_below", "right": "SMA(50)" }], "stopLossPct": 5 },
  "positionSizing": { "type": "percent_equity", "value": 10 },
  "startDate": "2023-01-01",
  "endDate": "2024-01-01"
}
```

- Timeframes: `1m | 5m | 15m | 1h | 4h | 1d`.
- Indicator types: `SMA`, `EMA`, `RSI`, `MACD`, `BBANDS` — all five are implemented by the engine.
- Condition operands: numeric literal, `close`, `SMA(n)`, `EMA(n)`, `RSI(n)`, `MACD(fast,slow,signal)`, `MACD_SIGNAL(...)`, `MACD_HIST(...)`, `BBANDS_UPPER(period,stdDev)`, `BBANDS_MIDDLE(...)`, `BBANDS_LOWER(...)`.
- Operators: `> < >= <= == crosses_above crosses_below`.
- `BacktestResult` and `EnrichedBacktestResult` types live in `src/lib/backtest/types.ts`.

## Backtest engine semantics

`src/lib/backtest/engine.ts` — read this before touching simulation logic.

- Long-only, one position at a time, no commissions/slippage/shorting.
- Entries and signal exits fill at the bar **close**.
- Entry runs only when flat; after an exit on a bar, entry is skipped for that bar.
- Exit priority: `stop_loss` > `trailing_stop` > `take_profit` > `signal`.
- Stops are triggered by intrabar `low`/`high` but filled at the exact stop price (optimistic, no gap handling).
- Trailing stop uses the highest `high` since entry.
- An open position is force-closed on the last bar with `exitReason: "eod"`.
- Equity is recorded **after** each bar's actions, so the curve and final equity stay consistent.
- Sizing: `percent_equity` = % of current equity as notional; `fixed` = number of shares; `kelly` is a 10%-of-equity placeholder.
- Metrics: total return, CAGR, Sharpe, max drawdown on mark-to-market equity, win rate, profit factor.
- CAGR and Sharpe annualise with trading-period counts: 1m 98,280; 5m 19,656; 15m 6,552; 1h 1,638; 4h 409.5; 1d 252.
- Indicators are precomputed and cached per expression (`src/lib/backtest/indicators.ts`).
- `profitFactor` is `Infinity` when there are wins and no losses; JSON serialises that as `null`, and the UI renders it as `∞`.

## Market data pipeline

`src/lib/market-data/index.ts` resolves in this order:

1. Redis cache (`ohlcv:<SYM>:<TF>:<start>_<end>`, TTL 60s–1h by timeframe)
2. S3 curated cache (`ohlcv/<SYM>/<TF>/<start>_<end>.json`, plus legacy `<TF>.json` read)
3. Yahoo Finance chart API (no key, 10s timeout). `4h` is fetched as `60m` and aggregated in day-aligned chunks of four bars.
4. Alpaca bars API — only if `ALPACA_API_KEY`/`APCA_API_KEY_ID` is set; feed defaults to `iex`.
5. Throws if every provider fails (`getOHLCV`). Mock is used only when the route explicitly requests it.

Date windows are clamped to provider retention: 1m → 7 days, 5m/15m → 60 days, 1h/4h → 730 days, 1d → unbounded. Caller abort signals are merged with provider timeouts.

Successful provider fetches are written back to Redis and S3 best-effort. All cache/S3 failures are swallowed by design.

## Environment variables

See `.env.example`. Key ones:

- `REDIS_URL` (default `redis://localhost:6379`)
- `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET`, `AWS_PROFILE`
- `BEDROCK_MODEL_ID`
- `MARKET_DATA_S3_PREFIX` (default `ohlcv`)
- `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_DATA_FEED`, `ALPACA_DATA_URL`
- `RATE_LIMIT_DISABLED=1` to bypass limits; `REDIS_VERBOSE=1` / `S3_VERBOSE=1` for logs
- `MOCK_SEED` to override mock data seed

## Code map

```
src/app/page.tsx                     Client page: prompt → strategy → backtest → results
src/app/api/parse-strategy/route.ts  NL parsing endpoint
src/app/api/backtest/route.ts        Backtest endpoint, Redis cache, S3, fan-out
src/lib/strategy/                    Zod schema, Bedrock/heuristic parser, share links, examples
src/lib/backtest/                    Engine, indicators, metrics/CSV helpers, mock GBM, types
src/lib/market-data/                 Provider orchestrator (Redis/S3/Yahoo/Alpaca), date/agg utils
src/lib/redis.ts                     ioredis singleton + safe cache helpers
src/lib/rate-limit.ts                Redis INCR limiter with in-memory fallback
src/lib/aws/                         Bedrock Converse + S3 helpers
src/components/backtest/             Metrics, charts, trades, exports, results panel
src/components/strategy/             Prompt input card, compiled strategy card
src/components/ui/                   shadcn/ui primitives
data/tickers.json                    Heuristic symbol allowlist + stopwords
vitest.config.mts                    Vitest alias/config
.github/workflows/ci.yml             Typecheck + lint + test + build
```

## Conventions

- Keep simulation logic pure and deterministic; no network calls inside `runBacktest`.
- Validate every externally supplied strategy with `strategySchema` before use.
- Redis, S3, and Bedrock are **optional**; every path must still work offline.
- Add an indicator in both `indicators.ts` (`computeSeries` + math) and `engine.ts` (`indicatorExpressions`).
- Prefer extending provider/indicator registries over ad-hoc branches.
- UI is server/client split: the page is `"use client"`; keep chart components client-side.
- Use the `@/` alias and existing shadcn primitives; match the current neutral/emerald visual language.
- Add a Vitest test for any engine/indicator/parser change; run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` before finishing.
- Do not log secrets; keep warning logs behind the existing verbose flags where applicable.

## Status of previously known issues

All of the earlier blockers have been fixed:

1. **Build restored** — `src/components/backtest/export-buttons.tsx` now exists with `ExportButtons`; share encoding lives in `src/lib/strategy/share.ts` (`encodeStrategyParam` / `decodeStrategyParam`).
2. **Multi-symbol UI handled** — `page.tsx` normalises single and multi-symbol responses; `ResultsPanel` renders per-symbol tabs and partial-failure alerts.
3. **Mock toggle added** — the stale "500 bars mock" label is gone; the strategy card has an explicit mock-data checkbox, and the API receives `useMock`.
4. **Backtest cache is read + written** — key includes symbol, strategy hash, timeframe, resolved dates, capital, and mock/live mode.
5. **MACD/BBANDS implemented** — engine, indicators, parser prompt, and heuristics all support them; unsupported expressions now fail fast with an actionable 400.
6. **Intraday annualisation fixed** — Sharpe/CAGR use timeframe-specific periods; 4h aggregation is day-aligned instead of naive groups of four across sessions.
7. **Heuristic parser hardened** — risk percentages are clause-aware, lowercase tickers work, RSI period parsing no longer confuses thresholds, and a keyword at index 0 is handled.
8. **Metadata fixed** — the page title/description are project-specific.
9. **Tests and CI added** — 48 Vitest tests across engine, indicators, parser, share links, performance/CSV, and market-data utils; GitHub Actions runs typecheck, lint, tests, and build.
10. **Yahoo intraday windows clamped** — date windows respect provider retention limits before requests and cache keys are built.

## Intentional limitations / remaining risks

- Long-only, one position at a time; no shorts, pyramiding, commissions, slippage, taxes, or borrow costs.
- Stop/trailing/take-profit fills assume the exact stop price; gaps and intrabar ordering are not modelled.
- Mock data is daily GBM regardless of the requested timeframe; use it for smoke tests, not intraday realism.
- Yahoo Finance is an unofficial API and can rate-limit or change shape. Alpaca is optional and only used when credentials exist.
- Multi-symbol runs are independent per-symbol backtests, not a combined portfolio.
- S3 backtest artifacts are write-only; there is no read-back/history UI. Redis caches are ephemeral.
- No auth, user accounts, database, or order execution. Do not expose this publicly without adding access control.
- `kelly` position sizing is a 10%-of-equity placeholder.
- Rate limiting falls back to per-process memory when Redis is unavailable, so it is not shared across instances.

## Recommended next steps

1. Add commissions/slippage and gap-aware stop fills.
2. Add a combined multi-symbol portfolio mode and benchmark comparison (buy-and-hold).
3. Add walk-forward / out-of-sample analysis and parameter sweeps.
4. Add authentication and a persistent run history if this becomes a shared service.
5. Add more indicators (ATR, ADX, VWAP) and short-selling support.
