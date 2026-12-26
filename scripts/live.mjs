import { execFileSync } from "node:child_process";

if (process.env.PORTFOLIO_CORRELATION_LIVE_DATA !== "1") {
  console.error("Set PORTFOLIO_CORRELATION_LIVE_DATA=1 to check public exchange data.");
  process.exit(2);
}
execFileSync("npm", ["run", "build"], { stdio: "inherit" });
const { venues, fetchCandles, analyze, grid } = await import("../dist/index.js");
const options = grid({ interval: "1h", bars: 12 });
let passed = 0;
for (const venue of venues) {
  const pair = ["kraken", "coinbase", "hyperliquid"].includes(venue) ? "BTC/USD" : "BTC/USDT";
  try {
    const series = await fetchCandles(venue, pair, options);
    const report = analyze([series], options);
    console.log(`PASS ${series.id} (${report.observations} returns)`);
    passed++;
  } catch (error) {
    const message = error instanceof Error ? error.message : "request failed";
    const cause = error?.cause;
    const status = cause?.status ?? cause?.statusCode ?? cause?.response?.status;
    if (
      [403, 451].includes(status) ||
      /\b(403|451)\b|restricted location|not available in your (region|country)|geo.?block/i.test(
        message,
      )
    ) {
      console.warn(`SKIP ${venue} access restriction ${status ?? ""} ${message}`);
    } else {
      console.error(`FAIL ${venue} ${message}`);
      process.exitCode = 1;
    }
  }
}
if (!passed) process.exitCode = 1;
