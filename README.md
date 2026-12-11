# AI Trading Research

Natural language → trading strategy → backtest. Next.js + AWS + Redis.

## What it does

Type a prompt like _"Buy SPY when SMA 20 crosses above SMA 50"_ — it compiles to a validated strategy JSON and backtests it, returning return, CAGR, Sharpe, drawdown, win rate, profit factor, an equity curve, and every trade.

Features:

- **Strategy compiler** — AWS Bedrock when configured, deterministic heuristic parser otherwise (SMA, EMA, RSI, MACD, Bollinger Bands, risk percentages, timeframes, multi-symbol).
- **Backtest engine** — long-only, one position at a time, configurable sizing, stop loss, take profit, trailing stop, timeframe-aware Sharpe/CAGR.
- **Market data** — Redis → S3 → Yahoo Finance → Alpaca fallback chain, plus a deterministic mock mode for offline/reproducible runs.
- **Multi-symbol** — backtest up to 5 symbols with per-symbol tabs and partial-failure reporting.
- **Exports** — trades CSV, equity CSV, full JSON, and shareable strategy links.
- **Optional infrastructure** — Redis caching/rate limiting and S3 persistence degrade silently when unconfigured.

This is a research/demo app: no auth, no order execution, no commissions/slippage, and no shorting.

## Stack

Next.js 16, React 19, Tailwind v4, shadcn/ui, Recharts, ioredis, AWS SDK (S3 + Bedrock), Zod, Vitest.

## Run

```bash
npm install
docker compose up -d   # redis :6379 (optional — works without it)
npm run dev            # http://localhost:3000
```

Copy `.env.example` to `.env.local` to add AWS keys. Without them the app uses the heuristic parser and live Yahoo data. Tick **"Use deterministic mock data"** before running a backtest for fully offline runs.

## Test

```bash
npm test          # Vitest unit suite
npm run typecheck # tsc --noEmit
npm run lint
npm run build
```

## APIs

### `POST /api/parse-strategy`

```json
{ "prompt": "Buy SPY when RSI 14 drops below 30 with 5% stop loss" }
```

→ `{ "strategy": { ... }, "cached": false }`

### `POST /api/backtest`

```json
{
  "strategy": { "...": "validated strategy JSON" },
  "initialCapital": 10000,
  "useMock": false,
  "startDate": "2023-01-01",
  "endDate": "2024-01-01"
}
```

One symbol returns the enriched result directly:

```json
{
  "strategyName": "SMA 20/50 Crossover",
  "symbol": "SPY",
  "timeframe": "1d",
  "dataSource": "yahoo",
  "startDate": "2025-01-01",
  "endDate": "2026-01-01",
  "finalEquity": 11234.56,
  "sharpe": 1.2,
  "trades": [],
  "equityCurve": []
}
```

Multiple symbols return `{ results, errors?, meta }` with HTTP 207 when some symbols fail.

## Strategy JSON

```json
{
  "name": "SMA 20/50 Crossover",
  "description": "Buy when the fast SMA crosses above the slow SMA",
  "universe": { "symbols": ["SPY"], "timeframe": "1d" },
  "indicators": [{ "type": "SMA", "period": 20 }, { "type": "SMA", "period": 50 }],
  "entry": {
    "logic": "AND",
    "conditions": [{ "left": "SMA(20)", "operator": "crosses_above", "right": "SMA(50)" }]
  },
  "exit": {
    "logic": "AND",
    "conditions": [{ "left": "SMA(20)", "operator": "crosses_below", "right": "SMA(50)" }],
    "stopLossPct": 5
  },
  "positionSizing": { "type": "percent_equity", "value": 10 }
}
```

Condition operands: `close`, numeric literals, `SMA(n)`, `EMA(n)`, `RSI(n)`, `MACD(fast,slow,signal)`, `MACD_SIGNAL(...)`, `MACD_HIST(...)`, `BBANDS_UPPER(period,stdDev)`, `BBANDS_MIDDLE(...)`, `BBANDS_LOWER(...)`.

## Env

- `REDIS_URL` — default `redis://localhost:6379`
- `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_S3_BUCKET`
- `BEDROCK_MODEL_ID` — default Claude 3.5 Sonnet v2
- `MARKET_DATA_S3_PREFIX` — default `ohlcv`
- `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_DATA_FEED` — optional fallback provider
- `RATE_LIMIT_DISABLED=1` — bypass rate limits
- `REDIS_VERBOSE=1`, `S3_VERBOSE=1` — opt-in warnings
- `MOCK_SEED` — override mock data seed

See `AGENTS.md` for architecture, engine semantics, and contributor notes.
