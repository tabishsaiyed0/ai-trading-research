import { strategySchema, Strategy } from "./schema";
import { bedrockConverse } from "../aws/bedrock";
import tickerData from "../../../data/tickers.json";

const SYSTEM = `You are a trading strategy compiler.
Convert natural language trading ideas into JSON matching this Zod schema:
{
  name: string,
  description: string,
  universe: { symbols: string[], timeframe: "1m"|"5m"|"15m"|"1h"|"4h"|"1d" },
  indicators: Array<
    | {type:"SMA", period:number}
    | {type:"EMA", period:number}
    | {type:"RSI", period:number}
    | {type:"MACD", fast:number, slow:number, signal:number}
    | {type:"BBANDS", period:number, stdDev:number}
  >,
  entry: { logic:"AND"|"OR", conditions: Array<{left:string, operator: ">"|"<"|">="|"<="|"=="|"crosses_above"|"crosses_below", right:string}> },
  exit: { logic:"AND"|"OR", conditions: Array<{left:string, operator:string, right:string}>, stopLossPct?:number, takeProfitPct?:number, trailingStopPct?:number },
  positionSizing: { type:"percent_equity"|"fixed"|"kelly", value:number },
  startDate?: "YYYY-MM-DD",
  endDate?: "YYYY-MM-DD"
}
Operands (left/right):
- close, or a numeric literal
- SMA(period), EMA(period), RSI(period)
- MACD(fast,slow,signal) for the MACD line
- MACD_SIGNAL(fast,slow,signal) for the signal line
- MACD_HIST(fast,slow,signal) for the histogram
- BBANDS_UPPER(period,stdDev), BBANDS_MIDDLE(period,stdDev), BBANDS_LOWER(period,stdDev)
Rules:
- "SMA(20) crosses_above SMA(50)" means left:"SMA(20)", operator:"crosses_above", right:"SMA(50)".
- "RSI below 30" means left:"RSI(14)", operator:"<", right:"30".
- MACD crossover means left:"MACD(12,26,9)", operator:"crosses_above", right:"MACD_SIGNAL(12,26,9)".
- Bollinger mean reversion means left:"close", operator:"crosses_below", right:"BBANDS_LOWER(20,2)".
- Every indicator referenced in a condition MUST also appear in the indicators array with the same parameters.
- Default timeframe 1d, default symbols ["SPY"] if not specified.
- Infer stopLossPct / takeProfitPct / trailingStopPct only when mentioned.
- Always return ONLY valid JSON, no markdown.`;

const KNOWN_TICKERS = new Set<string>(tickerData.tickers);
const STOPWORDS = new Set<string>(tickerData.stopwords);

function extractSymbols(input: string): string[] {
  const hasTickerCue =
    /(?:buy|sell|long|short|trade)\s+[A-Z]{1,5}/i.test(input) || /(?:symbol|ticker)\s*[:=]/i.test(input);
  const found: string[] = [];
  const seen = new Set<string>();

  for (const match of input.matchAll(/\b[A-Za-z]{1,5}\b/g)) {
    const raw = match[0];
    const upper = raw.toUpperCase();
    if (seen.has(upper) || STOPWORDS.has(upper)) continue;

    const isKnown = KNOWN_TICKERS.has(upper);
    // Unknown symbols only count when they were written in uppercase after a trading cue.
    const isUppercaseCue = /^[A-Z]{2,4}$/.test(raw) && hasTickerCue;
    if (!isKnown && !isUppercaseCue) continue;

    seen.add(upper);
    found.push(upper);
    if (found.length >= 3) break;
  }

  return found.length ? found : ["SPY"];
}

function parseTimeframe(input: string): "1m" | "5m" | "15m" | "1h" | "4h" | "1d" {
  const lower = input.toLowerCase();
  if (/\b1m\b|\b1\s*min/.test(lower)) return "1m";
  if (/\b5m\b|\b5\s*min/.test(lower)) return "5m";
  if (/\b15m\b|\b15\s*min/.test(lower)) return "15m";
  if (/\b1h\b|\b1\s*hour|\bhourly\b/.test(lower)) return "1h";
  if (/\b4h\b|\b4\s*hour/.test(lower)) return "4h";
  if (/\b1d\b|\bdaily\b|\bday\b/.test(lower)) return "1d";
  return "1d";
}

type RiskType = "sl" | "tp" | "trail";

const RISK_KEYWORDS: Array<{ type: RiskType; re: RegExp }> = [
  { type: "sl", re: /stop\s*loss|stop-loss|\bsl\b/g },
  { type: "tp", re: /take\s*profit|take-profit|\btp\b|\btarget\b|profit\s*target/g },
  { type: "trail", re: /trailing/g },
];

/**
 * Assign each risk keyword the nearest unused percentage within its own
 * clause (between the previous and next risk keyword). This keeps
 * "stop loss 5% and take profit 10%" from stealing a neighbouring value.
 */
function parseRisk(input: string): {
  stopLossPct?: number;
  takeProfitPct?: number;
  trailingStopPct?: number;
} {
  const lower = input.toLowerCase();
  const keywords: Array<{ type: RiskType; index: number }> = [];
  for (const { type, re } of RISK_KEYWORDS) {
    for (const match of lower.matchAll(re)) {
      keywords.push({ type, index: match.index ?? 0 });
    }
  }
  keywords.sort((a, b) => a.index - b.index);

  const percentages = [...lower.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((match) => ({
    value: Number(match[1]),
    index: match.index ?? 0,
  }));

  const used = new Set<number>();
  const values: Partial<Record<RiskType, number>> = {};

  keywords.forEach((keyword, i) => {
    const prevIndex = keywords[i - 1]?.index ?? -Infinity;
    const nextIndex = keywords[i + 1]?.index ?? Infinity;

    const candidates = percentages
      .map((p, pi) => ({ p, pi }))
      .filter(({ p, pi }) => {
        if (used.has(pi)) return false;
        const after = p.index > keyword.index && p.index < nextIndex;
        const before = p.index < keyword.index && p.index > prevIndex;
        return after || before;
      })
      .sort((a, b) => Math.abs(a.p.index - keyword.index) - Math.abs(b.p.index - keyword.index));

    const chosen = candidates[0];
    if (chosen) {
      values[keyword.type] = chosen.p.value;
      used.add(chosen.pi);
    }
  });

  return {
    stopLossPct: values.sl,
    takeProfitPct: values.tp,
    trailingStopPct: values.trail,
  };
}

function numbersAfter(input: string, pattern: RegExp): number[] {
  return [...input.matchAll(pattern)].map((m) => Number(m[1]));
}

function heuristicParse(input: string): Strategy {
  const lower = input.toLowerCase();
  const universeSymbols = extractSymbols(input);
  const timeframe = parseTimeframe(input);
  const risk = parseRisk(input);
  const riskFields = {
    stopLossPct: risk.stopLossPct,
    takeProfitPct: risk.takeProfitPct,
    trailingStopPct: risk.trailingStopPct,
  };

  if (lower.includes("sma") || lower.includes("moving average")) {
    const smaNums = numbersAfter(input, /sma\s*\(?\s*(\d+)/gi);
    const allNums = [...input.matchAll(/\d+/g)].map((m) => Number(m[0]));
    const source = smaNums.length >= 2 ? smaNums : allNums;
    const fast = source[0] || 20;
    const slow = source[1] || 50;
    return strategySchema.parse({
      name: `SMA ${fast}/${slow} Crossover`,
      description: input,
      universe: { symbols: universeSymbols, timeframe },
      indicators: [
        { type: "SMA", period: fast },
        { type: "SMA", period: slow },
      ],
      entry: {
        logic: "AND",
        conditions: [{ left: `SMA(${fast})`, operator: "crosses_above", right: `SMA(${slow})` }],
      },
      exit: {
        logic: "AND",
        conditions: [{ left: `SMA(${fast})`, operator: "crosses_below", right: `SMA(${slow})` }],
        ...riskFields,
      },
      positionSizing: { type: "percent_equity", value: 10 },
    });
  }

  if (lower.includes("macd")) {
    const nums = [...input.matchAll(/\d+/g)].map((m) => Number(m[0]));
    const fast = nums[0] || 12;
    const slow = nums[1] || 26;
    const signal = nums[2] || 9;
    return strategySchema.parse({
      name: `MACD ${fast}/${slow}/${signal} Crossover`,
      description: input,
      universe: { symbols: universeSymbols, timeframe },
      indicators: [{ type: "MACD", fast, slow, signal }],
      entry: {
        logic: "AND",
        conditions: [
          { left: `MACD(${fast},${slow},${signal})`, operator: "crosses_above", right: `MACD_SIGNAL(${fast},${slow},${signal})` },
        ],
      },
      exit: {
        logic: "AND",
        conditions: [
          { left: `MACD(${fast},${slow},${signal})`, operator: "crosses_below", right: `MACD_SIGNAL(${fast},${slow},${signal})` },
        ],
        ...riskFields,
      },
      positionSizing: { type: "percent_equity", value: 10 },
    });
  }

  if (lower.includes("bollinger") || lower.includes("bbands")) {
    const nums = [...input.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const period = nums[0] && nums[0] <= 500 ? nums[0] : 20;
    const stdDev = nums[1] && nums[1] >= 0.5 && nums[1] <= 4 ? nums[1] : 2;
    return strategySchema.parse({
      name: `Bollinger ${period}/${stdDev} Mean Reversion`,
      description: input,
      universe: { symbols: universeSymbols, timeframe },
      indicators: [{ type: "BBANDS", period, stdDev }],
      entry: {
        logic: "AND",
        conditions: [{ left: "close", operator: "crosses_below", right: `BBANDS_LOWER(${period},${stdDev})` }],
      },
      exit: {
        logic: "AND",
        conditions: [{ left: "close", operator: "crosses_above", right: `BBANDS_MIDDLE(${period},${stdDev})` }],
        ...riskFields,
      },
      positionSizing: { type: "percent_equity", value: 10 },
    });
  }

  if (lower.includes("rsi")) {
    const periodMatch = lower.match(/\brsi\s*\(?\s*(\d{1,3})\s*\)?/);
    const period = periodMatch ? Number(periodMatch[1]) : 14;
    const belowMatch = lower.match(/below\s*(\d+)/);
    const aboveMatch = lower.match(/above\s*(\d+)/);
    const oversold = belowMatch ? Number(belowMatch[1]) : 30;
    const overbought = aboveMatch ? Number(aboveMatch[1]) : 70;
    return strategySchema.parse({
      name: `RSI ${period} Mean Reversion`,
      description: input,
      universe: { symbols: universeSymbols, timeframe },
      indicators: [{ type: "RSI", period }],
      entry: { logic: "AND", conditions: [{ left: `RSI(${period})`, operator: "<", right: `${oversold}` }] },
      exit: {
        logic: "AND",
        conditions: [{ left: `RSI(${period})`, operator: ">", right: `${overbought}` }],
        ...riskFields,
      },
      positionSizing: { type: "percent_equity", value: 10 },
    });
  }

  return strategySchema.parse({
    name: "AI Generated Strategy",
    description: input,
    universe: { symbols: universeSymbols, timeframe },
    indicators: [
      { type: "SMA", period: 20 },
      { type: "SMA", period: 50 },
    ],
    entry: { logic: "AND", conditions: [{ left: "close", operator: ">", right: "SMA(20)" }] },
    exit: {
      logic: "AND",
      conditions: [{ left: "close", operator: "<", right: "SMA(20)" }],
      ...riskFields,
    },
    positionSizing: { type: "percent_equity", value: 10 },
  });
}

export { extractSymbols, parseTimeframe, parseRisk };

// Avoid hammering Bedrock when credentials/network are unavailable. The
// heuristic fallback is used until the cooldown expires.
let bedrockRetryAfter = 0;

export async function parseNaturalLanguageToStrategy(input: string): Promise<Strategy> {
  const hasAws =
    !!process.env.AWS_ACCESS_KEY_ID || !!process.env.AWS_PROFILE || process.env.NODE_ENV === "production";
  if (hasAws && Date.now() >= bedrockRetryAfter) {
    try {
      const prompt = `Convert this to JSON:\n"${input}"\n\nReturn ONLY JSON.`;
      const text = await bedrockConverse(prompt, SYSTEM);
      const cleaned = text.replace(/```json|```/g, "").trim();
      const json = JSON.parse(cleaned);
      return strategySchema.parse(json);
    } catch (e) {
      bedrockRetryAfter = Date.now() + 60_000;
      console.warn(
        "[parser] bedrock unavailable, using heuristic parser for 60s:",
        e instanceof Error ? e.message : e
      );
    }
  }
  return heuristicParse(input);
}
