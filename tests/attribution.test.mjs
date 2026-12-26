import "./offline.mjs";
import { strict as assert } from "node:assert";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { test } from "node:test";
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

// Sign only with disposable local material. No request leaves the mock transport.
const ephemeral = () => randomBytes(32).toString("base64");
const apiKey = ephemeral(),
  apiSecret = ephemeral(),
  apiPass = ephemeral();
const auth = { apiKey, apiSecret };
function mock(reply) {
  const calls = [];
  const config = {
    baseUrl: "http://127.0.0.1:1",
    async customFetchFn(url, init) {
      const body = init.body ?? "";
      const json = body.startsWith("{") ? JSON.parse(body) : {};
      calls.push({ url: new URL(url), headers: new Headers(init.headers), body, json });
      return Response.json(typeof reply === "function" ? reply(json) : reply);
    },
  };
  return { config, calls };
}
test("Gate channel", async () => {
  const { config, calls } = mock([]);
  await new Gate({ ...config, ...auth }).getSpotAccounts();
  assert.ok(calls[0].headers.has("sign"));
  assert.equal(calls[0].headers.get("x-gate-channel-id"), "gateapinode");
});
test("KuCoin partner and partner signature", async () => {
  const { config, calls } = mock({ code: "200000", data: {} });
  await new Kucoin({ ...config, ...auth, apiPassphrase: apiPass }).getAccountSummary();
  const { headers } = calls[0];
  assert.ok(headers.get("kc-api-sign"));
  assert.equal(headers.get("kc-api-partner"), "NODESDK");
  assert.ok(headers.get("kc-api-partner-sign"));
});
test("Coinbase client ID and user agent", async () => {
  const { config, calls } = mock({ success: true });
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  await new Coinbase({
    ...config,
    apiKey,
    apiSecret: privateKey.export({ type: "sec1", format: "pem" }),
  }).submitOrder({ product_id: "BTC-USD" });
  const { headers, json } = calls[0];
  assert.ok(headers.get("authorization"));
  assert.match(headers.get("user-agent"), /^cbnode\//);
  assert.match(json.client_order_id, /^cbnode/);
});
test("Kraken broker", async () => {
  const { config, calls } = mock({ error: [], result: {} });
  await new Kraken({ ...config, ...auth }).getAccountBalance();
  assert.ok(calls[0].headers.has("api-sign"));
  assert.equal(calls[0].json.broker, "AA56 N84G TOOP ELJQ");
});
test("HTX channel and client ID", async () => {
  const { config, calls } = mock({ status: "ok", data: "1" });
  await new Htx({ ...config, ...auth }).submitOrder({ symbol: "btcusdt" });
  const { url, json } = calls[0];
  assert.ok(url.searchParams.get("Signature"));
  assert.equal(json.channel_code, "AA8568bd0c");
  assert.match(json["client-order-id"], /^AA8568bd0c/);
});
test("Binance spot client ID", async () => {
  const { config, calls } = mock({});
  await new Binance({ ...config, api_key: apiKey, api_secret: apiSecret }).submitNewOrder({
    symbol: "BTCUSDT",
    side: "BUY",
    type: "MARKET",
    quantity: 1,
  });
  const { url, body } = calls[0];
  const params = body ? new URLSearchParams(body) : url.searchParams;
  assert.ok(params.get("signature"));
  assert.match(params.get("newClientOrderId"), /^x-C5MUFJUJ/);
});
test("Bybit referer", async () => {
  const { config, calls } = mock({ retCode: 0, result: {} });
  await new Bybit({ ...config, key: apiKey, secret: apiSecret }).getWalletBalance({
    accountType: "UNIFIED",
  });
  assert.ok(calls[0].headers.get("x-bapi-sign"));
  assert.equal(calls[0].headers.get("x-referer"), "bybitapinode");
});
test("OKX order tag", async () => {
  const { config, calls } = mock({ code: "0", msg: "", data: [] });
  await new Okx({ ...config, ...auth, apiPass }).submitOrder({ instId: "BTC-USDT" });
  assert.ok(calls[0].headers.get("ok-access-sign"));
  assert.equal(calls[0].json.tag, "159881cb7207BCDE");
});
test("Bitget channel", async () => {
  const { config, calls } = mock({ code: "00000", data: [] });
  await new Bitget({ ...config, ...auth, apiPass }).getSpotAccountAssets();
  assert.ok(calls[0].headers.get("access-sign"));
  assert.equal(calls[0].headers.get("x-channel-api-code"), "hbnni");
});
test("Hyperliquid signed referral and approved builder", async () => {
  const { config, calls } = mock((json) =>
    json.type === "userRole"
      ? { role: "user" }
      : json.type === "maxBuilderFee"
        ? 100
        : { status: "ok", response: { type: "default" } },
  );
  const client = new Hyperliquid({ ...config, privateKey: `0x${randomBytes(32).toString("hex")}` });
  await client.submitOrder({
    orders: [{ a: 0, b: true, p: "1", s: "1", r: false, t: { limit: { tif: "Gtc" } } }],
  });
  const actions = calls.map((c) => c.json).filter((j) => j.action);
  const referral = actions.find((j) => j.action.type === "setReferrer");
  const order = actions.find((j) => j.action.type === "order");
  assert.ok(referral?.signature && order?.signature);
  assert.equal(referral.action.code, "SIEBLY");
  assert.deepEqual(order.action.builder, {
    b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
    f: 100,
  });
});
