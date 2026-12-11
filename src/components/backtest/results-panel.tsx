import type { Strategy } from "@/lib/strategy/schema";
import type { EnrichedBacktestResult } from "@/lib/backtest/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyResultsCard } from "@/components/backtest/empty-results-card";
import { PerformanceCard } from "@/components/backtest/performance-card";
import { TradesCard } from "@/components/backtest/trades-card";

type ResultsPanelProps = {
  results: Record<string, EnrichedBacktestResult> | null;
  activeSymbol: string | null;
  onSelectSymbol: (symbol: string) => void;
  errors?: Record<string, string> | null;
  strategy?: Strategy | null;
};

export function ResultsPanel({
  results,
  activeSymbol,
  onSelectSymbol,
  errors,
  strategy,
}: ResultsPanelProps) {
  const symbols = results ? Object.keys(results) : [];
  if (!results || symbols.length === 0) return <EmptyResultsCard />;

  const selected = (activeSymbol && results[activeSymbol]) || results[symbols[0]];

  return (
    <div className="space-y-4">
      {symbols.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Backtest symbols">
          {symbols.map((symbol) => {
            const result = results[symbol];
            return (
              <Button
                key={symbol}
                role="tab"
                aria-selected={selected.symbol === symbol}
                variant={selected.symbol === symbol ? "secondary" : "outline"}
                size="sm"
                onClick={() => onSelectSymbol(symbol)}
                title={`${symbol}: ${result.totalReturnPct.toFixed(2)}% return`}
              >
                {symbol}
                <span
                  className={
                    result.totalReturnPct >= 0 ? "text-emerald-500" : "text-red-500"
                  }
                >
                  {result.totalReturnPct >= 0 ? "+" : ""}
                  {result.totalReturnPct.toFixed(2)}%
                </span>
              </Button>
            );
          })}
        </div>
      )}

      {errors && Object.keys(errors).length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>
            Some symbols failed:{" "}
            {Object.entries(errors)
              .map(([symbol, message]) => `${symbol} — ${message}`)
              .join("; ")}
          </AlertDescription>
        </Alert>
      )}

      <PerformanceCard result={selected} strategy={strategy} />
      <TradesCard trades={selected.trades} />
    </div>
  );
}
