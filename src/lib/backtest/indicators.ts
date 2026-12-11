export function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let emaPrev: number | null = null;
  for (let i = 0; i < values.length; i++) {
    if (i === period - 1) {
      const slice = values.slice(0, period);
      emaPrev = slice.reduce((a, b) => a + b, 0) / period;
      out[i] = emaPrev;
    } else if (i >= period) {
      emaPrev = values[i] * k + (emaPrev as number) * (1 - k);
      out[i] = emaPrev;
    }
  }
  return out;
}

// EMA over a series that may contain leading nulls (used for MACD signal line).
export function emaSparse(values: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev: number | null = null;
  let seed: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) continue;
    if (prev == null) {
      seed.push(v);
      if (seed.length === period) {
        prev = seed.reduce((a, b) => a + b, 0) / period;
        out[i] = prev;
        seed = [];
      }
    } else {
      prev = v * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

export function rsi(values: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export type MacdSeries = {
  macd: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
};

export function macd(values: number[], fast = 12, slow = 26, signalPeriod = 9): MacdSeries {
  const fastEma = ema(values, fast);
  const slowEma = ema(values, slow);
  const macdLine = values.map((_, i) => {
    const f = fastEma[i];
    const s = slowEma[i];
    return f != null && s != null ? f - s : null;
  });
  const signalLine = emaSparse(macdLine, signalPeriod);
  const histogram = macdLine.map((v, i) => {
    const s = signalLine[i];
    return v != null && s != null ? v - s : null;
  });
  return { macd: macdLine, signal: signalLine, histogram };
}

export type BollingerSeries = {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
};

export function bollingerBands(values: number[], period = 20, stdDev = 2): BollingerSeries {
  const middle = sma(values, period);
  const upper: (number | null)[] = Array(values.length).fill(null);
  const lower: (number | null)[] = Array(values.length).fill(null);

  for (let i = period - 1; i < values.length; i++) {
    const mean = middle[i];
    if (mean == null) continue;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      variance += (values[j] - mean) ** 2;
    }
    const sd = Math.sqrt(variance / period);
    upper[i] = mean + stdDev * sd;
    lower[i] = mean - stdDev * sd;
  }

  return { upper, middle, lower };
}

function normalizeKey(expr: string): string {
  return expr.trim().toUpperCase();
}

/**
 * Resolve a condition operand to a numeric series.
 *
 * Supported expressions:
 *   close
 *   <numeric literal>
 *   SMA(n), EMA(n), RSI(n)
 *   MACD(fast,slow,signal), MACD_SIGNAL(fast,slow,signal), MACD_HIST(fast,slow,signal)
 *   BBANDS_UPPER(period,stdDev), BBANDS_MIDDLE(period,stdDev), BBANDS_LOWER(period,stdDev)
 */
export function computeSeries(
  close: number[],
  expr: string,
  cache: Record<string, (number | null)[]>
): (number | null)[] {
  const e = expr.trim();
  // numeric literal
  if (e !== "" && !isNaN(Number(e))) return Array(close.length).fill(Number(e));
  if (e.toLowerCase() === "close") return [...close];

  const key = normalizeKey(e);
  if (cache[key]) return cache[key];

  const smaMatch = e.match(/^SMA\((\d+)\)$/i);
  if (smaMatch) {
    const arr = sma(close, Number(smaMatch[1]));
    cache[key] = arr;
    return arr;
  }
  const emaMatch = e.match(/^EMA\((\d+)\)$/i);
  if (emaMatch) {
    const arr = ema(close, Number(emaMatch[1]));
    cache[key] = arr;
    return arr;
  }
  const rsiMatch = e.match(/^RSI\((\d+)\)$/i);
  if (rsiMatch) {
    const arr = rsi(close, Number(rsiMatch[1]));
    cache[key] = arr;
    return arr;
  }

  const macdMatch = e.match(/^MACD(?:_(SIGNAL|HIST))?\((\d+),(\d+),(\d+)\)$/i);
  if (macdMatch) {
    const kind = (macdMatch[1] ?? "MACD").toUpperCase();
    const fast = Number(macdMatch[2]);
    const slow = Number(macdMatch[3]);
    const signalPeriod = Number(macdMatch[4]);
    const series = macd(close, fast, slow, signalPeriod);
    cache[`MACD(${fast},${slow},${signalPeriod})`] = series.macd;
    cache[`MACD_SIGNAL(${fast},${slow},${signalPeriod})`] = series.signal;
    cache[`MACD_HIST(${fast},${slow},${signalPeriod})`] = series.histogram;
    return kind === "SIGNAL" ? series.signal : kind === "HIST" ? series.histogram : series.macd;
  }

  const bbandsMatch = e.match(/^BBANDS_(UPPER|MIDDLE|LOWER)\((\d+)(?:,([\d.]+))?\)$/i);
  if (bbandsMatch) {
    const kind = bbandsMatch[1].toUpperCase();
    const period = Number(bbandsMatch[2]);
    const stdDev = bbandsMatch[3] ? Number(bbandsMatch[3]) : 2;
    const series = bollingerBands(close, period, stdDev);
    cache[`BBANDS_UPPER(${period},${stdDev})`] = series.upper;
    cache[`BBANDS_MIDDLE(${period},${stdDev})`] = series.middle;
    cache[`BBANDS_LOWER(${period},${stdDev})`] = series.lower;
    return kind === "MIDDLE" ? series.middle : kind === "LOWER" ? series.lower : series.upper;
  }

  throw new Error(
    `Unknown indicator expr: ${expr}. Supported: close, numeric literal, SMA(n), EMA(n), RSI(n), ` +
      `MACD(fast,slow,signal), MACD_SIGNAL(...), MACD_HIST(...), ` +
      `BBANDS_UPPER(period,stdDev), BBANDS_MIDDLE(...), BBANDS_LOWER(...)`
  );
}
