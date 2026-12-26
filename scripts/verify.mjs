import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cwd = await mkdtemp(join(tmpdir(), "portfolio-consumer-"));
const name = "portfolio-correlation-matrix-cli";
try {
  const packed = execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--json", "--pack-destination", cwd],
    { encoding: "utf8" },
  );
  const archive = join(cwd, JSON.parse(packed)[0].filename);
  const entries = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).trim().split("\n");
  for (const entry of entries) {
    assert.match(
      entry,
      /^package\/(?:package\.json|README\.md|LICENSE|dist\/[\w-]+(?:\.js|\.d\.ts))$/,
    );
    const text = execFileSync("tar", ["-xOzf", archive, entry], { encoding: "utf8" });
    const forbidden =
      /(?:\/(?:workspace|home|Users|tmp)\/|[a-z]:\\Users\\|-----BEGIN [\w ]*PRIVATE KEY|\b(?:gh[pousr]_|github_pat_|npm_|AKIA)[a-zA-Z0-9_]{16,}|(?:api[_-]?(?:secret|key)|password|token|privateKey)["']?\s*[:=]\s*["'][^"']+)/i;
    assert.ok(
      !forbidden.test(text) && !text.includes(process.cwd()),
      `local path or sensitive content in ${entry}`,
    );
  }
  console.log(`Checked ${entries.length} tarball entries`);
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({ name: "consumer", private: true, type: "module" }),
  );
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, encoding: "utf8" });
  run("npm", [
    "install",
    "--prefer-offline",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    archive,
  ]);
  const cli = join(cwd, "node_modules", ".bin", name);
  assert.equal(run(cli, ["--version"]).trim(), "0.1.0");
  assert.match(run(cli, ["--help"]), /compare-venue/);
  const sample = `import { analyze, venues, fetchCandles, compareVenues, riskBudget } from "${name}";
const report = analyze([{id:"BTC", bars:[1, 2, 1].map((close,i)=>({time:i*60000,close}))}], {bars:3,interval:"1m",end:180000});
if(report.observations !== 2 || venues.length !== 10 || ![fetchCandles,compareVenues,riskBudget].every(fn=>typeof fn==="function")) throw Error("invalid ESM exports");`;
  await writeFile(join(cwd, "index.mjs"), sample);
  run(process.execPath, ["index.mjs"]);
  await writeFile(
    join(cwd, "index.mts"),
    `${sample}
import type { Market, Options } from "${name}";
const market: Market = {venue:"kraken",pair:"BTC/USD"};
const opts: Options = {interval:"1h"};
const beta: number|null = report.assets[0].beta;`,
  );
  execFileSync(
    process.execPath,
    [
      resolve("node_modules/typescript/bin/tsc"),
      "--strict",
      "--noEmit",
      "--module",
      "NodeNext",
      "--target",
      "ES2022",
      "index.mts",
    ],
    { cwd, stdio: "inherit" },
  );
  console.log("CLI, ESM, and TypeScript consumer checks passed");
} finally {
  await rm(cwd, { recursive: true, force: true });
}
