import { describe, expect, it } from "vitest";
import { bollingerBands, computeSeries, ema, macd, rsi, sma } from "@/lib/backtest/indicators";

describe("moving averages", () => {
  it("computes SMA with leading nulls", () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it("computes EMA seeded with the SMA", () => {
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });

  it("keeps RSI in the 0-100 range", () => {
    const values = [
      44, 44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61,
      46.28, 46.28,
    ];
    const series = rsi(values, 14);
    const last = series[series.length - 1] as number;
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThanOrEqual(100);
  });
});

describe("MACD", () => {
  it("aligns macd, signal, and histogram", () => {
    const values = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 4) * 10);
    const series = macd(values, 12, 26, 9);
    expect(series.macd).toHaveLength(values.length);
    expect(series.signal).toHaveLength(values.length);
    expect(series.histogram).toHaveLength(values.length);

    const last = values.length - 1;
    expect(series.macd[last]).not.toBeNull();
    expect(series.signal[last]).not.toBeNull();
    expect(series.histogram[last]).toBeCloseTo(
      (series.macd[last] as number) - (series.signal[last] as number),
      10
    );
  });
});

describe("Bollinger Bands", () => {
  it("uses the SMA as the middle band and places bands symmetrically", () => {
    const values = [1, 2, 3, 4, 5];
    const bands = bollingerBands(values, 3, 2);
    expect(bands.middle[2]).toBe(2);
    expect(bands.upper[2]).toBeCloseTo(2 + 2 * Math.sqrt(2 / 3), 10);
    expect(bands.lower[2]).toBeCloseTo(2 - 2 * Math.sqrt(2 / 3), 10);
    expect(bands.upper[0]).toBeNull();
  });
});

describe("computeSeries", () => {
  const values = Array.from({ length: 80 }, (_, i) => 100 + Math.sin(i / 5) * 8);

  it("resolves literals, close, and basic indicators", () => {
    expect(computeSeries([1, 2, 3], "7", {})).toEqual([7, 7, 7]);
    expect(computeSeries([1, 2, 3], "close", {})).toEqual([1, 2, 3]);
    expect(computeSeries([1, 2, 3], "SMA(2)", {})).toEqual([null, 1.5, 2.5]);
    expect(computeSeries([1, 2, 3], "EMA(2)", {})).toHaveLength(3);
    expect(computeSeries([1, 2, 3], "RSI(2)", {})).toHaveLength(3);
  });

  it("resolves MACD and BBANDS expressions", () => {
    const cache: Record<string, (number | null)[]> = {};
    expect(computeSeries(values, "MACD(12,26,9)", cache)).toHaveLength(values.length);
    expect(computeSeries(values, "MACD_SIGNAL(12,26,9)", cache)).toHaveLength(values.length);
    expect(computeSeries(values, "MACD_HIST(12,26,9)", cache)).toHaveLength(values.length);
    expect(computeSeries(values, "BBANDS_UPPER(20,2)", cache)).toHaveLength(values.length);
    expect(computeSeries(values, "BBANDS_MIDDLE(20,2)", cache)).toHaveLength(values.length);
    expect(computeSeries(values, "BBANDS_LOWER(20,2)", cache)).toHaveLength(values.length);
  });

  it("rejects unknown expressions", () => {
    expect(() => computeSeries(values, "FOO(3)", {})).toThrow(/Unknown indicator expr/);
  });
});
