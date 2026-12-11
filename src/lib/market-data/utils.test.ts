import { describe, expect, it } from "vitest";
import { aggregateTo4h, resolveDateWindow } from "@/lib/market-data/utils";
import type { OHLCV } from "@/lib/backtest/types";

function hourly(date: string, hour: number, price: number): OHLCV {
  const timestamp = `${date}T${String(hour).padStart(2, "0")}:00:00.000Z`;
  return {
    timestamp,
    open: price,
    high: price + 1,
    low: price - 1,
    close: price + 0.5,
    volume: 100,
  };
}

describe("resolveDateWindow", () => {
  it("clamps intraday windows to provider retention", () => {
    const { start, end } = resolveDateWindow("1m", "2020-01-01", "2024-01-31");
    expect(end.toISOString().slice(0, 10)).toBe("2024-01-31");
    expect(start.toISOString().slice(0, 10)).toBe("2024-01-24");
  });

  it("leaves daily windows alone", () => {
    const { start, end } = resolveDateWindow("1d", "2020-01-01", "2024-01-31");
    expect(start.toISOString().slice(0, 10)).toBe("2020-01-01");
    expect(end.toISOString().slice(0, 10)).toBe("2024-01-31");
  });
});

describe("aggregateTo4h", () => {
  it("groups four consecutive bars per trading day", () => {
    const bars = [
      hourly("2024-01-02", 14, 100),
      hourly("2024-01-02", 15, 101),
      hourly("2024-01-02", 16, 102),
      hourly("2024-01-02", 17, 103),
      hourly("2024-01-02", 18, 104),
      hourly("2024-01-02", 19, 105),
      hourly("2024-01-03", 14, 110),
      hourly("2024-01-03", 15, 111),
      hourly("2024-01-03", 16, 112),
      hourly("2024-01-03", 17, 113),
    ];

    const aggregated = aggregateTo4h(bars);
    expect(aggregated).toHaveLength(3);

    expect(aggregated[0]).toMatchObject({
      timestamp: "2024-01-02T14:00:00.000Z",
      open: 100,
      high: 104,
      low: 99,
      close: 103.5,
      volume: 400,
    });
    expect(aggregated[1].timestamp).toBe("2024-01-02T18:00:00.000Z");
    expect(aggregated[1].volume).toBe(200);
    expect(aggregated[2].timestamp).toBe("2024-01-03T14:00:00.000Z");
    expect(aggregated[2].volume).toBe(400);
  });
});
