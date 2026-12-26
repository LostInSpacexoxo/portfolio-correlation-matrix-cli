import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  analyze,
  compareVenues,
  grid,
  type Options,
  riskBudget,
  validateWeights,
} from "./analysis.js";
import { loadMarkets, type Market, marketId, type Source, type Venue, venues } from "./market.js";
import { ascii, csv } from "./render.js";

const help = `portfolio-correlation-matrix-cli 0.1.0

  matrix         [--assets BTC/USDT,ETH/USDT] [--benchmark BTC] [--window 30]
  risk-budget    --weights BTC=0.5,ETH=0.3,SOL=0.2 [--assets ...]
  compare-venue  --symbol BTC/USDT --exchanges binance,bybit

Options
  --exchanges LIST  Comma-separated venues. Default binance, or binance,bybit for comparison
  --assets LIST     BASE/QUOTE or BASE/QUOTE@venue. Bare assets use USDT (USD on Hyperliquid)
  --weights LIST    Nonnegative weights summing to one, optional for matrix
  --interval SIZE   1m, 5m, 15m, 1h (default), 4h, 1d
  --bars N          Last 3 to 299 closed candles (default 100)
  --window N        Trailing drawdown window in bars (default all)
  --returns TYPE    log (default) or simple
  --missing MODE    drop (default) or error
  --json            Print JSON instead of ASCII
  --csv PATH        Write CSV instead of ASCII
  --help, --version

Venues: ${venues.join(", ")}
Hyperliquid uses BASE/USD perpetuals. All other markets are spot.`;

function market(text: string, venue: Venue): Market {
  const pair = text.toUpperCase();
  return {
    pair: pair.includes("/") ? pair : `${pair}/${venue === "hyperliquid" ? "USD" : "USDT"}`,
    venue,
  };
}
function expand(text: string, defaults: Venue[]) {
  const [pair, venue, ...rest] = text.trim().split("@");
  if (rest.length || venue === "") throw new Error("expected BASE/QUOTE@venue");
  return (venue ? [venue.toLowerCase() as Venue] : defaults).map((v) => market(pair, v));
}
function matches(m: Market, key: string) {
  const [asset, v, ...rest] = key.toUpperCase().split("@");
  return (
    !rest.length &&
    (v === undefined || v === m.venue.toUpperCase()) &&
    (asset === m.pair || asset === m.pair.split("/")[0])
  );
}

function parseWeights(text: string) {
  return text.split(",").map((entry) => {
    const [key, value, ...extra] = entry.trim().split("=");
    if (extra.length || !key || !value?.trim() || !Number.isFinite(Number(value)))
      throw new Error("expected weights like BTC=0.5,ETH=0.5");
    return { key, weight: Number(value) };
  });
}
function weightsFor(markets: Market[], entries: ReturnType<typeof parseWeights>) {
  const result = Array<number>(markets.length).fill(NaN);
  for (const { key, weight } of entries) {
    const choices = markets.flatMap((m, i) => (matches(m, key) ? [i] : []));
    if (choices.length !== 1 || !Number.isNaN(result[choices[0]]))
      throw new Error(`unknown, ambiguous or duplicate weight ${key}`);
    result[choices[0]] = weight;
  }
  validateWeights(result, markets.length);
  return result;
}

export async function run(args: string[], source?: Source): Promise<string> {
  if (!args.length || args.includes("--help") || args.includes("-h")) return help;
  if (args.length === 1 && args[0] === "--version") return "0.1.0";
  const [command, ...flags] = args;
  const compare = command === "compare-venue";
  if (!compare && command !== "matrix" && command !== "risk-budget")
    throw new Error("unknown command, see --help");
  const string = { type: "string" } as const;
  const { values: v } = parseArgs({
    args: flags,
    options: {
      exchanges: string,
      assets: string,
      symbol: string,
      weights: string,
      benchmark: string,
      interval: string,
      bars: string,
      window: string,
      returns: string,
      missing: string,
      json: { type: "boolean" },
      csv: string,
    },
  });
  if (v.csv !== undefined && (v.json || !v.csv)) throw new Error("use --json or --csv PATH");
  if (command !== "matrix" && (v.window !== undefined || v.benchmark !== undefined))
    throw new Error("--window and --benchmark require matrix");
  if (compare ? v.assets !== undefined || v.weights !== undefined : v.symbol !== undefined)
    throw new Error("use --symbol for compare-venue and --assets for baskets");
  const g = grid({
    interval: v.interval as Options["interval"],
    returns: v.returns as Options["returns"],
    missing: v.missing as Options["missing"],
    bars: v.bars === undefined ? undefined : Number(v.bars),
    window: v.window === undefined ? undefined : Number(v.window),
  });
  const exchanges = (v.exchanges ?? (compare ? "binance,bybit" : "binance"))
    .split(",")
    .map((x) => x.trim().toLowerCase() as Venue);
  if (exchanges.some((x) => !venues.includes(x)) || new Set(exchanges).size !== exchanges.length)
    throw new Error(`expected distinct exchanges from ${venues.join(", ")}`);
  const entries = v.weights === undefined ? undefined : parseWeights(v.weights);
  if (command === "risk-budget" && !entries) throw new Error("risk-budget requires --weights");
  const assets = v.assets?.split(",") ?? entries?.map((e) => e.key) ?? ["BTC", "ETH"];
  const symbol = v.symbol ?? "BTC";
  const comparisonPair = symbol.includes("/")
    ? symbol
    : `${symbol}/${exchanges.includes("hyperliquid") ? "USD" : "USDT"}`;
  const markets = compare
    ? exchanges.map((venue) => market(comparisonPair, venue))
    : assets.flatMap((a) => expand(a, exchanges));
  if (compare && (markets.length < 2 || new Set(markets.map((m) => m.pair)).size !== 1))
    throw new Error("compare-venue requires the same pair on at least two exchanges");
  const weights = entries ? weightsFor(markets, entries) : undefined;
  let benchmark: string | undefined;
  if (command === "matrix") {
    const key = v.benchmark ?? "BTC";
    let selected = markets.find((m) => matches(m, key));
    if (!selected) {
      const first = markets[0];
      const [asset, venue, ...rest] = key.split("@");
      if (rest.length || venue === "") throw new Error("invalid benchmark");
      const pair = asset.includes("/") ? asset : `${asset}/${first.pair.split("/")[1]}`;
      selected = market(pair, (venue?.toLowerCase() as Venue) ?? first.venue);
      markets.push(selected);
      weights?.push(0);
    }
    benchmark = marketId(selected.venue, selected.pair);
  }
  const series = await loadMarkets(markets, g, source);
  const risk = weights ? riskBudget(series, weights, g) : undefined;
  const report = compare
    ? compareVenues(series, g)
    : command === "risk-budget" && risk
      ? risk
      : { ...analyze(series, { ...g, benchmark }), risk };
  if (v.csv) {
    await writeFile(v.csv, csv(report));
    return "";
  }
  return v.json ? JSON.stringify(report, null, 2) : ascii(report);
}
