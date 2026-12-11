import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractSymbols,
  parseNaturalLanguageToStrategy,
  parseRisk,
  parseTimeframe,
} from "@/lib/strategy/parser";

beforeEach(() => {
  // Force the offline heuristic parser even if the developer shell has AWS creds.
  vi.stubEnv("AWS_ACCESS_KEY_ID", "");
  vi.stubEnv("AWS_PROFILE", "");
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("heuristic symbol extraction", () => {
  it("extracts known tickers case-insensitively", () => {
    expect(extractSymbols("buy aapl when rsi 14 drops below 30")).toEqual(["AAPL"]);
  });

  it("filters indicator and action words", () => {
    expect(extractSymbols("Buy SPY when SMA 20 crosses above SMA 50")).toEqual(["SPY"]);
  });

  it("supports multiple known tickers", () => {
    expect(extractSymbols("trade TSLA and NVDA on a daily chart")).toEqual(["TSLA", "NVDA"]);
  });

  it("falls back to SPY", () => {
    expect(extractSymbols("some random words with no ticker")).toEqual(["SPY"]);
  });
});

describe("parseTimeframe", () => {
  it.each([
    ["use 1 minute bars", "1m"],
    ["use 5 min bars", "5m"],
    ["use 15m bars", "15m"],
    ["use hourly bars", "1h"],
    ["use 4 hour bars", "4h"],
    ["use daily bars", "1d"],
    ["no timeframe mentioned", "1d"],
  ])("%s -> %s", (input, expected) => {
    expect(parseTimeframe(input)).toBe(expected);
  });
});

describe("parseRisk", () => {
  it("does not treat a keyword at index 0 as missing", () => {
    expect(parseRisk("stop loss 5% and take profit 10%")).toEqual({
      stopLossPct: 5,
      takeProfitPct: 10,
      trailingStopPct: undefined,
    });
  });

  it("handles percentage-before-keyword phrasing", () => {
    expect(parseRisk("5% stop loss with 10% take profit")).toEqual({
      stopLossPct: 5,
      takeProfitPct: 10,
      trailingStopPct: undefined,
    });
  });

  it("handles trailing stops", () => {
    expect(parseRisk("use a 3% trailing stop and 5% stop loss")).toEqual({
      stopLossPct: 5,
      takeProfitPct: undefined,
      trailingStopPct: 3,
    });
  });

  it("does not steal a neighbouring clause's percentage", () => {
    expect(parseRisk("stop loss and take profit 10%")).toEqual({
      stopLossPct: undefined,
      takeProfitPct: 10,
      trailingStopPct: undefined,
    });
  });
});

describe("heuristic strategy parsing", () => {
  it("parses an SMA crossover", async () => {
    const strategy = await parseNaturalLanguageToStrategy(
      "Buy SPY when SMA 20 crosses above SMA 50 with a 5% stop loss"
    );

    expect(strategy.name).toBe("SMA 20/50 Crossover");
    expect(strategy.universe.symbols).toEqual(["SPY"]);
    expect(strategy.entry.conditions[0]).toEqual({
      left: "SMA(20)",
      operator: "crosses_above",
      right: "SMA(50)",
    });
    expect(strategy.exit.stopLossPct).toBe(5);
  });

  it("parses RSI without confusing the threshold for the period", async () => {
    const strategy = await parseNaturalLanguageToStrategy(
      "Buy AAPL when RSI 14 drops below 30, sell when RSI 14 goes above 70"
    );

    expect(strategy.name).toBe("RSI 14 Mean Reversion");
    expect(strategy.entry.conditions[0]).toEqual({
      left: "RSI(14)",
      operator: "<",
      right: "30",
    });
    expect(strategy.exit.conditions[0]).toEqual({
      left: "RSI(14)",
      operator: ">",
      right: "70",
    });
  });

  it("parses MACD", async () => {
    const strategy = await parseNaturalLanguageToStrategy(
      "Long QQQ when MACD 12 26 9 crosses above its signal line"
    );

    expect(strategy.name).toBe("MACD 12/26/9 Crossover");
    expect(strategy.indicators).toEqual([{ type: "MACD", fast: 12, slow: 26, signal: 9 }]);
    expect(strategy.entry.conditions[0].operator).toBe("crosses_above");
  });

  it("parses Bollinger Bands", async () => {
    const strategy = await parseNaturalLanguageToStrategy(
      "Buy SPY when price crosses below the lower Bollinger Band 20 2"
    );

    expect(strategy.name).toBe("Bollinger 20/2 Mean Reversion");
    expect(strategy.indicators).toEqual([{ type: "BBANDS", period: 20, stdDev: 2 }]);
  });
});
