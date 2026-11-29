// SONAR-4 — validation evidence and protocol accounting, computed from the
// sealed snapshot on every run and published in the board metadata so the
// dashboard can show the model's report card next to its prices.
//
// Two blocks:
//
//   validation — the pricing waterfall taken apart on the tokenised peers,
//   whose true market caps are known. Four stages are tested leave-one-out:
//   a flat global multiple, then the category multiple, then the 7-day
//   growth factor, then the maturity factor (the full waterfall the board
//   itself uses). Each stage reports its median and mean absolute error and
//   whether it lowered the median miss versus the stage before it. The same
//   held-out runs price a range (the category's p25–p75 multiples through
//   the same waterfall) and record how often the true cap landed inside it,
//   and a walk-forward split refits the multiples on the earlier-listed
//   half of the dated peers and tests them on the later-listed half.
//
//   accounting — every protocol in the snapshot placed in exactly one
//   group: ranked (split by watchlist and by the snapshot's TVL floor),
//   tokenless but removed by the launch-eligibility rule (split by which
//   clause of the rule removed it), or already carrying a token record
//   (split by whether its market cap is usable as a model peer).
//
// What is deliberately absent: token odds. The snapshot records which
// protocols have a token on one date; it contains no launch outcomes to fit
// a probability against, so this entry publishes none.
//
// Deterministic: every list is sorted before use, no clock, no randomness.

import {
  growthFactor, maturityFactor, launchEligible,
  type Snapshot, type Protocol,
} from './model.ts';

const SHRINK_K = 5; // same pseudo-peer weight as the pricing model
const LAUNCH_DISCOUNT = 0.85; // same flat haircut as the pricing model

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function median(sorted: number[]): number {
  return quantile(sorted, 0.5);
}

function shrinkTo(value: number, globalValue: number, n: number): number {
  const w = n / (n + SHRINK_K);
  return Math.exp(w * Math.log(value) + (1 - w) * Math.log(globalValue));
}

function catKey(p: Protocol): string {
  return p.category === null || p.category === '' ? '(uncategorised)' : p.category;
}

function pct(x: number): number {
  return Math.round(x * 1000) / 10;
}

// ---------------------------------------------------------------- validation

export interface ValidationStage {
  id: string;
  label: string;
  median_pct: number;
  mean_pct: number;
  kept: boolean | null; // null for the baseline stage
}

export interface Validation {
  peers: number;
  stages: ValidationStage[];
  range: { cases: number; inside_pct: number; within_3x_pct: number };
  walk_forward: {
    train: number; test: number; split_date: string;
    median_pct: number; mean_pct: number; global_fallback: number;
  } | null;
}

interface PeerFit {
  globalMedian: number;
  globalP25: number;
  globalP75: number;
  cap: number;
}

// Winsor cap and global statistics for a peer set, fitted exactly the way
// the pricing model fits them (ratios capped at the set's own 90th
// percentile before any median is taken).
function fitGlobals(peers: Protocol[]): PeerFit {
  const ratios = peers.map((p) => (p.mcap_usd as number) / p.tvl_usd).sort((a, b) => a - b);
  const cap = quantile(ratios, 0.9);
  const capped = ratios.map((r) => Math.min(r, cap)).sort((a, b) => a - b);
  return {
    globalMedian: median(capped),
    globalP25: quantile(capped, 0.25),
    globalP75: quantile(capped, 0.75),
    cap,
  };
}

// Category statistics from a peer subset, shrunk toward the fit's globals.
// A category absent from the subset falls back to the globals themselves,
// which is what shrinkage with zero peers would give anyway.
function catStats(fit: PeerFit, subset: Protocol[], key: string):
  { median: number; p25: number; p75: number } {
  const ratios = subset
    .filter((p) => catKey(p) === key)
    .map((p) => Math.min((p.mcap_usd as number) / p.tvl_usd, fit.cap))
    .sort((a, b) => a - b);
  if (ratios.length === 0) {
    return { median: fit.globalMedian, p25: fit.globalP25, p75: fit.globalP75 };
  }
  const n = ratios.length;
  return {
    median: shrinkTo(median(ratios), fit.globalMedian, n),
    p25: shrinkTo(quantile(ratios, 0.25), fit.globalP25, n),
    p75: shrinkTo(quantile(ratios, 0.75), fit.globalP75, n),
  };
}

export function computeValidation(snap: Snapshot, asOfMs: number): Validation {
  const peers = snap.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  );
  const fit = fitGlobals(peers);

  // Leave-one-out over the peers, one waterfall stage at a time. The global
  // statistics stay fitted on all peers (the convention the published
  // LOOCV already uses); the held peer's own category statistics are
  // refitted without it, so its price never sees its own ratio.
  const stageErrors: number[][] = [[], [], [], []];
  let inside = 0;
  let within3 = 0;
  for (const held of peers) {
    const rest = peers.filter((p) => p !== held);
    const stats = catStats(fit, rest, catKey(held));
    const growth = growthFactor(held.change_7d);
    const maturity = maturityFactor(held.listed_at, asOfMs).factor;
    const actual = held.mcap_usd as number;
    const preds = [
      held.tvl_usd * fit.globalMedian * LAUNCH_DISCOUNT,
      held.tvl_usd * stats.median * LAUNCH_DISCOUNT,
      held.tvl_usd * stats.median * growth * LAUNCH_DISCOUNT,
      held.tvl_usd * stats.median * growth * maturity * LAUNCH_DISCOUNT,
    ];
    preds.forEach((pred, i) => {
      stageErrors[i].push(Math.abs(pred - actual) / actual);
    });
    const lo = held.tvl_usd * stats.p25 * growth * maturity * LAUNCH_DISCOUNT;
    const hi = held.tvl_usd * stats.p75 * growth * maturity * LAUNCH_DISCOUNT;
    if (actual >= lo && actual <= hi) inside++;
    const point = preds[3];
    if (Math.max(point, actual) / Math.min(point, actual) <= 3) within3++;
  }

  const stageMeta: Array<[string, string]> = [
    ['flat', 'flat global multiple'],
    ['category', '+ category multiple, shrunk'],
    ['growth', '+ 7-day growth factor'],
    ['maturity', '+ maturity factor — the full board waterfall'],
  ];
  const stages: ValidationStage[] = stageMeta.map(([id, label], i) => {
    const errs = [...stageErrors[i]].sort((a, b) => a - b);
    const med = pct(median(errs));
    const mean = pct(errs.reduce((s, e) => s + e, 0) / Math.max(1, errs.length));
    let kept: boolean | null = null;
    if (i > 0) {
      const prev = [...stageErrors[i - 1]].sort((a, b) => a - b);
      kept = med < pct(median(prev));
    }
    return { id, label, median_pct: med, mean_pct: mean, kept };
  });

  // Walk-forward by listing date: multiples fitted on the earlier-listed
  // half of the dated peers, tested on the later-listed half. Growth and
  // maturity are snapshot-date features, so this tests whether the fitted
  // multiples travel across listing eras — it is not a point-in-time
  // backtest, and the dashboard says so beside the numbers.
  let walkForward: Validation['walk_forward'] = null;
  const dated = peers
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => {
      const d = (a.listed_at as string) < (b.listed_at as string) ? -1
        : (a.listed_at as string) > (b.listed_at as string) ? 1 : 0;
      return d !== 0 ? d : (a.slug < b.slug ? -1 : 1);
    });
  if (dated.length >= 20) {
    const cut = Math.floor(dated.length / 2);
    const train = dated.slice(0, cut);
    const test = dated.slice(cut);
    const trainFit = fitGlobals(train);
    const trainCats = new Set(train.map(catKey));
    let fallback = 0;
    const errs: number[] = [];
    for (const held of test) {
      if (!trainCats.has(catKey(held))) fallback++;
      const stats = catStats(trainFit, train, catKey(held));
      const pred = held.tvl_usd * stats.median
        * growthFactor(held.change_7d)
        * maturityFactor(held.listed_at, asOfMs).factor
        * LAUNCH_DISCOUNT;
      errs.push(Math.abs(pred - (held.mcap_usd as number)) / (held.mcap_usd as number));
    }
    errs.sort((a, b) => a - b);
    walkForward = {
      train: train.length,
      test: test.length,
      split_date: test[0].listed_at as string,
      median_pct: pct(median(errs)),
      mean_pct: pct(errs.reduce((s, e) => s + e, 0) / Math.max(1, errs.length)),
      global_fallback: fallback,
    };
  }

  return {
    peers: peers.length,
    stages,
    range: {
      cases: peers.length,
      inside_pct: pct(inside / Math.max(1, peers.length)),
      within_3x_pct: pct(within3 / Math.max(1, peers.length)),
    },
    walk_forward: walkForward,
  };
}

// ---------------------------------------------------------------- accounting

export interface AccountingGroup {
  id: string;
  label: string;
  n: number;
}

// The eligibility rule's clauses, in the order lib/model.ts applies them.
// A tokenless protocol that fails several clauses is charged to the first
// one, so the groups partition the snapshot exactly; main.ts asserts the
// excluded total against launchEligible itself.
const INELIGIBLE_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

function exclusionReason(p: Protocol): string {
  if (p.category !== null && INELIGIBLE_CATEGORIES.has(p.category)) return 'out-category';
  if (/\s(?:[Vv]\d+(?:\.\d+)?|\d+\.\d+)$/.test(p.name)) return 'out-version';
  if (/\b(?:wrapped|staked|staking)\b/i.test(p.name)) return 'out-name';
  const lower = p.name.toLowerCase();
  for (const ex of EXCHANGE_PREFIXES) {
    if (lower.startsWith(ex.toLowerCase())) return 'out-exchange';
  }
  return 'eligible';
}

export function computeAccounting(
  snap: Snapshot,
  rows: Array<{ watchlist: boolean; tvl_usd: number }>,
): AccountingGroup[] {
  const tokenless = snap.protocols.filter((p) => p.gecko_id === null && p.symbol === null);
  const reasons = new Map<string, number>();
  let eligible = 0;
  for (const p of tokenless) {
    if (launchEligible(p)) { eligible++; continue; }
    const r = exclusionReason(p);
    reasons.set(r, (reasons.get(r) ?? 0) + 1);
  }
  if (eligible !== rows.length) {
    throw new Error(`accounting mismatch: ${eligible} eligible vs ${rows.length} rows`);
  }
  const tokenRecorded = snap.protocols.length - tokenless.length;
  const peerCount = snap.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0,
  ).length;
  const floor = snap.floor_usd;
  const rankedWatch = rows.filter((r) => r.watchlist).length;
  const rankedFloor = rows.filter((r) => !r.watchlist && r.tvl_usd >= floor).length;
  const rankedBelow = rows.length - rankedWatch - rankedFloor;
  return [
    { id: 'ranked-watchlist', label: 'Ranked · on the house watchlist', n: rankedWatch },
    { id: 'ranked-floor', label: 'Ranked · at or above the snapshot TVL floor', n: rankedFloor },
    { id: 'ranked-below', label: 'Ranked · early, below the floor', n: rankedBelow },
    { id: 'out-category', label: 'Out · category is a bridge / staking / CEX class', n: reasons.get('out-category') ?? 0 },
    { id: 'out-version', label: 'Out · name ends in a version marker', n: reasons.get('out-version') ?? 0 },
    { id: 'out-name', label: 'Out · name says wrapped, staked or staking', n: reasons.get('out-name') ?? 0 },
    { id: 'out-exchange', label: 'Out · name begins with an exchange name', n: reasons.get('out-exchange') ?? 0 },
    { id: 'token-peer', label: 'Token recorded · cap usable — a model peer', n: peerCount },
    { id: 'token-nocap', label: 'Token recorded · no usable cap', n: tokenRecorded - peerCount },
  ];
}
