import { describe, expect, it } from "vitest";
import { decodeStrategyParam, encodeStrategyParam } from "@/lib/strategy/share";

describe("strategy share links", () => {
  it("round-trips a strategy with unicode text", () => {
    const strategy = {
      name: "Momentum — café",
      description: "Buy when RSI < 30 🚀",
      universe: { symbols: ["SPY"], timeframe: "1d" },
    };

    const encoded = encodeStrategyParam(strategy);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeStrategyParam(encoded)).toEqual(strategy);
  });

  it("returns null for invalid input", () => {
    expect(decodeStrategyParam("not-valid-base64!!")).toBeNull();
    expect(decodeStrategyParam("aGVsbG8")).toBeNull(); // valid base64, invalid JSON
  });
});
