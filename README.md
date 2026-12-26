# portfolio-correlation-matrix-cli

```sh
npm install portfolio-correlation-matrix-cli@0.1.0
npx portfolio-correlation-matrix-cli matrix --assets BTC/USDT,ETH/USDT,SOL/USDT,XRP/USDT
```

For a GitHub install from source, use Node.js 20 or newer.

```sh
git clone https://github.com/LostInSpacexoxo/portfolio-correlation-matrix-cli.git
cd portfolio-correlation-matrix-cli
npm ci
npm run build
node dist/cli.js --help
```

The CLI and typed ESM library read public OHLCV candles through ten Siebly SDKs. They require no exchange credentials and have no trading, account, or telemetry features. Analysis commands contact the selected exchanges. Availability depends on region and market listings.

## Commands

### Matrix

```sh
npx portfolio-correlation-matrix-cli matrix --assets BTC,ETH,SOL --exchanges bybit --interval 1h --bars 168 --window 72
npx portfolio-correlation-matrix-cli matrix --assets BTC/USD@kraken,ETH/USD@coinbase --benchmark ETH --returns simple --json
npx portfolio-correlation-matrix-cli matrix --assets BTC/USDT,ETH/USDT --exchanges binance,okx --missing error --csv matrix.csv
```

Each unqualified asset expands across the selected exchanges in order. A suffix such as `@kraken` selects just that venue. The default basket is BTC and ETH on Binance. Bare asset names use USDT, except on Hyperliquid where they use USD. Use explicit pairs for markets such as Coinbase BTC/USD. Prices are never converted between quote currencies.

The first matching BTC series is the default benchmark. Use a base symbol, pair or venue-qualified pair with `--benchmark` to select another. If absent, the CLI adds the benchmark using the first market's venue and quote unless specified, with zero weight in a weighted matrix. Supply `--weights` to include the risk report.

### Risk budget

```sh
npx portfolio-correlation-matrix-cli risk-budget --weights BTC=0.5,ETH=0.3,SOL=0.2 --interval 1d --bars 90
npx portfolio-correlation-matrix-cli risk-budget --weights BTC/USD@coinbase=0.6,BTC/USD@kraken=0.4 --json
```

Weights define the basket when `--assets` is omitted. Otherwise supply one nonnegative weight per selected market. Weights must sum to one within 1e-9. Use venue-qualified names when a base symbol is ambiguous.

### Compare venues

```sh
npx portfolio-correlation-matrix-cli compare-venue --symbol BTC/USDT --exchanges binance,bybit,kucoin,gateio,htx,okx,bitget
npx portfolio-correlation-matrix-cli compare-venue --symbol BTC/USD --exchanges coinbase,kraken,hyperliquid --csv venues.csv
```

The default comparison is BTC/USDT on Binance and Bybit. Every unordered pair is reported in input order. For bare symbols, comparison uses USD across all venues if Hyperliquid is selected. Hyperliquid reads USD-priced perpetuals, labeled `@hyperliquid-perp` in results. Other venues read spot. A spot/perpetual spread can include contract basis.

## Grid and output

| Option | Meaning |
| --- | --- |
| `--interval` | `1m`, `5m`, `15m`, `1h` (default), `4h`, `1d` |
| `--bars` | 3–299 recent closed candles, default 100. The limit leaves room for an open candle in a 300-row request. |
| `--window` | Trailing drawdown window in bars, from 2 through the requested bar count. Defaults to the full range. |
| `--returns` | `log` (default) or `simple` |
| `--missing` | `drop` (default) or `error` |
| `--json` | Full report on stdout. Matrix rows and columns follow the assets array. |
| `--csv PATH` | Write one CSV with section, one-based row, column and value. Replaces the destination file. |

All series share one UTC grid, from inclusive `start` to exclusive `end`, in epoch milliseconds. The current open bar is excluded. HTX daily candles are assembled from six complete four-hour bars per UTC day. Duplicate and off-grid observations fail validation.

The default policy counts gaps per series and includes a return only when **every** series has both adjacent closes. No interpolation or returns across gaps. Strict mode rejects any gap. At least two common returns are required. The CLI exits 1 on invalid input, unavailable data or write failure. Undefined statistics appear as `n/a` in ASCII, `null` in JSON and empty CSV cells.

### Reading the numbers

- Simple returns are `close / previous - 1`. Log returns use the natural logarithm of the close ratio. Pearson uses returns directly. Spearman uses average ranks for ties.
- Covariance is per bar, with denominator `n - 1`. Annual volatility is the sample standard deviation times the square root of bars per 365 days. Beta divides covariance with the benchmark by benchmark variance.
- Drawdown is close divided by the highest observed close so far in the window, minus one. The maximum drawdown is the most negative result. Duration counts elapsed bars from the latest matching peak to that trough. Gaps count toward elapsed time. A missing final close makes current drawdown unknown.
- For annualized covariance `C` and weights `w`, portfolio variance is `wᵀCw`. Marginal volatility is `(Cw)ᵢ / portfolioVolatility`. Component volatility is weight times marginal volatility. Dividing each component by portfolio volatility gives its variance share. The diversification ratio divides weighted standalone volatility by portfolio volatility.
- Tracking error is the root mean square of `otherClose / referenceClose - 1` over each pair's shared closes. It includes a persistent price difference. Returns use the common sample described above. Volatilities, price errors and drawdowns are fractions, so 0.02 means 2%.

## Example output

These excerpts were rendered with the offline test prices BTC `[1, 2, 2, 1]` and ETH `[4, 6, 6, 4.5]`, four daily bars, simple returns and equal weights. The large moves illustrate how equal capital weights can give different risk shares.

```text
Pearson
asset            | BTC/USDT@binance | ETH/USDT@binance
-----------------+------------------+-----------------
BTC/USDT@binance | 1                | 1
ETH/USDT@binance | 1                | 1

Assets
id               | missing | volatility | beta | maxDrawdown | currentDrawdown | durationBars
-----------------+---------+------------+------+-------------+-----------------+-------------
BTC/USDT@binance | 0       | 14.5917    | 1    | -0.5        | -0.5            | 1
ETH/USDT@binance | 0       | 7.29583    | 0.5  | -0.25       | -0.25           | 1

Risk contributions
id               | missing | weight | volatility | marginal | component | varianceShare
-----------------+---------+--------+------------+----------+-----------+--------------
BTC/USDT@binance | 0       | 0.5    | 14.5917    | 14.5917  | 7.29583   | 0.666667
ETH/USDT@binance | 0       | 0.5    | 7.29583    | 7.29583  | 3.64792   | 0.333333
```

## ESM library

```js
import { analyze, grid, loadMarkets, riskBudget } from "portfolio-correlation-matrix-cli"

const options = grid({ interval: "1h", bars: 100, window: 24 })
const series = await loadMarkets([
  { venue: "kraken", pair: "BTC/USD" },
  { venue: "coinbase", pair: "ETH/USD" }
], options)
console.log(analyze(series, options).pearson)
console.log(riskBudget(series, [0.6, 0.4], options).contributions)
```

Use `fetchCandles(venue, pair, options)` for a single recent series. Reuse a single `grid()` result through acquisition and analysis to pin the closing boundary. Some SDKs only return the latest bars. For historical fixtures pass your own series and set `end` explicitly. The pure functions `analyze`, `compareVenues` and `riskBudget` accept arrays of `{ id, bars: [{ time, close }] }`. Include the benchmark in the input to `analyze`. Library weights follow series order. `rollingDrawdowns(prices, window)` returns one summary per complete window and accepts nulls for missing closes.

```js
import { rollingDrawdowns } from "portfolio-correlation-matrix-cli"

console.log(rollingDrawdowns([10, 8, null, 4, 6], 4))
// [
//   { maxDrawdown: -0.6, currentDrawdown: -0.6, durationBars: 3 },
//   { maxDrawdown: -0.5, currentDrawdown: -0.25, durationBars: 2 }
// ]
```

## Exchange SDKs

The Siebly SDKs provide consistent TypeScript types and handle exchange-specific request signing and WebSocket reconnects. This package uses only their public REST market-data methods. The SDKs retain control of request headers and attribution.

| Venue | npm | Source |
| --- | --- | --- |
| binance | [binance](https://www.npmjs.com/package/binance) | [GitHub](https://github.com/sieblyio/binance) |
| bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [GitHub](https://github.com/sieblyio/bitget-api) |
| bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [GitHub](https://github.com/sieblyio/bybit-api) |
| coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [GitHub](https://github.com/sieblyio/coinbase-api) |
| gateio | [gateio-api](https://www.npmjs.com/package/gateio-api) | [GitHub](https://github.com/sieblyio/gateio-api) |
| htx | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [GitHub](https://github.com/sieblyio/htx-api) |
| hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [GitHub](https://github.com/sieblyio/hyperliquid-api) |
| kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [GitHub](https://github.com/sieblyio/kraken-api) |
| kucoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [GitHub](https://github.com/sieblyio/kucoin-api) |
| okx | [okx-api](https://www.npmjs.com/package/okx-api) | [GitHub](https://github.com/sieblyio/okx-api) |

## Development

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run verify:package
```

Tests use fixtures, loopback HTTP and in-memory signed SDK requests with disposable test material. Package verification requires `tar` and npm dependency access or a populated cache. It inspects the archive and checks the installed executable, ESM API and TypeScript declarations in a temporary project.

`npm run test:live` exits 2 by default. To explicitly run public data checks on all ten venues, run the following command in an environment where exchange access is permitted.

```sh
PORTFOLIO_CORRELATION_LIVE_DATA=1 npm run test:live
```

The check reports access restrictions separately, continues across venues, and fails on unexpected errors or if no venue succeeds. It uses public market data and requires no sandbox account.

MIT licensed.
