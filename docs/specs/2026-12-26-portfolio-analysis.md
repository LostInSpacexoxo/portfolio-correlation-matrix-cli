# Portfolio analysis v0.1.0

## Goal
Ship a Node 20+ TypeScript ESM library and CLI for keyless analysis of public candles from the ten requested Siebly SDKs. No trading or credentials in the application.

## Decisions
- Use SDK methods exclusively. Keep each pair and venue combination distinct, support explicit venue assignments and label Hyperliquid perpetuals. Compare the same pair across venues.
- Request recent closed bars on one UTC grid. Report gaps, use complete adjacent observations by default, offer strict rejection, and never bridge missing bars for returns.
- Use sample covariance, 365-day annualization, average ranks for ties, BTC by default for beta, and null for undefined ratios. Compute drawdowns on a trailing bar window. Require complete, nonnegative weights summing to one.
- Offer ASCII, JSON and CSV reports. Keep deterministic analytics usable separately from data acquisition.

## Acceptance criteria
- Matrix reports include both correlations, covariance, volatility, beta and drawdowns. Weighted reports reconcile variance shares and component volatility. Venue comparisons report return correlations and relative close tracking error.
- All ten adapters normalize OHLCV and preserve SDK attribution. Errors identify the affected series. Offline tests make no external calls. Live checks require explicit opt-in.
- The npm tarball provides an executable, typed ESM exports, MIT license and usage examples.

## Test plan
Check known numeric results, gaps, boundaries, invalid inputs, CLI formats and failures. Exercise public and signed SDK behavior with local mocks and ephemeral test material. Run typecheck, lint, build, offline tests, the disabled live gate and package verification including clean consumer imports. Do not contact production exchanges during development.
