export const minutes = { "1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240, "1d": 1440 } as const;
export type Interval = keyof typeof minutes;
export interface Series {
  id: string;
  bars: readonly { time: number; close: number }[];
}
export interface Options {
  interval?: Interval;
  bars?: number;
  /** Exclusive UTC boundary in epoch milliseconds. Defaults to the current bar open. */
  end?: number;
  returns?: "simple" | "log";
  missing?: "drop" | "error";
  window?: number;
  benchmark?: string;
}
export function grid(options: Options = {}) {
  const { interval = "1h", bars = 100, window = bars, missing = "drop", returns = "log" } = options;
  if (!Object.hasOwn(minutes, interval)) throw new Error("unsupported interval");
  const step = minutes[interval] * 60000;
  const end = options.end ?? Math.floor(Date.now() / step) * step;
  if (!Number.isSafeInteger(end) || end % step !== 0) throw new Error("end must be a bar boundary");
  if (!Number.isInteger(bars) || bars < 3 || bars > 299) throw new Error("bars must be 3 to 299");
  if (!Number.isInteger(window) || window < 2 || window > bars)
    throw new Error("window must be 2 to bars");
  if (missing !== "drop" && missing !== "error") throw new Error("missing must be drop or error");
  if (returns !== "simple" && returns !== "log") throw new Error("returns must be simple or log");
  return { interval, bars, step, start: end - bars * step, end, returns, missing, window };
}
type Grid = ReturnType<typeof grid>;
type Price = number | null;

function align(series: Series, g: Grid) {
  const prices = Array<Price>(g.bars).fill(null);
  for (const { time, close } of series.bars) {
    if (time < g.start || time >= g.end) continue;
    const i = (time - g.start) / g.step;
    if (!Number.isInteger(i)) throw new Error(`${series.id}: off-grid timestamp`);
    if (!Number.isFinite(close) || close <= 0) throw new Error(`${series.id}: invalid close`);
    if (prices[i] !== null) throw new Error(`${series.id}: duplicate bar`);
    prices[i] = close;
  }
  const missing = prices.filter((p) => p === null).length;
  if (missing && (g.missing === "error" || missing === g.bars))
    throw new Error(`${series.id}: ${missing} missing bars`);
  return { id: series.id, prices, missing };
}

function drawdown(prices: readonly Price[]) {
  let peak = 0,
    peakIndex = 0,
    worst = 0,
    duration = 0;
  let current: Price = null;
  for (const [i, p] of prices.entries()) {
    if (p === null) {
      current = null;
      continue;
    }
    if (!Number.isFinite(p) || p <= 0) throw new Error("invalid close");
    if (p >= peak) {
      peak = p;
      peakIndex = i;
    }
    current = p / peak - 1;
    if (current < worst) {
      worst = current;
      duration = i - peakIndex;
    }
  }
  return {
    maxDrawdown: peak ? worst : null,
    currentDrawdown: current,
    durationBars: peak ? duration : null,
  };
}
export function rollingDrawdowns(prices: readonly Price[], window: number) {
  if (!Number.isInteger(window) || window < 2 || window > prices.length)
    throw new Error("invalid window");
  return Array.from({ length: prices.length - window + 1 }, (_, i) =>
    drawdown(prices.slice(i, i + window)),
  );
}

function ranks(values: number[]) {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const result: number[] = [];
  for (let i = 0; i < order.length; ) {
    let j = i + 1;
    while (j < order.length && values[order[j]] === values[order[i]]) j++;
    const rank = (i + 1 + j) / 2;
    while (i < j) result[order[i++]] = rank;
  }
  return result;
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
function covariances(columns: number[][]) {
  const centered = columns.map((values) => {
    const mean = values[0] + sum(values.map((v) => v - values[0])) / values.length;
    return values.map((v) => v - mean);
  });
  return centered.map((a) => centered.map((b) => sum(a.map((x, i) => x * b[i])) / (a.length - 1)));
}
function correlations(cov: number[][]) {
  return cov.map((row, i) =>
    row.map((v, j) => {
      const scale = Math.sqrt(cov[i][i] * cov[j][j]);
      return scale ? Math.max(-1, Math.min(1, v / scale)) : null;
    }),
  );
}

function sample(data: readonly Series[], options: Options) {
  const g = grid(options);
  if (!data.length || new Set(data.map((s) => s.id)).size !== data.length)
    throw new Error("expected distinct series");
  const aligned = data.map((s) => align(s, g));
  const complete = Array.from({ length: g.bars }, (_, i) =>
    aligned.every((s) => s.prices[i] !== null),
  );
  // Require both endpoints on the full grid before removing incomplete rows.
  const indices = complete.flatMap((ok, i) => (ok && complete[i - 1] ? [i] : []));
  if (indices.length < 2) throw new Error("need at least two common adjacent return observations");
  const columns = aligned.map(({ prices }) =>
    indices.map((i) => {
      const ratio = Number(prices[i]) / Number(prices[i - 1]);
      return g.returns === "log" ? Math.log(ratio) : ratio - 1;
    }),
  );
  const covariance = covariances(columns);
  const periods = (365 * 86400000) / g.step;
  const vols = covariance.map((row, i) => Math.sqrt(row[i] * periods));
  return { grid: g, observations: indices.length, aligned, columns, covariance, periods, vols };
}

export function analyze(data: readonly Series[], options: Options = {}) {
  const { grid, observations, aligned, columns, covariance, vols } = sample(data, options);
  const benchmark = options.benchmark ?? "BTC";
  const exact = data.findIndex((s) => s.id === benchmark);
  const b =
    exact >= 0
      ? exact
      : data.findIndex(
          ({ id }) => id.startsWith(`${benchmark}/`) || id.startsWith(`${benchmark}@`),
        );
  if (b < 0) throw new Error(`benchmark ${benchmark} missing from series`);
  const assets = aligned.map(({ id, missing, prices }, i) => ({
    id,
    missing,
    volatility: vols[i],
    beta: covariance[b][b] ? covariance[i][b] / covariance[b][b] : null,
    ...drawdown(prices.slice(-grid.window)),
  }));
  return {
    grid,
    observations,
    benchmark: data[b].id,
    assets,
    covariance,
    pearson: correlations(covariance),
    spearman: correlations(covariances(columns.map(ranks))),
  };
}

export function validateWeights(weights: readonly number[], size: number) {
  if (
    weights.length !== size ||
    weights.some((w) => !Number.isFinite(w) || w < 0) ||
    Math.abs(sum([...weights]) - 1) > 1e-9
  )
    throw new Error("expected one nonnegative weight per series summing to one");
}
export function riskBudget(
  data: readonly Series[],
  weights: readonly number[],
  options: Options = {},
) {
  validateWeights(weights, data.length);
  const { grid, observations, aligned, covariance, periods, vols } = sample(data, options);
  const weighted = covariance.map((row) => sum(row.map((v, j) => v * weights[j])) * periods);
  const variance = Math.max(0, sum(weighted.map((v, i) => v * weights[i])));
  const volatility = Math.sqrt(variance);
  const contributions = aligned.map(({ id, missing }, i) => {
    const weight = weights[i];
    const marginal = volatility ? weighted[i] / volatility : null;
    return {
      id,
      missing,
      weight,
      volatility: vols[i],
      marginal,
      component: marginal === null ? null : weight * marginal,
      varianceShare: variance ? (weight * weighted[i]) / variance : null,
    };
  });
  const diversificationRatio = volatility
    ? sum(vols.map((v, i) => v * weights[i])) / volatility
    : null;
  return { grid, observations, variance, volatility, diversificationRatio, contributions };
}

export function compareVenues(data: readonly Series[], options: Options = {}) {
  if (data.length < 2) throw new Error("comparison requires at least two venues");
  const { grid, observations, aligned, columns, covariance } = sample(data, options);
  const pearson = correlations(covariance),
    spearman = correlations(covariances(columns.map(ranks)));
  const pairs = aligned.flatMap((a, i) =>
    aligned.slice(i + 1).map((b, k) => {
      const j = i + k + 1;
      const errors = a.prices.flatMap((x, t) => {
        const y = b.prices[t];
        return x === null || y === null ? [] : [(y / x - 1) ** 2];
      });
      return {
        reference: a.id,
        other: b.id,
        referenceMissing: a.missing,
        otherMissing: b.missing,
        pearson: pearson[i][j],
        spearman: spearman[i][j],
        closes: errors.length,
        trackingError: Math.sqrt(sum(errors) / errors.length),
      };
    }),
  );
  return { grid, observations, pairs };
}
