import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV2 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import { grid, minutes, type Options } from "./analysis.js";

export const venues = [
  "binance",
  "bitget",
  "bybit",
  "coinbase",
  "gateio",
  "htx",
  "hyperliquid",
  "kraken",
  "kucoin",
  "okx",
] as const;
export type Venue = (typeof venues)[number];
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
export interface MarketSeries {
  id: string;
  bars: Candle[];
}
export type Source = (venue: Venue, pair: string, options?: Options) => Promise<MarketSeries>;
export function marketId(venue: Venue, pair: string) {
  if (!venues.includes(venue)) throw new Error(`unknown exchange ${venue}`);
  if (!/^[A-Z0-9]+\/[A-Z0-9]+$/.test(pair)) throw new Error("expected BASE/QUOTE");
  if (venue === "hyperliquid" && !pair.endsWith("/USD"))
    throw new Error("use BASE/USD for Hyperliquid perpetuals");
  return `${pair}@${venue}${venue === "hyperliquid" ? "-perp" : ""}`;
}
const kucoin = {
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "1h": "1hour",
  "4h": "4hour",
  "1d": "1day",
} as const;
const coinbase = {
  "1m": "ONE_MINUTE",
  "5m": "FIVE_MINUTE",
  "15m": "FIFTEEN_MINUTE",
  "1h": "ONE_HOUR",
  "4h": "FOUR_HOUR",
  "1d": "ONE_DAY",
} as const;
const bybit = { "1m": "1", "5m": "5", "15m": "15", "1h": "60", "4h": "240", "1d": "D" } as const;
const bitget = {
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "1h": "1h",
  "4h": "4h",
  "1d": "1Dutc",
} as const;

function bar(
  time: unknown,
  open: unknown,
  high: unknown,
  low: unknown,
  close: unknown,
  volume: unknown,
): Candle {
  const values = [time, open, high, low, close, volume];
  if (
    values.some(
      (v) =>
        !((typeof v === "string" && v.trim()) || typeof v === "number") ||
        !Number.isFinite(Number(v)),
    )
  )
    throw new Error("malformed OHLCV");
  const [t, o, h, l, c, v] = values.map(Number);
  if (!Number.isSafeInteger(t) || l <= 0 || v < 0 || l > Math.min(o, c) || h < Math.max(o, c))
    throw new Error("invalid OHLCV");
  return { time: t, open: o, high: h, low: l, close: c, volume: v };
}
function standard([t, o, h, l, c, v]: readonly unknown[]) {
  return bar(t, o, h, l, c, v);
}

// Build UTC days from complete four-hour groups, avoiding local-midnight daily bars.
function utcDays(bars: Candle[], g: ReturnType<typeof grid>) {
  const lookup = new Map(bars.map((b) => [b.time, b]));
  if (lookup.size !== bars.length || bars.some((b) => b.time % (g.step / 6) !== 0))
    throw new Error("off-grid or duplicate four-hour candle");
  const days: Candle[] = [];
  for (let time = g.start; time < g.end; time += g.step) {
    const group = Array.from({ length: 6 }, (_, i) => lookup.get(time + (i * g.step) / 6)).filter(
      (b): b is Candle => !!b,
    );
    if (group.length === 6)
      days.push({
        time,
        open: group[0].open,
        close: group[5].close,
        high: Math.max(...group.map((b) => b.high)),
        low: Math.min(...group.map((b) => b.low)),
        volume: group.reduce((v, b) => v + b.volume, 0),
      });
  }
  return days;
}

export function createSource(baseUrl?: string): Source {
  const config = baseUrl ? { baseUrl } : {};
  const network = { timeout: 15000 };
  let hyper: Hyperliquid | undefined;
  async function read(venue: Venue, pair: string, g: ReturnType<typeof grid>): Promise<Candle[]> {
    const { interval, start, end, bars } = g;
    const [base, quote] = pair.split("/");
    const symbol = base + quote,
      dashed = `${base}-${quote}`;
    const from = start / 1000,
      to = end / 1000 - 1;
    const limit = bars + 1;
    switch (venue) {
      case "binance":
        return (
          await new Binance(config, network).getKlines({
            symbol,
            interval,
            startTime: start,
            endTime: end - 1,
            limit,
          })
        ).map(standard);
      case "bitget": {
        const r = await new Bitget(config, network).getSpotCandles({
          symbol,
          granularity: bitget[interval],
          limit: String(limit),
        });
        if (String(r.code) !== "00000") throw new Error("Bitget rejected request");
        return r.data.map(standard);
      }
      case "bybit": {
        const r = await new Bybit(config, network).getKline({
          category: "spot",
          symbol,
          interval: bybit[interval],
          start,
          end: end - 1,
          limit,
        });
        if (r.retCode !== 0) throw new Error(`Bybit error ${r.retCode}`);
        return r.result.list.map(standard);
      }
      case "coinbase": {
        const r = await new Coinbase(config, network).getPublicProductCandles({
          product_id: dashed,
          granularity: coinbase[interval],
          start: String(from),
          end: String(to),
          limit,
        });
        return r.candles.map((b) =>
          bar(Number(b.start) * 1000, b.open, b.high, b.low, b.close, b.volume),
        );
      }
      case "gateio": {
        const r = await new Gate(config, network).getSpotCandles({
          currency_pair: `${base}_${quote}`,
          interval,
          limit,
        });
        return r.map(([t, , c, h, l, o, v]) => bar(Number(t) * 1000, o, h, l, c, v));
      }
      case "htx": {
        const daily = interval === "1d";
        const period = daily ? "4hour" : interval === "1h" ? "60min" : kucoin[interval];
        const r = await new Htx(config, network).getKlines({
          symbol: symbol.toLowerCase(),
          period,
          size: daily ? limit * 6 : limit,
        });
        const candles = r.data.map((b) =>
          bar(b.id * 1000, b.open, b.high, b.low, b.close, b.amount),
        );
        return daily ? utcDays(candles, g) : candles;
      }
      case "hyperliquid": {
        hyper ??= new Hyperliquid(config, network);
        const r = await hyper.getCandles({
          coin: base,
          interval,
          startTime: start,
          endTime: end - 1,
        });
        return r.map((b) => bar(b.t, b.o, b.h, b.l, b.c, b.v));
      }
      case "kraken": {
        const r = await new Kraken(config, network).getCandles({
          pair: (base === "BTC" ? "XBT" : base) + quote,
          interval: minutes[interval],
          since: from - 1,
        });
        const rows = Object.values(r.result).find((v) => Array.isArray(v));
        if (!rows) throw new Error("no OHLC data");
        return rows.map(([t, o, h, l, c, , v]) => bar(t * 1000, o, h, l, c, v));
      }
      case "kucoin": {
        const r = await new Kucoin(config, network).getKlines({
          symbol: dashed,
          type: kucoin[interval],
          startAt: from,
          endAt: to,
        });
        return r.data.map(([t, o, c, h, l, v]) => bar(Number(t) * 1000, o, h, l, c, v));
      }
      case "okx": {
        const period = interval === "1d" ? "1Dutc" : interval.replace("h", "H");
        const r = await new Okx(config, network).getCandles({
          instId: dashed,
          bar: period,
          limit: String(limit),
        });
        return r.filter((row) => String(row[8]) !== "0").map(standard);
      }
    }
  }
  return async (venue, pair, options = {}) => {
    const id = marketId(venue, pair);
    const g = grid(options);
    if (g.end > Date.now())
      throw new Error(`${id}: requested range includes an open or future candle`);
    try {
      const rows = await read(venue, pair, g);
      const bars = rows
        .filter((b) => b.time >= g.start && b.time < g.end)
        .sort((a, b) => a.time - b.time);
      if (!bars.length) throw new Error("no closed candles in requested range");
      if (bars.some((b, i) => b.time % g.step || b.time === bars[i - 1]?.time))
        throw new Error("off-grid or duplicate candle");
      return { id, bars };
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : String((error as { message?: unknown })?.message ?? "SDK request failed");
      throw new Error(`${id}: ${message.slice(0, 200)}`, { cause: error });
    }
  };
}
export const fetchCandles = createSource();

export interface Market {
  venue: Venue;
  pair: string;
}
export async function loadMarkets(
  markets: readonly Market[],
  options: Options = {},
  source: Source = fetchCandles,
) {
  const g = grid(options);
  const unique = new Set(markets.map((m) => marketId(m.venue, m.pair)));
  if (!markets.length || unique.size !== markets.length)
    throw new Error("expected distinct markets");
  const series: MarketSeries[] = [];
  // Keep requests sequential within each venue and share the same closing boundary.
  const pending = Array.from(new Set(markets.map((m) => m.venue)));
  async function worker() {
    while (pending.length) {
      const venue = pending.shift();
      for (const [i, m] of markets.entries()) {
        if (m.venue === venue) series[i] = await source(m.venue, m.pair, g);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
  return series;
}
