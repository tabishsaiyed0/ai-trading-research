"use client";
import { useState } from "react";
import type { Strategy } from "@/lib/strategy/schema";
import { strategySchema } from "@/lib/strategy/schema";
import type { EnrichedBacktestResult } from "@/lib/backtest/types";
import { DEFAULT_PROMPT, EXAMPLE_PROMPTS } from "@/lib/strategy/examples";
import { AppHeader } from "@/components/layout/app-header";
import { StrategyPromptCard } from "@/components/strategy/strategy-prompt-card";
import { CompiledStrategyCard } from "@/components/strategy/compiled-strategy-card";
import { ResultsPanel } from "@/components/backtest/results-panel";
import { decodeStrategyParam } from "@/lib/strategy/share";

type BacktestPayload = {
  error?: string;
  errors?: Record<string, string>;
  results?: Record<string, EnrichedBacktestResult>;
} & Partial<EnrichedBacktestResult>;

export default function Home() {
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [strategy, setStrategy] = useState<Strategy | null>(() => {
    try {
      if (typeof window === "undefined") return null;
      const param = new URLSearchParams(window.location.search).get("s");
      if (!param) return null;
      const parsed = strategySchema.safeParse(decodeStrategyParam(param));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  });
  const [results, setResults] = useState<Record<string, EnrichedBacktestResult> | null>(null);
  const [activeSymbol, setActiveSymbol] = useState<string | null>(null);
  const [partialErrors, setPartialErrors] = useState<Record<string, string> | null>(null);
  const [useMock, setUseMock] = useState(false);
  const [loading, setLoading] = useState<"parse" | "backtest" | null>(null);
  const [error, setError] = useState<string | null>(null);

  function resetResults() {
    setResults(null);
    setActiveSymbol(null);
    setPartialErrors(null);
  }

  async function handleParse() {
    setLoading("parse");
    setError(null);
    resetResults();
    try {
      const res = await fetch("/api/parse-strategy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "parse failed");
      setStrategy(data.strategy);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "parse failed");
    } finally {
      setLoading(null);
    }
  }

  async function handleBacktest() {
    if (!strategy) return;
    setLoading("backtest");
    setError(null);
    setPartialErrors(null);
    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strategy, initialCapital: 10000, useMock }),
      });
      const data = (await res.json()) as BacktestPayload;
      if (!res.ok) {
        if (data.errors) setPartialErrors(data.errors);
        throw new Error(data.error || "backtest failed");
      }

      if (data.results) {
        const entries = Object.entries(data.results);
        if (entries.length === 0) throw new Error("backtest returned no results");
        setResults(data.results);
        setActiveSymbol(entries[0][0]);
        setPartialErrors(data.errors ?? null);
      } else if (data.finalEquity != null) {
        const symbol = data.symbol ?? strategy.universe.symbols[0] ?? "SPY";
        setResults({ [symbol]: { ...data, symbol, timeframe: data.timeframe ?? strategy.universe.timeframe } as EnrichedBacktestResult });
        setActiveSymbol(symbol);
        setPartialErrors(null);
      } else {
        throw new Error("unexpected backtest response");
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "backtest failed");
    } finally {
      setLoading(null);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <AppHeader />

      <main className="mx-auto max-w-6xl px-6 py-8 grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-6">
          <StrategyPromptCard
            prompt={prompt}
            examples={EXAMPLE_PROMPTS}
            isParsing={loading === "parse"}
            error={error}
            onPromptChange={setPrompt}
            onGenerate={handleParse}
          />

          {strategy && (
            <CompiledStrategyCard
              strategy={strategy}
              isBacktesting={loading === "backtest"}
              useMock={useMock}
              onUseMockChange={setUseMock}
              onRunBacktest={handleBacktest}
            />
          )}
        </div>

        <div className="space-y-6">
          <ResultsPanel
            results={results}
            activeSymbol={activeSymbol}
            onSelectSymbol={setActiveSymbol}
            errors={partialErrors}
            strategy={strategy}
          />
        </div>
      </main>
    </div>
  );
}
