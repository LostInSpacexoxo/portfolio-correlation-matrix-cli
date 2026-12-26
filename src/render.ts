import type { analyze, compareVenues, riskBudget } from "./analysis.js";

type Risk = ReturnType<typeof riskBudget>;
type Report =
  (ReturnType<typeof analyze> & { risk?: Risk }) | Risk | ReturnType<typeof compareVenues>;
type Value = number | string | null;
interface Table {
  title: string;
  columns: string[];
  rows: Value[][];
}

function tables(report: Report) {
  const output: Table[] = [];
  function records(title: string, values: Record<string, Value>[]) {
    output.push({
      title,
      columns: Object.keys(values[0]),
      rows: values.map((row) => Object.values(row)),
    });
  }
  const { grid, observations } = report;
  const summary = {
    ...grid,
    observations,
    ...("benchmark" in report ? { benchmark: report.benchmark } : {}),
  };
  records("Sample", [summary]);
  if ("assets" in report) {
    const ids = report.assets.map((a) => a.id);
    const matrix = (title: string, values: (number | null)[][]) =>
      output.push({
        title,
        columns: ["asset", ...ids],
        rows: values.map((row, i) => [ids[i], ...row]),
      });
    matrix("Pearson", report.pearson);
    matrix("Spearman", report.spearman);
    matrix("Covariance", report.covariance);
    records("Assets", report.assets);
  }
  if ("pairs" in report) records("Venue comparison", report.pairs);
  const risk = "contributions" in report ? report : "risk" in report ? report.risk : undefined;
  if (risk) {
    const { variance, volatility, diversificationRatio } = risk;
    records("Portfolio", [{ variance, volatility, diversificationRatio }]);
    records("Risk contributions", risk.contributions);
  }
  return output;
}
function cell(v: Value) {
  if (v === null) return "n/a";
  if (typeof v !== "number" || Number.isInteger(v)) return String(v);
  return String(Number(v.toPrecision(6)));
}
export function ascii(report: Report) {
  return tables(report)
    .map(({ title, columns, rows }) => {
      const lines = [columns, ...rows.map((row) => row.map(cell))];
      const widths = columns.map((_, i) => Math.max(...lines.map((row) => row[i].length)));
      const divider = widths.map((n) => "-".repeat(n)).join("-+-");
      const formatted = lines.map((row) =>
        row
          .map((v, i) => v.padEnd(widths[i]))
          .join(" | ")
          .trimEnd(),
      );
      formatted.splice(1, 0, divider);
      return [title, ...formatted].join("\n");
    })
    .join("\n\n");
}

function escapeCsv(v: Value) {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
export function csv(report: Report) {
  const lines = ["section,row,column,value"];
  for (const { title, columns, rows } of tables(report)) {
    for (const [index, row] of rows.entries()) {
      for (const [i, value] of row.entries()) {
        lines.push([title, index + 1, columns[i], value].map(escapeCsv).join(","));
      }
    }
  }
  return `${lines.join("\r\n")}\r\n`;
}
