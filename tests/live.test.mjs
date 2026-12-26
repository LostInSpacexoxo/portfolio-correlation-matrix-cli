import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("live checks require an explicit opt-in", () => {
  for (const value of ["", "true", "0"]) {
    const result = spawnSync(process.execPath, ["scripts/live.mjs"], {
      env: { ...process.env, PORTFOLIO_CORRELATION_LIVE_DATA: value },
      encoding: "utf8",
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /PORTFOLIO_CORRELATION_LIVE_DATA=1/);
  }
});
