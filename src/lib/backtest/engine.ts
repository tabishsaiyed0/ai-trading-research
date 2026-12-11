import { Strategy, Condition, Indicator } from "../strategy/schema";
import { OHLCV, BacktestResult, Trade, EquityPoint } from "./types";
import { computeSeries } from "./indicators";

// Bars per trading year used for CAGR/Sharpe annualisation.
// Equity sessions are assumed to be 6.5 hours (390 minutes), 252 days/year.
const PERIODS_PER_YEAR: Record<Strategy["universe"]["timeframe"], number> = {
  "1m": 252 * 390,
  "5m": 252 * 78,
  "15m": 252 * 26,
  "1h": 252 * 6.5,
  "4h": (252 * 6.5) / 4,
  "1d": 252,
};

function evalCondition(
  cond: Condition,
  idx: number,
  close: number[],
  cache: Record<string, (number | null)[]>
): boolean {
  const leftSeries = computeSeries(close, cond.left, cache);
  const rightSeries = computeSeries(close, cond.right, cache);
  const l = leftSeries[idx];
  const r = rightSeries[idx];
  if (l == null || r == null) return false;

  switch (cond.operator) {
    case ">":
      return l > r;
    case "<":
      return l < r;
    case ">=":
      return l >= r;
    case "<=":
      return l <= r;
    case "==":
      return Math.abs(l - r) < 1e-9;
    case "crosses_above": {
      const lPrev = leftSeries[idx - 1];
      const rPrev = rightSeries[idx - 1];
      if (lPrev == null || rPrev == null) return false;
      return lPrev <= rPrev && l > r;
    }
    case "crosses_below": {
      const lPrev = leftSeries[idx - 1];
      const rPrev = rightSeries[idx - 1];
      if (lPrev == null || rPrev == null) return false;
      return lPrev >= rPrev && l < r;
    }
    default:
      return false;
  }
}

function evalLogic(
  conditions: Condition[],
  logic: "AND" | "OR",
  idx: number,
  close: number[],
  cache: Record<string, (number | null)[]>
) {
  const results = conditions.map((c) => evalCondition(c, idx, close, cache));
  return logic === "AND" ? results.every(Boolean) : results.some(Boolean);
}

function indicatorExpressions(ind: Indicator): string[] {
  switch (ind.type) {
    case "SMA":
      return [`SMA(${ind.period})`];
    case "EMA":
      return [`EMA(${ind.period})`];
    case "RSI":
      return [`RSI(${ind.period})`];
    case "MACD":
      return [
        `MACD(${ind.fast},${ind.slow},${ind.signal})`,
        `MACD_SIGNAL(${ind.fast},${ind.slow},${ind.signal})`,
        `MACD_HIST(${ind.fast},${ind.slow},${ind.signal})`,
      ];
    case "BBANDS":
      return [
        `BBANDS_UPPER(${ind.period},${ind.stdDev})`,
        `BBANDS_MIDDLE(${ind.period},${ind.stdDev})`,
        `BBANDS_LOWER(${ind.period},${ind.stdDev})`,
      ];
    default:
      return [];
  }
}

function collectIndicatorExprs(strategy: Strategy): string[] {
  const exprs = new Set<string>();
  for (const ind of strategy.indicators) {
    for (const expr of indicatorExpressions(ind)) exprs.add(expr);
  }

  // Pre-warm every condition operand so typos fail fast (and once), not mid-loop.
  const allConds = [...strategy.entry.conditions, ...strategy.exit.conditions];
  for (const c of allConds) {
    for (const expr of [c.left, c.right]) {
      const t = expr.trim();
      if (t === "" || !isNaN(Number(t)) || t.toLowerCase() === "close") continue;
      exprs.add(t);
    }
  }
  return [...exprs];
}

export function runBacktest(
  strategy: Strategy,
  ohlcv: OHLCV[],
  initialCapital = 10000
): BacktestResult {
  if (ohlcv.length === 0) throw new Error("No OHLCV bars provided");

  const close = ohlcv.map((b) => b.close);
  const cache: Record<string, (number | null)[]> = {};

  // Pre-warm all indicator series once (avoids per-bar per-condition recompute)
  const exprs = collectIndicatorExprs(strategy);
  for (const e of exprs) {
    try {
      computeSeries(close, e, cache);
    } catch {
      throw new Error(
        `Unsupported indicator expression in strategy: ${e}. Supported: close, numeric literal, ` +
          `SMA(n), EMA(n), RSI(n), MACD(fast,slow,signal), MACD_SIGNAL(...), MACD_HIST(...), ` +
          `BBANDS_UPPER(period,stdDev), BBANDS_MIDDLE(...), BBANDS_LOWER(...)`
      );
    }
  }

  let equity = initialCapital;
  let position: { entryIdx: number; entryPrice: number; qty: number; peakPrice: number } | null = null;
  const trades: Trade[] = [];
  const equityCurve: EquityPoint[] = [];

  let peak = initialCapital;
  let maxDD = 0;

  for (let i = 0; i < ohlcv.length; i++) {
    const bar = ohlcv[i];
    const price = bar.close;
    let exitedThisBar = false;

    if (position) {
      if (bar.high > position.peakPrice) position.peakPrice = bar.high;

      const shouldExit = evalLogic(strategy.exit.conditions, strategy.exit.logic, i, close, cache);
      const stopLoss = strategy.exit.stopLossPct;
      const takeProfit = strategy.exit.takeProfitPct;
      const trailing = strategy.exit.trailingStopPct;
      let slHit = false,
        tpHit = false,
        trailHit = false;
      if (stopLoss != null) {
        const slPrice = position.entryPrice * (1 - stopLoss / 100);
        if (bar.low <= slPrice) slHit = true;
      }
      if (takeProfit != null) {
        const tpPrice = position.entryPrice * (1 + takeProfit / 100);
        if (bar.high >= tpPrice) tpHit = true;
      }
      if (trailing != null) {
        const trailPrice = position.peakPrice * (1 - trailing / 100);
        if (bar.low <= trailPrice) trailHit = true;
      }
      // Exit priority: stop_loss > trailing_stop > take_profit > signal
      const exitReason = slHit ? "stop_loss" : trailHit ? "trailing_stop" : tpHit ? "take_profit" : shouldExit ? "signal" : null;
      if (exitReason) {
        let exitPrice = price;
        if (slHit) exitPrice = position.entryPrice * (1 - (stopLoss as number) / 100);
        else if (trailHit) exitPrice = position.peakPrice * (1 - (trailing as number) / 100);
        else if (tpHit) exitPrice = position.entryPrice * (1 + (takeProfit as number) / 100);
        const pnl = (exitPrice - position.entryPrice) * position.qty;
        equity += pnl;
        trades.push({
          entryTime: ohlcv[position.entryIdx].timestamp,
          exitTime: bar.timestamp,
          entryPrice: position.entryPrice,
          exitPrice,
          qty: position.qty,
          pnl,
          pnlPct: ((exitPrice - position.entryPrice) / position.entryPrice) * 100,
          exitReason,
          barsHeld: i - position.entryIdx,
        });
        position = null;
        exitedThisBar = true;
      }
    }

    // entry (skip the exit bar to preserve one-action-per-bar behaviour)
    if (!position && !exitedThisBar) {
      const shouldEnter = evalLogic(strategy.entry.conditions, strategy.entry.logic, i, close, cache);
      if (shouldEnter) {
        const sizing = strategy.positionSizing;
        let qty: number;
        if (sizing.type === "percent_equity") {
          // value is % of equity to allocate as notional (e.g. 10 => 10% of equity)
          const notional = equity * (sizing.value / 100);
          qty = notional / price;
        } else if (sizing.type === "fixed") {
          // value is number of shares (not cash). Keeps sizing deterministic across prices.
          qty = sizing.value;
        } else {
          // kelly: simplified as 10% equity until full Kelly (W - (1-W)/R) is implemented
          qty = (equity * 0.1) / price;
        }
        if (qty > 0 && Number.isFinite(qty)) position = { entryIdx: i, entryPrice: price, qty, peakPrice: price };
      }
    }

    // Mark-to-market equity is recorded after all actions for the bar.
    let curEquity = equity;
    if (position) {
      curEquity = equity + (price - position.entryPrice) * position.qty;
    }
    equityCurve.push({ timestamp: bar.timestamp, equity: curEquity });
    if (curEquity > peak) peak = curEquity;
    const dd = peak === 0 ? 0 : ((peak - curEquity) / peak) * 100;
    if (dd > maxDD) maxDD = dd;
  }

  // close open position at last close
  if (position) {
    const last = ohlcv[ohlcv.length - 1];
    const pnl = (last.close - position.entryPrice) * position.qty;
    equity += pnl;
    trades.push({
      entryTime: ohlcv[position.entryIdx].timestamp,
      exitTime: last.timestamp,
      entryPrice: position.entryPrice,
      exitPrice: last.close,
      qty: position.qty,
      pnl,
      pnlPct: ((last.close - position.entryPrice) / position.entryPrice) * 100,
      exitReason: "eod",
      barsHeld: ohlcv.length - 1 - position.entryIdx,
    });
    // Keep the last curve point consistent with the forced close.
    if (equityCurve.length > 0) {
      equityCurve[equityCurve.length - 1] = { timestamp: last.timestamp, equity };
    }
  }

  const finalEquity = equity;
  const totalReturnPct = ((finalEquity - initialCapital) / initialCapital) * 100;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const winRate = trades.length ? (wins.length / trades.length) * 100 : 0;
  const avgWin = wins.length ? wins.reduce((a, b) => a + b.pnl, 0) / wins.length : 0;
  const avgLoss = losses.length ? losses.reduce((a, b) => a + b.pnl, 0) / losses.length : 0;
  const grossProfit = wins.reduce((a, b) => a + b.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b.pnl, 0));
  const profitFactor = grossLoss === 0 ? (grossProfit > 0 ? Infinity : 0) : grossProfit / grossLoss;

  // Sharpe (period returns, annualised for the strategy timeframe)
  const returns: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    returns.push(prev === 0 ? 0 : (equityCurve[i].equity - prev) / prev);
  }
  const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const std = returns.length ? Math.sqrt(returns.reduce((a, b) => a + (b - mean) ** 2, 0) / returns.length) : 0;
  const periodsPerYear = PERIODS_PER_YEAR[strategy.universe.timeframe] ?? 252;
  const sharpe = std === 0 ? 0 : (mean / std) * Math.sqrt(periodsPerYear);

  const years = ohlcv.length / periodsPerYear;
  const cagrPct =
    years <= 0 ? 0 : finalEquity > 0 ? (Math.pow(finalEquity / initialCapital, 1 / years) - 1) * 100 : -100;

  return {
    strategyName: strategy.name,
    initialCapital,
    finalEquity,
    totalReturnPct,
    cagrPct,
    maxDrawdownPct: maxDD,
    sharpe,
    winRate,
    profitFactor,
    totalTrades: trades.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    avgWin,
    avgLoss,
    trades,
    equityCurve,
    bars: ohlcv.length,
  };
}

// Re-export mock helpers for backwards compat (prefer import from ./mock)
export { generateMockOHLCV, seededRandom } from "./mock";
