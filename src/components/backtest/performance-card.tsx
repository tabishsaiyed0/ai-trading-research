import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { BacktestResult, EnrichedBacktestResult } from "@/lib/backtest/types";
import type { Strategy } from "@/lib/strategy/schema";
import { getPrimaryMetrics, getSecondaryStats } from "@/lib/backtest/performance";
import { StatTile } from "@/components/backtest/stat-tile";
import { PerformanceCharts } from "@/components/backtest/performance-charts";
import { ExportButtons } from "@/components/backtest/export-buttons";

type PerformanceCardProps = {
  result: BacktestResult & Partial<Pick<EnrichedBacktestResult, "symbol" | "timeframe" | "dataSource" | "startDate" | "endDate">>;
  strategy?: Strategy | null;
};

export function PerformanceCard({ result, strategy }: PerformanceCardProps) {
  const primaryMetrics = getPrimaryMetrics(result);
  const secondaryStats = getSecondaryStats(result);
  const range =
    result.startDate && result.endDate ? `${result.startDate} → ${result.endDate}` : undefined;
  const meta = [result.symbol, result.timeframe, result.dataSource, range].filter(Boolean).join(" • ");

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle>Performance — {result.strategyName}</CardTitle>
            {meta && <div className="mt-1 text-xs text-muted-foreground">{meta}</div>}
          </div>
          <ExportButtons result={result} strategy={strategy} />
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-3">
          {primaryMetrics.map((m) => (
            <StatTile key={m.key} label={m.label} value={m.value} />
          ))}
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          {secondaryStats.map((s, i) => (
            <div
              key={s.key}
              className={`flex justify-between ${i < 2 ? "border-t pt-3" : ""}`}
            >
              <dt className="text-muted-foreground">{s.label}</dt>
              <dd className="font-mono">{s.value}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-6">
          <PerformanceCharts result={result} />
        </div>
      </CardContent>
    </Card>
  );
}
