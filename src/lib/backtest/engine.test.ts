import { describe, expect, it } from "vitest";
import { runBacktest } from "@/lib/backtest/engine";
import { strategySchema, type Strategy } from "@/lib/strategy/schema";
import type { OHLCV } from "@/lib/backtest/types";

function makeStrategy(overrides: Partial<Strategy> = {}): Strategy {
  return strategySchema.parse({
    name: "Test Strategy",
    description: "Test strategy",
    universe: { symbols: ["SPY"], timeframe: "1d" },
    indicators: [],
    entry: { logic: "AND", conditions: [{ left: "close", operator: ">", right: "0" }] },
    exit: { logic: "AND", conditions: [{ left: "close", operator: "<", right: "0" }] },
    positionSizing: { type: "fixed", value: 1 },
    ...overrides,
  });
}

function makeBars(closes: number[], highs?: number[], lows?: number[]): OHLCV[] {
  return closes.map((close, i) => ({
    timestamp: new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10),
    open: close,
    high: highs?.[i] ?? close,
    low: lows?.[i] ?? close,
    close,
    volume: 1000,
  }));
}

describe("runBacktest", () => {
  it("enters and exits on signal at the close", () => {
    const strategy = makeStrategy({
      entry: { logic: "AND", conditions: [{ left: "close", operator: ">", right: "11" }] },
      exit: { logic: "AND", conditions: [{ left: "close", operator: "<", right: "10" }] },
    });

    const result = runBacktest(strategy, makeBars([10, 10, 10, 10, 12, 9]), 1000);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].entryPrice).toBe(12);
    expect(result.trades[0].exitPrice).toBe(9);
    expect(result.trades[0].exitReason).toBe("signal");
    expect(result.trades[0].pnl).toBe(-3);
    expect(result.finalEquity).toBe(997);
    expect(result.totalReturnPct).toBeCloseTo(-0.3, 10);
    expect(result.bars).toBe(6);
    expect(result.equityCurve).toHaveLength(6);
  });

  it("honours a stop loss at the configured percentage", () => {
    const strategy = makeStrategy({
      exit: { logic: "AND", conditions: [{ left: "close", operator: "<", right: "0" }], stopLossPct: 5 },
    });

    const result = runBacktest(strategy, makeBars([100, 96], [100, 97], [100, 94]), 1000);

    expect(result.trades[0].exitReason).toBe("stop_loss");
    expect(result.trades[0].exitPrice).toBe(95);
    expect(result.trades[0].pnl).toBe(-5);
  });

  it("honours a take profit at the configured percentage", () => {
    const strategy = makeStrategy({
      exit: { logic: "AND", conditions: [{ left: "close", operator: "<", right: "0" }], takeProfitPct: 10 },
    });

    const result = runBacktest(strategy, makeBars([100, 109], [100, 111], [100, 108]), 1000);

    expect(result.trades[0].exitReason).toBe("take_profit");
    expect(result.trades[0].exitPrice).toBeCloseTo(110, 10);
    expect(result.trades[0].pnl).toBeCloseTo(10, 10);
  });

  it("honours a trailing stop from the post-entry peak", () => {
    const strategy = makeStrategy({
      exit: {
        logic: "AND",
        conditions: [{ left: "close", operator: "<", right: "0" }],
        trailingStopPct: 10,
      },
    });

    const result = runBacktest(
      strategy,
      makeBars([100, 118, 107], [100, 120, 108], [100, 115, 107]),
      1000
    );

    expect(result.trades[0].exitReason).toBe("trailing_stop");
    expect(result.trades[0].exitPrice).toBe(108);
    expect(result.trades[0].pnl).toBe(8);
  });

  it("closes an open position at the last close", () => {
    const result = runBacktest(makeStrategy(), makeBars([100, 105]), 1000);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].exitReason).toBe("eod");
    expect(result.finalEquity).toBe(1005);
    expect(result.equityCurve[result.equityCurve.length - 1].equity).toBe(1005);
  });

  it("sizes percent_equity positions from current equity", () => {
    const strategy = makeStrategy({ positionSizing: { type: "percent_equity", value: 10 } });
    const result = runBacktest(strategy, makeBars([100, 110]), 1000);

    expect(result.trades[0].qty).toBeCloseTo(1, 10);
    expect(result.finalEquity).toBeCloseTo(1010, 10);
    expect(result.totalReturnPct).toBeCloseTo(1, 10);
  });

  it("annualises Sharpe using the strategy timeframe", () => {
    const daily = makeStrategy();
    const hourly = makeStrategy({ universe: { symbols: ["SPY"], timeframe: "1h" } });
    const bars = makeBars([100, 110, 100, 110, 100, 110]);

    const dailyResult = runBacktest(daily, bars, 1000);
    const hourlyResult = runBacktest(hourly, bars, 1000);

    expect(Math.abs(hourlyResult.sharpe)).toBeGreaterThan(Math.abs(dailyResult.sharpe));
    expect(hourlyResult.sharpe / dailyResult.sharpe).toBeCloseTo(Math.sqrt(6.5), 6);
  });

  it("rejects unsupported condition expressions", () => {
    const strategy = makeStrategy({
      entry: { logic: "AND", conditions: [{ left: "FOO(5)", operator: ">", right: "0" }] },
    });

    expect(() => runBacktest(strategy, makeBars([1, 2]), 1000)).toThrow(
      /Unsupported indicator expression/
    );
  });

  it("rejects empty OHLCV input", () => {
    expect(() => runBacktest(makeStrategy(), [], 1000)).toThrow(/No OHLCV/);
  });

  it("runs MACD strategies", () => {
    const closes = Array.from({ length: 120 }, (_, i) => 100 + Math.sin(i / 5) * 10 + i * 0.1);
    const strategy = makeStrategy({
      indicators: [{ type: "MACD", fast: 12, slow: 26, signal: 9 }],
      entry: {
        logic: "AND",
        conditions: [
          { left: "MACD(12,26,9)", operator: "crosses_above", right: "MACD_SIGNAL(12,26,9)" },
        ],
      },
      exit: {
        logic: "AND",
        conditions: [
          { left: "MACD(12,26,9)", operator: "crosses_below", right: "MACD_SIGNAL(12,26,9)" },
        ],
      },
    });

    const result = runBacktest(strategy, makeBars(closes), 10000);
    expect(result.bars).toBe(120);
    expect(Number.isFinite(result.sharpe)).toBe(true);
  });

  it("runs Bollinger Band strategies", () => {
    const closes = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 4) * 12);
    const strategy = makeStrategy({
      indicators: [{ type: "BBANDS", period: 20, stdDev: 2 }],
      entry: {
        logic: "AND",
        conditions: [{ left: "close", operator: "crosses_below", right: "BBANDS_LOWER(20,2)" }],
      },
      exit: {
        logic: "AND",
        conditions: [{ left: "close", operator: "crosses_above", right: "BBANDS_MIDDLE(20,2)" }],
      },
    });

    const result = runBacktest(strategy, makeBars(closes), 10000);
    expect(result.bars).toBe(80);
    expect(Number.isFinite(result.sharpe)).toBe(true);
  });
});
