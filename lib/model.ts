// Token Launch Radar — the valuation and farming model (model version "radar-2").
//
// One sealed DefiLlama snapshot in, one ranked board out. Every number on the board is derived
// from the snapshot's own figures; no protocol name is ever special-cased.
//
// THE VALUE MODEL. A pre-token protocol's implied value answers: "if this protocol issued a token
// today and the market priced it the way it prices comparable protocols whose tokens already
// trade, what would that token be worth?" The snapshot itself carries the comparables: every
// protocol whose token already trades, with a market cap and a TVL. So:
//
//   peer multiple (category)  = median(market cap / TVL) of the category's live-token protocols
//   blended multiple          = the category median shrunk toward the all-market median,
//                               (n x category + K x global) / (n + K), clamped to [0.04, 2.5],
//                               so a category with one wild peer cannot dominate a ranking
//   growth factor             = 1 + clamp(change_7d, -50, +100) / 100 x 0.6
//   maturity factor           = 0.75 + 0.25 x min(age_days, 1095) / 1095
//                               (a protocol that has run for years with no token has proved it
//                               can hold value; a three-week-old one has not — yet)
//   implied value             = TVL x blended multiple x growth factor x maturity factor
//
// THE BOARD. Every protocol on the snapshot's watchlist is ranked, without exception. Below the
// watchlist's $50M floor the radar keeps scanning: every other protocol that records no token and
// is not a wrapped, staked, bridged or exchange product of a token that already trades (the same
// exclusions the watchlist itself states) joins the board as an early row. Protocols whose token
// already trades are never ranked; the dashboard shows them apart, at the market's own prices,
// and they serve the model as its peer set.
//
// THE FARM SCORE (0-100) is a separate, farming-first judgement shown next to the value rank:
// it rewards a high implied value, positive 7-day momentum, a long pre-token track record, real
// size, and presence on more than one chain. The board's rank is always the implied value's.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, stated on the dashboard's Model view so a reader can audit them. */
export interface ModelConstants {
  shrink_k: number;
  multiple_min: number;
  multiple_max: number;
  peer_min_tvl_usd: number;
  growth_floor_pct: number;
  growth_cap_pct: number;
  growth_weight: number;
  maturity_base: number;
  maturity_span: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  shrink_k: 4,
  multiple_min: 0.04,
  multiple_max: 2.5,
  peer_min_tvl_usd: 1_000_000,
  growth_floor_pct: -50,
  growth_cap_pct: 100,
  growth_weight: 0.6,
  maturity_base: 0.75,
  maturity_span: 0.25,
  maturity_days: 1095,
  unknown_age_days: 270,
};

export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the dashboard's Live view carries, by market cap. */
export const LIVE_ROWS = 36;

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const bySlugAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all in the snapshot. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories that are products of a token that already trades, or an exchange itself. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/**
 * Whether a pre-token protocol is a launch candidate of its own — the watchlist's own exclusions,
 * applied at every size: not a wrapped, staked, bridged or exchange product, not a versioned pool.
 */
export function isLaunchCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

// ---------------------------------------------------------------- the peer multiples

/** One category's peer evidence: how many live-token protocols priced it, and the multiple used. */
export interface CategoryMultiple {
  category: string;
  peers: number;
  raw_median: number;
  multiple: number;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The peer multiples, computed from the snapshot alone: for every category, the median
 * market-cap/TVL of its live-token protocols (TVL at least the peer floor, CEX excluded — an
 * exchange token prices an exchange, not a protocol), shrunk toward the all-market median by the
 * category's peer count and clamped to the model's band.
 */
export function peerMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): { global: number; byCategory: Map<string, CategoryMultiple> } {
  const eligible = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.tvl_usd >= model.peer_min_tvl_usd && p.category !== 'CEX',
  );
  const global = eligible.length > 0 ? median(eligible.map((p) => p.mcap_usd! / p.tvl_usd)) : 0.2;
  const groups = new Map<string, number[]>();
  for (const p of eligible) {
    const key = p.category ?? 'Uncategorised';
    const list = groups.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    groups.set(key, list);
  }
  const byCategory = new Map<string, CategoryMultiple>();
  for (const [category, ratios] of groups) {
    const raw = median(ratios);
    const blended = (ratios.length * raw + model.shrink_k * global) / (ratios.length + model.shrink_k);
    byCategory.set(category, {
      category,
      peers: ratios.length,
      raw_median: round4(raw),
      multiple: round4(clamp(blended, model.multiple_min, model.multiple_max)),
    });
  }
  return { global: round4(global), byCategory };
}

/** The multiple one protocol is priced with: its category's, or the global median when it has no peer set. */
function multipleFor(p: SnapshotProtocol, peers: { global: number; byCategory: Map<string, CategoryMultiple> }): CategoryMultiple {
  const found = p.category !== null ? peers.byCategory.get(p.category) : undefined;
  if (found !== undefined) return found;
  return { category: p.category ?? 'Uncategorised', peers: 0, raw_median: peers.global, multiple: peers.global };
}

// ---------------------------------------------------------------- valuation and score

/** The full valuation of one protocol: the implied value and every factor that produced it. */
export interface Valuation {
  age_days: number | null;
  peer_multiple: number;
  peer_count: number;
  growth_pct: number;
  growth_factor: number;
  maturity_factor: number;
  implied_value_usd: number;
}

/** Price one pre-token protocol under the model. The same function scores every row. */
export function valueProtocol(p: SnapshotProtocol, asOf: string, peers: { global: number; byCategory: Map<string, CategoryMultiple> }, model: ModelConstants = MODEL): Valuation {
  const age = ageDays(asOf, p.listed_at);
  const mult = multipleFor(p, peers);
  const growthPct = clamp(p.change_7d ?? 0, model.growth_floor_pct, model.growth_cap_pct);
  const growthFactor = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityFactor = model.maturity_base + (clamp(ageForModel, 0, model.maturity_days) / model.maturity_days) * model.maturity_span;
  const implied = Math.max(1, Math.round(p.tvl_usd * mult.multiple * growthFactor * maturityFactor));
  return {
    age_days: age,
    peer_multiple: mult.multiple,
    peer_count: mult.peers,
    growth_pct: round4(growthPct),
    growth_factor: round4(growthFactor),
    maturity_factor: round4(maturityFactor),
    implied_value_usd: implied,
  };
}

/** The farm score's five parts, so the dashboard can show why a grade was given. */
export interface FarmScore {
  score: number;
  grade: string;
}

/** Grade bands for the farm score. */
export function gradeFor(score: number): string {
  if (score >= 80) return 'A+';
  if (score >= 72) return 'A';
  if (score >= 64) return 'B+';
  if (score >= 56) return 'B';
  if (score >= 48) return 'C+';
  if (score >= 40) return 'C';
  return 'D';
}

/**
 * The farm score (0-100): value 35 (log-scaled across the board), momentum 20, track record 20,
 * size 15, chain reach 10. `logSpan` is the board's own log range of implied values, so the
 * score is relative to this snapshot's board and nothing outside it.
 */
export function farmScore(p: SnapshotProtocol, v: Valuation, logMin: number, logSpan: number): FarmScore {
  const valuePart = logSpan > 0 ? (35 * (Math.log(v.implied_value_usd) - logMin)) / logSpan : 17;
  const momentumPart = p.change_7d === null ? 8 : 20 * clamp((p.change_7d + 10) / 60, 0, 1);
  const trackPart = v.age_days === null ? 8 : 20 * clamp(v.age_days / MODEL.maturity_days, 0, 1);
  const sizePart = 15 * clamp(Math.log10(Math.max(p.tvl_usd, 1) / 5_000_000) / Math.log10(200), 0, 1);
  const chainPart = 10 * clamp(p.chains.length / 4, 0, 1);
  const score = Math.round(clamp(valuePart + momentumPart + trackPart + sizePart + chainPart, 0, 100));
  return { score, grade: gradeFor(score) };
}

// ---------------------------------------------------------------- farm plans

/** Rough per-transaction gas in dollars on a chain, for the plan's cost lines. */
function gasFor(chain: string): number {
  if (chain === 'Ethereum') return 12;
  if (chain === 'Solana') return 1;
  if (chain === 'Bitcoin') return 4;
  return 2;
}

/** The plan's working capital, scaled to the protocol's own size: bigger protocols reward depth. */
function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 500;
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  if (tvl >= 10_000_000) return 75;
  return 50;
}

/** How many weeks a plan runs, from the protocol's age: younger protocols need a longer record. */
function weeksFor(age: number | null): number {
  if (age === null) return 6;
  if (age < 180) return 8;
  if (age < 365) return 6;
  if (age < 730) return 5;
  return 4;
}

interface CoreActions {
  a: (name: string, chain: string, capital: number) => string;
  b: (name: string, chain: string, capital: number) => string;
  risk: string;
}

/** The two core actions and the standing risk, by what the protocol's category does. */
function coreActions(p: SnapshotProtocol): CoreActions {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return {
      a: (n, ch, cap) => `Supply $${cap} of USDC as collateral to ${n} on ${ch} and leave the position open.`,
      b: (n) => `Borrow no more than 40% of the supplied value in a stablecoin on ${n} and re-supply it once, so the account shows both sides of the market.`,
      risk: 'Liquidation risk if the collateral falls: keep the borrow at or under 40% of the supplied value and top up on a sharp move.',
    };
  }
  if (c.includes('dex') || c.includes('liquidity')) {
    return {
      a: (n, ch, cap) => `Add $${cap} of liquidity to ${n}'s main stable pair on ${ch} and keep the LP position open.`,
      b: (n, ch) => `Route your regular swaps on ${ch} through ${n} instead of another venue, a few each week, so the wallet builds real trading history.`,
      risk: 'Impermanent loss if the pair drifts: a stable pair keeps it small, and the position can be withdrawn at any time.',
    };
  }
  if (c.includes('deriv') || c.includes('perpetual') || c.includes('options') || c.includes('basis')) {
    return {
      a: (n, ch, cap) => `Deposit $${cap} of USDC as margin on ${n} on ${ch} and keep the account funded.`,
      b: (n) => `Open one small hedged position a week on ${n} — long and short of similar size — and close it within the day, so the record shows trading, not gambling.`,
      risk: 'Derivatives can liquidate a careless position: hedge both sides, keep size small, and never chase a loss.',
    };
  }
  if (c.includes('bridge')) {
    return {
      a: (n, ch, cap) => `Bridge $${cap} of USDC through ${n} to a second chain and use the funds in the destination chain's apps.`,
      b: (n) => `Bridge a smaller amount back through ${n} a week later, so the wallet shows round trips in both directions.`,
      risk: 'Bridge contracts are a standing target: split the amount across two trips and never bridge more than the plan states.',
    };
  }
  if (c.includes('staking') || c.includes('restak')) {
    return {
      a: (n, ch, cap) => `Stake $${cap} worth of the chain's staking asset through ${n} on ${ch} and keep the receipt token in the wallet.`,
      b: (n) => `Deposit the receipt token into one of ${n}'s own paired vaults or pools, where the app offers one, and keep it there.`,
      risk: 'The receipt token can trade below the underlying asset: hold to the plan’s end rather than selling into a discount.',
    };
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return {
      a: (n, ch, cap) => `Deposit $${cap} of USDC into a curated vault on ${n} on ${ch} and keep the vault shares.`,
      b: (n, cap) => `Split a second, smaller deposit of $${Math.round(cap / 2)} into a different vault on ${n}, so the account is not riding on one strategy.`,
      risk: 'A curator’s strategy can underperform or hold illiquid positions: two vaults, and check the vault’s holdings page monthly.',
    };
  }
  if (c.includes('rwa')) {
    return {
      a: (n, ch, cap) => `Mint $${cap} of ${n}'s yield asset on ${ch} with USDC and hold it in the farming wallet.`,
      b: (n) => `Where ${n}'s app accepts the asset as collateral or in a pool, deposit half of it there and keep the rest liquid.`,
      risk: 'Real-world-asset tokens can be slow to redeem: keep half the position liquid and read the redemption terms before minting.',
    };
  }
  if (c.includes('prediction')) {
    return {
      a: (n, ch, cap) => `Fund the farming wallet with $${cap} of USDC on ${ch} and connect it to ${n}.`,
      b: (n) => `Place two or three small positions a week on ${n}'s most liquid markets and let them settle, rather than trading in and out.`,
      risk: 'A prediction position can settle at zero: keep each one small enough that a total loss is a cost of farming, not a problem.',
    };
  }
  if (c.includes('launchpad')) {
    return {
      a: (n, ch, cap) => `Register the farming wallet on ${n} and complete its onboarding, holding $${cap} of USDC ready on ${ch}.`,
      b: (n) => `Take part in one launch on ${n} with a small ticket and hold the allocation rather than flipping it on day one.`,
      risk: 'Launch allocations can fall after listing: one small ticket per launch, and never borrow to take part.',
    };
  }
  if (c.includes('stable') || c.includes('algo')) {
    return {
      a: (n, ch, cap) => `Mint or deposit $${cap} of the stable asset through ${n} on ${ch} and hold it in the farming wallet.`,
      b: (n) => `Supply half of the stable asset to ${n}'s own pool or market, where the app offers one, and keep the rest in the wallet.`,
      risk: 'A stable asset can depeg: hold no more than the plan states, and set a price alert so a depeg is seen the same day.',
    };
  }
  if (c === 'chain') {
    return {
      a: (n, ch, cap) => `Bridge $${cap} of USDC onto the chain through ${n}'s own route and hold the balance there.`,
      b: (n) => `Use two or three of the chain's native apps each week — a swap, a mint, a vote — so the wallet reads as a resident, not a visitor.`,
      risk: 'A young chain’s apps are lightly audited: small amounts, established apps first, and no leverage.',
    };
  }
  return {
    a: (n, ch, cap) => `Deposit $${cap} of USDC into ${n}'s main product on ${ch} and keep the position open.`,
    b: (n, cap) => `Make a second, smaller deposit of $${Math.round(cap / 2)} two weeks later on ${n}, so the account shows a pattern, not a single visit.`,
    risk: 'Smart-contract risk stands on every position here: one protocol per wallet, and never more than the plan states.',
  };
}

/** A protocol's farm plan: the ordered steps, the out-of-pocket cost, the weeks it runs, its risk line. */
export interface FarmPlan {
  steps: string[];
  cost_usd: number;
  weeks: number;
  risk: string;
}

/**
 * Build the plan from the protocol's own record (category, first chain, TVL, age). Every step
 * names its action, its cost and its time, and no step claims a fact the snapshot does not carry.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null): FarmPlan {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasFor(chain);
  const capital = capitalFor(p.tvl_usd);
  const weeks = weeksFor(age);
  const core = coreActions(p);
  const weeklyGas = Math.max(1, Math.round(gas / 2));
  const cost = gas + gas + gas + weeklyGas * weeks + gas;
  const steps = [
    `Set up a fresh wallet for this farm alone, write its seed phrase on paper and keep it offline, then fund it with the plan's capital plus gas money. Cost: about $${gas} of gas to fund. Time: 10 minutes, once.`,
    `${core.a(p.name, chain, capital)} Cost: $${capital} of capital and about $${gas} of gas. Time: 15 minutes to set up.`,
    `${core.b(p.name, chain, capital)} Cost: about $${gas} of gas${core.b.length > 0 && (p.category ?? '').toLowerCase().includes('curator') ? ' plus the second deposit' : ''}. Time: 15 minutes.`,
    `Make one qualifying action every week — a deposit, a swap, a claim or a vote inside ${p.name}'s own app — so the wallet is active in every weekly snapshot. Cost: about $${weeklyGas} of gas a week. Time: 10 minutes a week, for ${weeks} weeks.`,
    `Hold the position for the full ${weeks} weeks without churning it; a position opened and closed in the same week rarely counts anywhere. Cost: the $${capital} stays in the position. Time: ${weeks} weeks.`,
    `Once a week, open the points or rewards page inside ${p.name}'s own app and follow only the links it publishes there; never pay anyone to "unlock" a claim. Cost: nothing to check. Time: 5 minutes a week.`,
    `Keep a farm log — wallet, dates, amounts, transaction hashes — and unwind within a week of a token announcement, a published snapshot date, or the plan's end, whichever comes first. Cost: about $${gas} of gas to unwind. Time: 15 minutes.`,
  ];
  return { steps, cost_usd: cost, weeks, risk: core.risk };
}

// ---------------------------------------------------------------- the board

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_count: number;
    growth_factor: number;
    maturity_factor: number;
  };
  farm_score: number;
  farm_grade: string;
  farm_cost_usd: number;
  farm_weeks: number;
  risk: string;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so it is shown at the market's own value, never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  ratio: number | null;
  change_7d: number | null;
}

/** The dashboard's compact row: everything the page renders, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  listed_at: string | null;
  on_watchlist: boolean;
  peer_multiple: number;
  peer_count: number;
  growth_factor: number;
  maturity_factor: number;
  implied_value_usd: number;
  farm_score: number;
  farm_grade: string;
  farm_cost_usd: number;
  farm_weeks: number;
  risk: string;
  farm_steps: string[];
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: ModelConstants;
  global_multiple: number;
  categories: CategoryMultiple[];
  counts: { protocols: number; pre_token: number; board: number; watchlist: number; early: number; live: number };
  rows: RadarRow[];
  live: LiveRow[];
}

/** Build the ranked board: every watchlist protocol, plus every other launch candidate. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const peers = peerMultiples(snapshot, model);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => watch.has(p.slug) || isLaunchCandidate(p));
  const valued = chosen.map((p) => ({ p, v: valueProtocol(p, snapshot.as_of, peers, model) }));
  const implieds = valued.map((x) => x.v.implied_value_usd);
  const logMin = Math.log(Math.min(...implieds));
  const logSpan = Math.log(Math.max(...implieds)) - logMin;
  valued.sort(
    (a, b) =>
      b.v.implied_value_usd - a.v.implied_value_usd ||
      b.p.tvl_usd - a.p.tvl_usd ||
      bySlugAsc(a.p.slug, b.p.slug),
  );
  return valued.map(({ p, v }, i) => {
    const plan = farmPlan(p, v.age_days);
    const score = farmScore(p, v, logMin, logSpan);
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token' as const,
      on_watchlist: watch.has(p.slug),
      age_days: v.age_days,
      implied_value_usd: v.implied_value_usd,
      model: {
        peer_multiple: v.peer_multiple,
        peer_count: v.peer_count,
        growth_factor: v.growth_factor,
        maturity_factor: v.maturity_factor,
      },
      farm_score: score.score,
      farm_grade: score.grade,
      farm_cost_usd: plan.cost_usd,
      farm_weeks: plan.weeks,
      risk: plan.risk,
      farm_steps: plan.steps,
    };
  });
}

/** The live-token set, by market cap, for the dashboard's Live view and its peer evidence. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.category !== 'CEX')
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || bySlugAsc(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      ratio: p.tvl_usd > 0 ? round4(p.mcap_usd! / p.tvl_usd) : null,
      change_7d: p.change_7d,
    }));
}

/** Board + dashboard data, in one pass. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const peers = peerMultiples(snapshot, model);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model,
    global_multiple: peers.global,
    categories: [...peers.byCategory.values()].sort((a, b) => b.peers - a.peers || bySlugAsc(a.category, b.category)),
    counts: {
      protocols: snapshot.protocols.length,
      pre_token: snapshot.protocols.filter(isPreToken).length,
      board: board.length,
      watchlist: snapshot.watchlist.length,
      early: board.filter((r) => !r.on_watchlist).length,
      live: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    },
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      listed_at: r.listed_at,
      on_watchlist: r.on_watchlist,
      peer_multiple: r.model.peer_multiple,
      peer_count: r.model.peer_count,
      growth_factor: r.model.growth_factor,
      maturity_factor: r.model.maturity_factor,
      implied_value_usd: r.implied_value_usd,
      farm_score: r.farm_score,
      farm_grade: r.farm_grade,
      farm_cost_usd: r.farm_cost_usd,
      farm_weeks: r.farm_weeks,
      risk: r.risk,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, farm steps, values. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const ordered = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i]!.implied_value_usd > ordered[i - 1]!.implied_value_usd) return `rank ${ordered[i]!.rank} outranks rank ${ordered[i - 1]!.rank} on implied value`;
  }
  if (board.length >= 2 && ordered[0]!.implied_value_usd === ordered[ordered.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
