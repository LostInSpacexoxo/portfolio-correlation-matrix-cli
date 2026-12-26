import assert from "node:assert/strict";
import test from "node:test";
import { analyze, compareVenues, riskBudget, rollingDrawdowns } from "../dist/index.js";

const day = 86400000;
const options = { interval: "1d", bars: 4, end: 4 * day, returns: "simple" };
function series(id, prices) {
  return {
    id,
    bars: prices.flatMap((close, i) => (close === null ? [] : [{ time: i * day, close }])),
  };
}
const data = [series("BTC", [1, 2, 2, 1]), series("ETH", [4, 6, 6, 4.5])];
function near(x, y) {
  assert.ok(Math.abs(x - y) < 1e-10, `${x} != ${y}`);
}
test("sample covariance, annualization and beta use one consistent sample", () => {
  const r = analyze(data, options);
  assert.equal(r.observations, 3);
  near(r.covariance[0][1], 7 / 24);
  near(r.assets[0].volatility, Math.sqrt((365 * 7) / 12));
  near(r.assets[1].beta, 0.5);
  near(analyze(data, { ...options, benchmark: "ETH" }).assets[0].beta, 2);
  near(r.pearson[1][0], 1);
  near(r.spearman[0][1], 1);
});
test("log returns, average tied ranks and constant series", () => {
  const r = analyze(
    [series("BTC", [1, 2, 4, 4]), series("ETH", [1, 4, 8, 8]), series("USD", [1, 1, 1, 1])],
    { ...options, returns: "log", benchmark: "USD" },
  );
  near(r.covariance[0][0], Math.log(2) ** 2 / 3);
  near(r.spearman[0][1], Math.sqrt(3) / 2);
  assert.equal(r.pearson[2][2], null);
  assert.equal(r.assets[0].beta, null);
});
test("grid sorts, trims, counts missing bars and never jumps across gaps", () => {
  const a = series("BTC", [1, 2, null, 4, 2, 10]);
  a.bars.reverse();
  const b = series("ETH", [4, 2, 9, 2, 4]);
  const grid = { ...options, bars: 5, end: 5 * day };
  const r = analyze([a, b], grid);
  assert.equal(r.observations, 2);
  assert.equal(r.assets[0].missing, 1);
  near(r.pearson[0][1], -1);
  assert.throws(() => analyze([a, b], { ...grid, missing: "error" }), /missing/);
  assert.throws(() => analyze([a], options), /observations/);
  a.bars.push({ time: day, close: 3 });
  assert.throws(() => analyze([a], grid), /duplicate/);
  assert.throws(() => analyze([series("BTC", [1, 0, 1, 2])], options), /close/);
});
test("rolling peak expires, duration counts elapsed bars, missing latest stays unknown", () => {
  const r = rollingDrawdowns([10, 8, null, 4, 6, null], 4);
  assert.deepEqual(r[0], { maxDrawdown: -0.6, currentDrawdown: -0.6, durationBars: 3 });
  assert.deepEqual(r[1], { maxDrawdown: -0.5, currentDrawdown: -0.25, durationBars: 2 });
  assert.equal(r[2].currentDrawdown, null);
});
test("portfolio risk decomposes into Euler contributions", () => {
  const r = riskBudget(data, [0.5, 0.5], options);
  const vol = Math.sqrt((365 * 7) / 12);
  near(r.volatility, 0.75 * vol);
  near(r.diversificationRatio, 1);
  near(r.contributions[0].marginal, vol);
  near(r.contributions[0].varianceShare, 2 / 3);
  near(
    r.contributions.reduce((sum, c) => sum + c.component, 0),
    r.volatility,
  );
  for (const weights of [[1], [-1, 2], [0, 0], [1, 1], [NaN, 1]])
    assert.throws(() => riskBudget(data, weights, options), /weight/);
});
test("relative close RMS error and return correlation", () => {
  const r = compareVenues([data[0], series("other", [2, 4, 4, 2])], options);
  near(r.pairs[0].trackingError, 1);
  near(r.pairs[0].pearson, 1);
});

test("benchmark accepts a base symbol or exact venue-qualified ID", () => {
  const markets = [
    series("BTC/USDT@binance", [1, 2, 2, 1]),
    series("ETH/USDT@binance", [4, 6, 6, 4.5]),
  ];
  const r = analyze(markets, { ...options, benchmark: "ETH" });
  assert.equal(r.benchmark, "ETH/USDT@binance");
  near(r.assets[0].beta, 2);
  assert.throws(() => analyze(markets, { ...options, benchmark: "XYZ" }), /benchmark/);
});
test("fully hedged basket has zero variance and undefined ratios", () => {
  const flat = riskBudget(
    [series("A", [1, 1.5, 1.5, 0.75]), series("B", [1, 0.5, 0.5, 0.75])],
    [0.5, 0.5],
    options,
  );
  assert.equal(flat.variance, 0);
  assert.equal(flat.diversificationRatio, null);
  assert.equal(flat.contributions[0].varianceShare, null);
  assert.equal(flat.contributions[1].marginal, null);
});
test("off-grid observations and mismatched grid boundaries are rejected", () => {
  const broken = series("BTC", [1, 2, 2, 1]);
  broken.bars[1].time += 1;
  assert.throws(() => analyze([broken], options), /off-grid/);
  assert.throws(() => analyze(data, { ...options, end: 1 }), /boundary/);
});
