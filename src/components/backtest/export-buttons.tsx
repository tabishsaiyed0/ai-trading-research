"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { equityCurveToCsv, tradesToCsv } from "@/lib/backtest/performance";
import { encodeStrategyParam } from "@/lib/strategy/share";
import type { BacktestResult } from "@/lib/backtest/types";
import type { Strategy } from "@/lib/strategy/schema";

function safeName(name: string): string {
  return (
    name
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "backtest"
  );
}

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

type ExportButtonsProps = {
  result: BacktestResult & { symbol?: string };
  strategy?: Strategy | null;
};

export function ExportButtons({ result, strategy }: ExportButtonsProps) {
  const [status, setStatus] = useState<string | null>(null);
  const baseName = [result.symbol, result.strategyName, `${result.bars}bars`]
    .filter((part): part is string => Boolean(part))
    .map(safeName)
    .join("-");

  function flash(message: string) {
    setStatus(message);
    window.setTimeout(() => setStatus(null), 2500);
  }

  function exportTradesCsv() {
    download(`${baseName}-trades.csv`, tradesToCsv(result.trades), "text/csv;charset=utf-8");
    flash("Trades CSV downloaded");
  }

  function exportEquityCsv() {
    download(`${baseName}-equity.csv`, equityCurveToCsv(result.equityCurve), "text/csv;charset=utf-8");
    flash("Equity CSV downloaded");
  }

  function exportJson() {
    download(
      `${baseName}.json`,
      JSON.stringify({ exportedAt: new Date().toISOString(), strategy: strategy ?? null, result }, null, 2),
      "application/json"
    );
    flash("JSON downloaded");
  }

  async function copyShareLink() {
    if (!strategy) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("s", encodeStrategyParam(strategy));
      const link = url.toString();
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        flash("Share link copied");
      } else {
        window.prompt("Copy this share link:", link);
        flash("Share link ready");
      }
    } catch {
      flash("Could not copy link");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" variant="outline" onClick={exportTradesCsv} title="Download trades as CSV">
        Trades CSV
      </Button>
      <Button size="sm" variant="outline" onClick={exportEquityCsv} title="Download equity curve as CSV">
        Equity CSV
      </Button>
      <Button size="sm" variant="outline" onClick={exportJson} title="Download strategy + result as JSON">
        JSON
      </Button>
      <Button
        size="sm"
        variant="outline"
        onClick={copyShareLink}
        disabled={!strategy}
        title={strategy ? "Copy a link that re-opens this strategy" : "Parse a strategy first"}
      >
        Share
      </Button>
      {status && (
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {status}
        </span>
      )}
    </div>
  );
}
