import "./offline.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { run } from "../dist/command.js";
import { marketId } from "../dist/index.js";

async function fixture(venue, pair, { end, step }) {
  const prices = pair.startsWith("BTC/") ? [1, 2, 2, 1] : [4, 6, 6, 4.5];
  return {
    id: marketId(venue, pair),
    bars: prices.map((close, i) => ({
      time: end + (i - 4) * step,
      close,
      open: close,
      high: close,
      low: close,
      volume: 1,
    })),
  };
}
const common = ["--bars", "4", "--interval", "1d", "--returns", "simple"];
test("ASCII matrix and weighted JSON with explicit venues", async () => {
  const args = ["matrix", "--assets", "BTC/USDT@binance,ETH/USD@kraken", ...common];
  const ascii = await run(args, fixture);
  for (const title of ["Pearson", "Spearman", "Covariance", "beta", "maxDrawdown", "durationBars"])
    assert.ok(ascii.includes(title));
  const r = JSON.parse(await run([...args, "--weights", "BTC=0.5,ETH=0.5", "--json"], fixture));
  assert.equal(r.assets[1].id, "ETH/USD@kraken");
  assert.equal(r.assets[1].beta, 0.5);
  assert.equal(r.risk.contributions[0].weight, 0.5);
});
test("matrix adds default benchmark and pins a shared end boundary", async () => {
  const ends = new Set();
  const r = JSON.parse(
    await run(
      ["matrix", "--assets", "ETH/USD", "--exchanges", "kraken,coinbase", "--json", ...common],
      async (...args) => {
        ends.add(args[2].end);
        return fixture(...args);
      },
    ),
  );
  assert.equal(ends.size, 1);
  assert.equal(r.benchmark, "BTC/USD@kraken");
  assert.equal(r.assets.length, 3);
});
test("weights can define the basket", async () => {
  const args = ["risk-budget", "--weights", "BTC=0.5,ETH=0.5", ...common];
  const r = JSON.parse(await run([...args, "--json"], fixture));
  assert.equal(r.contributions.length, 2);
  assert.equal(r.diversificationRatio, 1);
});
test("comparison CSV includes metadata and price errors", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "matrix-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "out.csv");
  await run(
    [
      "compare-venue",
      "--symbol",
      "BTC/USD",
      "--exchanges",
      "coinbase,kraken",
      ...common,
      "--csv",
      path,
    ],
    fixture,
  );
  const csv = await readFile(path, "utf8");
  assert.match(csv, /section,row,column,value/);
  assert.match(csv, /trackingError,0/);
  assert.match(csv, /observations,3/);
  assert.match(csv, /BTC\/USD@kraken/);
});
test("invalid inputs fail before requesting market data", async () => {
  let calls = 0;
  for (const args of [
    ["matrix", "--exchanges", "fake"],
    ["matrix", "--interval", "toString"],
    ["matrix", "--assets", "BTC,BTC"],
    ["matrix", "--bars", "-4"],
    ["matrix", "--returns", "bad"],
    ["matrix", "--missing", "fill"],
    ["matrix", "--json", "--csv", "file"],
    ["matrix", "--live"],
    ["compare-venue", "--exchanges", "kucoin"],
    ["risk-budget"],
    ["risk-budget", "--weights", "BTC=1,ETH="],
    ["risk-budget", "--weights", "BTC=2"],
    ["risk-budget", "--weights", "BTC=1,BTC=0"],
    ["risk-budget", "--assets", "BTC,ETH", "--weights", "BTC=1"],
  ]) {
    await assert.rejects(
      run(args, () => {
        calls++;
        throw new Error("unexpected request");
      }),
    );
  }
  assert.equal(calls, 0);
});

test("venue-qualified weights distinguish repeated symbols", async () => {
  const args = [
    "risk-budget",
    "--weights",
    "BTC@kraken=0.25,BTC@coinbase=0.75",
    "--json",
    ...common,
  ];
  const report = JSON.parse(await run(args, fixture));
  assert.deepEqual(
    report.contributions.map((c) => c.weight),
    [0.25, 0.75],
  );
  await assert.rejects(
    run(
      ["risk-budget", "--assets", "BTC", "--exchanges", "kraken,coinbase", "--weights", "BTC=1"],
      fixture,
    ),
    /ambiguous/,
  );
});
test("bare BTC comparisons with Hyperliquid select USD consistently", async () => {
  const r = JSON.parse(
    await run(
      [
        "compare-venue",
        "--symbol",
        "BTC",
        "--exchanges",
        "kraken,hyperliquid",
        "--json",
        ...common,
      ],
      fixture,
    ),
  );
  assert.equal(r.pairs[0].other, "BTC/USD@hyperliquid-perp");
  assert.equal(r.pairs[0].reference, "BTC/USD@kraken");
});
