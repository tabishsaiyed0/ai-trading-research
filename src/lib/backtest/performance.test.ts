import { describe, expect, it } from "vitest";
import {
  equityCurveToCsv,
  getMonthlyReturns,
  getPrimaryMetrics,
  sampleEquityCurve,
  tradesToCsv,
} from "@/lib/backtest/performance";
import type { BacktestResult, EquityPoint, Trade } from "@/lib/backtest/types";

const trade: Trade = {
  entryTime: "2024-01-02",
  exitTime: "2024-01-05",
  entryPrice: 100,
  exitPrice: 110,
  qty: 2,
  pnl: 20,
  pnlPct: 10,
  exitReason: 'signal, "manual"',
  barsHeld: 3,
};

const result: BacktestResult = {
  strategyName: "Test",
  initialCapital: 1000,
  finalEquity: 1100,
  totalReturnPct: 10,
  cagrPct: 10,
  maxDrawdownPct: 5,
  sharpe: 1.2,
  winRate: 100,
  profitFactor: Infinity,
  totalTrades: 1,
  winningTrades: 1,
  losingTrades: 0,
  avgWin: 20,
  avgLoss: 0,
  trades: [trade],
  equityCurve: [
    { timestamp: "2024-01-01", equity: 1000 },
    { timestamp: "2024-01-31", equity: 1100 },
  ],
  bars: 2,
};

describe("CSV export helpers", () => {
  it("escapes commas and quotes in trade CSV", () => {
    const csv = tradesToCsv([trade]);
    expect(csv.split("\n")[0]).toBe(
      "index,entryTime,exitTime,entryPrice,exitPrice,qty,pnl,pnlPct,exitReason,barsHeld"
    );
    expect(csv).toContain('"signal, ""manual"""');
  });

  it("writes an equity CSV with a header", () => {
    const csv = equityCurveToCsv([{ timestamp: "2024-01-01", equity: 1000 }]);
    expect(csv).toBe("timestamp,equity\n2024-01-01,1000");
  });
});

describe("chart helpers", () => {
  it("samples long equity curves while keeping the last point", () => {
    const points: EquityPoint[] = Array.from({ length: 100 }, (_, i) => ({
      timestamp: `2024-01-${String((i % 28) + 1).padStart(2, "0")}`,
      equity: 1000 + i,
    }));

    const sampled = sampleEquityCurve(points, 10);
    expect(sampled.length).toBeLessThanOrEqual(11);
    expect(sampled[sampled.length - 1]).toEqual(points[points.length - 1]);
  });

  it("buckets returns by calendar month", () => {
    const monthly = getMonthlyReturns([
      { timestamp: "2024-01-01", equity: 100 },
      { timestamp: "2024-01-31", equity: 110 },
      { timestamp: "2024-02-01", equity: 110 },
      { timestamp: "2024-02-29", equity: 99 },
    ]);

    expect(monthly).toEqual([
      { month: "2024-01", returnPct: 10 },
      { month: "2024-02", returnPct: -10 },
    ]);
  });

  it("formats an infinite profit factor", () => {
    const metrics = getPrimaryMetrics(result);
    expect(metrics.find((m) => m.key === "profitFactor")?.value).toBe("∞");
    expect(metrics.find((m) => m.key === "return")?.value).toBe("10.00%");
  });
});
