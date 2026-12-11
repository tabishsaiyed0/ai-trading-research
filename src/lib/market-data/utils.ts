import type { Timeframe } from "./types";

export function normalizeSymbol(s: string): string {
  return s.trim().toUpperCase();
}

export function timeframeToYahooInterval(tf: Timeframe): string {
  // Yahoo supports: 1m,2m,5m,15m,30m,60m,90m,1h,1d,5d,1wk,1mo,3mo
  const map: Record<Timeframe, string> = {
    "1m": "1m",
    "5m": "5m",
    "15m": "15m",
    "1h": "60m",
    "4h": "60m", // fetch 1h then aggregate
    "1d": "1d",
  };
  return map[tf];
}

export function timeframeToAlpaca(tf: Timeframe): string {
  const map: Record<Timeframe, string> = {
    "1m": "1Min",
    "5m": "5Min",
    "15m": "15Min",
    "1h": "1Hour",
    "4h": "4Hour",
    "1d": "1Day",
  };
  return map[tf];
}

export function timeframeMs(tf: Timeframe): number {
  const map: Record<Timeframe, number> = {
    "1m": 60_000,
    "5m": 5 * 60_000,
    "15m": 15 * 60_000,
    "1h": 60 * 60_000,
    "4h": 4 * 60 * 60_000,
    "1d": 24 * 60 * 60_000,
  };
  return map[tf];
}

// Yahoo intraday history limits (in calendar days). Daily is unbounded.
const YAHOO_MAX_INTRADAY_DAYS: Partial<Record<Timeframe, number>> = {
  "1m": 7,
  "5m": 60,
  "15m": 60,
  "1h": 730,
  "4h": 730,
};

export function resolveDateWindow(
  timeframe: Timeframe,
  startDate?: string,
  endDate?: string
): { start: Date; end: Date } {
  const now = new Date();
  // default: last 1y
  let end = endDate ? new Date(endDate) : now;
  let start = startDate ? new Date(startDate) : new Date(end);

  if (!startDate) {
    start = new Date(end);
    start.setFullYear(start.getFullYear() - 1);
  }

  // sanity, if start invalid
  if (isNaN(start.getTime())) {
    start = new Date(end);
    start.setFullYear(start.getFullYear() - 1);
  }
  if (isNaN(end.getTime())) end = now;

  // ensure start < end
  if (start >= end) {
    const tmp = new Date(end);
    tmp.setFullYear(tmp.getFullYear() - 1);
    start = tmp;
  }

  // Clamp intraday requests to the provider's documented retention window.
  const maxDays = YAHOO_MAX_INTRADAY_DAYS[timeframe];
  if (maxDays != null) {
    const earliest = new Date(end);
    earliest.setDate(earliest.getDate() - maxDays);
    if (start < earliest) start = earliest;
  }

  return { start, end };
}

export function toYahooUnix(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

export function isoDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function cacheTtlForTimeframe(tf: Timeframe): number {
  switch (tf) {
    case "1m":
    case "5m":
      return 60; // 1 min
    case "15m":
      return 120;
    case "1h":
    case "4h":
      return 300; // 5 min
    case "1d":
    default:
      return 3600; // 1h
  }
}

/**
 * Combine an optional caller signal with a hard timeout. Returns undefined only
 * when neither is available (very old runtimes).
 */
export function timeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal | undefined {
  const timeout =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  if (!signal) return timeout;
  if (!timeout) return signal;
  const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  return anyFn ? anyFn([signal, timeout]) : signal;
}

export function aggregateTo4h(bars: import("@/lib/backtest/types").OHLCV[]): import("@/lib/backtest/types").OHLCV[] {
  const sorted = dedupeSort(bars);
  if (sorted.length === 0) return sorted;

  const out: import("@/lib/backtest/types").OHLCV[] = [];
  let chunk: import("@/lib/backtest/types").OHLCV[] = [];
  let currentDay = "";

  const flush = () => {
    if (chunk.length === 0) return;
    out.push({
      timestamp: chunk[0].timestamp,
      open: chunk[0].open,
      high: Math.max(...chunk.map((b) => b.high)),
      low: Math.min(...chunk.map((b) => b.low)),
      close: chunk[chunk.length - 1].close,
      volume: chunk.reduce((a, b) => a + b.volume, 0),
    });
    chunk = [];
  };

  for (const bar of sorted) {
    const day = bar.timestamp.slice(0, 10);
    if (day !== currentDay) {
      flush();
      currentDay = day;
    } else if (chunk.length === 4) {
      flush();
    }
    chunk.push(bar);
  }
  flush();

  return out;
}

export function dedupeSort(bars: import("@/lib/backtest/types").OHLCV[]): import("@/lib/backtest/types").OHLCV[] {
  const m = new Map<string, import("@/lib/backtest/types").OHLCV>();
  for (const b of bars) m.set(b.timestamp, b);
  return [...m.values()].sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1));
}
