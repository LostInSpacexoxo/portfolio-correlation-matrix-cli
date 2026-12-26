import "./offline.mjs";
import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { createSource, venues } from "../dist/market.js";

const time = 1704067200000;
const sec = time / 1000;
const normal = [time, "2", "4", "1", "3", "5", "15"];
const fixtures = {
  gateio: [[String(sec), "15", "3", "4", "1", "2", "5", true]],
  kucoin: { code: "200000", data: [[String(sec), "2", "3", "4", "1", "5", "15"]] },
  coinbase: {
    candles: [{ start: String(sec), open: "2", high: "4", low: "1", close: "3", volume: "5" }],
  },
  kraken: {
    error: [],
    result: { last: sec, XXBTZUSD: [[sec, "2", "4", "1", "3", "2.1", "5", 1]] },
  },
  htx: {
    status: "ok",
    data: [{ id: sec, open: 2, close: 3, high: 4, low: 1, amount: 5, vol: 15 }],
  },
  hyperliquid: [{ t: time, o: "2", h: "4", l: "1", c: "3", v: "5" }],
  binance: [normal],
  bybit: { retCode: 0, result: { list: [normal] } },
  okx: { code: "0", msg: "", data: [[...normal, "15", "1"]] },
  bitget: { code: "00000", data: [normal] },
};
const metadata = {
  allPerpMetas: [{ universe: [{ name: "BTC" }] }],
  spotMeta: { tokens: [], universe: [] },
  perpDexs: [],
};
test("real SDK public candle methods over loopback", async (t) => {
  let venue;
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const type = body && JSON.parse(body).type;
    requests.push({ url: req.url, headers: req.headers, body });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(metadata[type] ?? fixtures[venue]));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const source = createSource(`http://127.0.0.1:${server.address().port}`);
  assert.deepEqual([...venues].sort(), Object.keys(fixtures).sort());
  for (venue of venues) {
    await t.test(venue, async () => {
      const result = await source(venue, "BTC/USD", {
        bars: 3,
        interval: "1h",
        end: time + 10800000,
      });
      assert.deepEqual(result.bars, [{ time, open: 2, high: 4, low: 1, close: 3, volume: 5 }]);
      const request = requests.at(-1);
      assert.match(request.url + request.body, /btc|xbt/i);
      assert.doesNotMatch(Object.keys(request.headers).join(), /authorization|api-key|signature/i);
    });
  }

  await t.test("HTX UTC days require six distinct four-hour bars", async () => {
    venue = "htx";
    const g = { interval: "1d", bars: 3, end: time + 3 * 86400000 };
    const row = fixtures.htx.data[0];
    fixtures.htx.data = Array.from({ length: 11 }, (_, i) => ({
      ...row,
      id: sec + 14400 * i,
    })).reverse();
    const r = await source(venue, "BTC/USDT", g);
    assert.deepEqual(r.bars, [{ time, open: 2, close: 3, high: 4, low: 1, volume: 30 }]);
    assert.match(requests.at(-1).url, /period=4hour/);
    fixtures.htx.data.push(row);
    await assert.rejects(source(venue, "BTC/USDT", g), /duplicate/);
  });
  await t.test("skip unclosed bars and identify invalid data by series", async () => {
    venue = "binance";
    const g = { interval: "1h", bars: 3, end: time + 10800000 };
    fixtures.binance = [[g.end, ...normal.slice(1)], normal];
    const r = await source(venue, "BTC/USDT", g);
    assert.equal(r.bars.length, 1);
    fixtures.binance = [[time, 1, 1, 3, 1, 1]];
    await assert.rejects(source(venue, "BTC/USDT", g), /BTC\/USDT@binance: invalid OHLCV/);
  });
});
