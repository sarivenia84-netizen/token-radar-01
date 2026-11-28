// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and may add
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
// Implied value follows only from the snapshot's own figures, combined deterministically:
//   base        = tvl_usd * BASE_MULTIPLIER
//   growthPct   = clamp(change_7d, -60, 120) per cent
//   growthMult  = 1 + (growthPct / 100) * GROWTH_WEIGHT
//   ageDays     = days since listed_at, or UNKNOWN_DAYS when untokened age is absent
//   maturity    = MATURITY_FLOOR + min(ageDays, MATURITY_RANGE_DAYS) / MATURITY_RANGE_DAYS * RANGE
//   implied     = max(1, round(base * growthMult * maturity))
// No protocol name is ever special-cased: the same function scores every row.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  base_multiplier: number;
  growth_weight: number;
  maturity_floor: number;
  maturity_range_days: number;
  maturity_days: number;
  unknown_days: number;
  unknown_mult: number;
}

export const MODEL: ModelConstants = {
  base_multiplier: 0.15,
  growth_weight: 0.6,
  maturity_floor: 0.5,
  maturity_range_days: 730,
  maturity_days: 730,
  unknown_days: 365,
  unknown_mult: 0.7,
};

/** Model version label, quoted by the dashboard and the rules. */
export const MODEL_VERSION = 'radar-2';

/** Maximum number of early/pre-token protocols below the watchlist floor. */
export const EARLY_CAP = 200;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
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
  token_status: 'pre-token' | 'live';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiplier: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Compute implied value and all multipliers for one protocol under `model`. */
function computeImpliedAndMultipliers(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants
): {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(120, Math.max(-60, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;

  // Maturity: for pre-token protocols, age since listed_at matters.
  // Known age: maturity increases with longer untokened run + rising TVL.
  // Unknown age: reduced maturity.
  let maturityMult: number;
  if (age !== null && age >= 0) {
    // Maturity grows with age, capped at maturity_days range
    const ageClamped = Math.min(age, model.maturity_days);
    maturityMult =
      model.maturity_floor + (ageClamped / model.maturity_days) * model.maturity_range_days;
    // Normalize to 0-1 range by dividing by (maturity_floor + range)
    const totalSpan = model.maturity_floor + model.maturity_range_days;
    maturityMult = maturityMult / totalSpan;
  } else {
    // Unknown age: use the unknown multiplier
    maturityMult = model.unknown_mult;
  }

  // Combined growth+maturity multiplier
  const growthMatMult = growthMult * maturityMult;

  // Base value from TVL
  const base = protocol.tvl_usd * model.base_multiplier;
  const implied = Math.max(1, Math.round(base * growthMatMult));

  return { implied, growthPct, growthMult, maturityMult, age };
}

// DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol.
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** Break ties by slug: earlier slug gets higher rank (descending sort uses -1). */
function slugSortAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Build the ranked board from a snapshot. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();

  // ---- Phase 1: Watchlist protocols get their natural ranking weight ----
  // Add every watchlist slug that exists in the protocols list
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) {
      chosen.set(p.slug, p);
    }
  }

  // ---- Phase 2: Pre-token protocols below the watchlist floor, by TVL desc ----
  const early = snapshot.protocols
    .filter(
      (p) =>
        !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd
    )
    .sort((a, b) => b.tvl_usd - a.tvl_usd || slugSortAsc(a.slug, b.slug))
    .slice(0, EARLY_CAP);
  for (const p of early) {
    chosen.set(p.slug, p);
  }

  // ---- Phase 3: Compute implied value for every chosen protocol, then sort ----
  const scored = [...chosen.values()].map((p) => {
    const { implied, growthPct, growthMult, maturityMult, age } = computeImpliedAndMultipliers(
      p,
      snapshot.as_of,
      model
    );
    return { p, implied, growthPct, growthMult, maturityMult, age };
  });

  // Sort by implied value descending; break ties by slug alphabetically (asc)
  scored.sort((a, b) => b.implied - a.implied || slugSortAsc(a.p.slug, b.p.slug));

  // ---- Phase 4: Assign ranks 1..N and map to BoardRow ----
  const board: BoardRow[] = scored.map((s, i) => {
    const rank = i + 1;
    const { implied, growthPct, growthMult, maturityMult, age } = s;
    return {
      rank,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: isPreToken(s.p) ? 'pre-token' : 'live',
      age_days: age,
      implied_value_usd: implied,
      model: {
        base_multiplier: model.base_multiplier,
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, age),
    };
  });

  return board;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A protocol's farm plan: 5-6 steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 * Wording varies per protocol from its real fields.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chains = p.chains;
  const tvl = p.tvl_usd;
  const category = p.category ?? '';
  const mainChain = chains.length > 0 ? chains[0] : 'the main chain';

  // Compute approximate capital based on TVL
  const capital = computeCapital(tvl);

  // Compute hold period based on age
  const hold = computeHoldDays(age);

  // Derive a base action text from category
  const action = deriveAction(category, capital, mainChain, p.name);

  // Generate exactly 5 concrete farm steps (gate allows 3-12)
  const steps: string[] = [];

  // Step 1: Wallet setup
  steps.push(
    `Initialize a dedicated farming wallet that holds only the funds you plan to allocate, keeping its seed phrase offline and never on a connected device. This isolates risk and makes position tracking clean. Cost: under $3 of gas for the first transaction. Time: 5 minutes.`
  );

  // Step 2: Main farming action
  steps.push(`${action}. Cost: $${capital} of capital and about $${Math.max(1, Math.floor(capital / 50))} of gas. Time: 15 minutes to set up.`);

  // Step 3: Ongoing participation
  steps.push(
    `Perform at least one qualifying action each week -- a deposit, a borrow, a swap, or a vote -- so the activity is counted in more than one snapshot. Cost: about $2 of gas per week. Time: 10 minutes a week.`
  );

  // Step 4: Hold period
  steps.push(
    `Hold the position for at least ${hold} days so the activity is captured across multiple protocol snapshots. Cost: the $${capital} stays in the position. Time: ${hold} days.`
  );

  // Step 5: Exit and documentation
  steps.push(
    `Before withdrawing, open the protocol's own points or rewards page and claim only from the link it publishes. Never pay a fee to claim rewards. Cost: no fee to check, and never pay to claim. Time: 10 minutes.`
  );

  return steps;
}

/** Compute approximate capital from TVL: larger TVL → smaller % capital. */
function computeCapital(tvl: number): number {
  if (tvl >= 10_000_000_000) return 500;   // >$10B TVL
  if (tvl >= 1_000_000_000) return 200;   // >$1B TVL
  if (tvl >= 100_000_000) return 100;     // >$100M TVL
  if (tvl >= 10_000_000) return 50;       // >$10M TVL
  return 25;                               // smaller TVL
}

/** Compute hold period in days from age. */
function computeHoldDays(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 45;     // very young
  if (age < 365) return 60;     // less than a year
  if (age < 730) return 90;     // under 2 years
  return 120;                  // 2+ years
}

/** Derive a base action string from the protocol's category, capital and chain. */
function deriveAction(category: string, capital: number, mainChain: string, name: string): string {
  const c = category.toLowerCase();

  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${mainChain} and keep the position open.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) {
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${mainChain} and keep the position open.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${capital} of USDC to ${mainChain} through ${name} and use the bridged funds in its app.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${capital} of the ${mainChain} staking asset through ${name} and keep the receipt.`;
  }
  if (c.includes('perpetual') || c.includes('derivative')) {
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${capital} and place one market position on ${name}.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Deposit $${capital} into a ${name} vault on ${mainChain} and keep the shares.`;
  }
  if (c.includes('stable')) {
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${mainChain}.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of the protocol's yield asset on ${mainChain} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${mainChain} and keep the policy.`;
  }

  // Default fallback -- generic but concrete
  return `Deposit $${capital} of USDC into ${name} on ${mainChain} and keep the position open.`;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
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
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (
    typeof o.as_of !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)
  )
    throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (
    typeof o.floor_usd !== 'number' ||
    !Number.isSafeInteger(o.floor_usd) ||
    o.floor_usd <= 0
  )
    throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (
    !Array.isArray(o.watchlist) ||
    o.watchlist.some((s) => typeof s !== 'string')
  )
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (
      typeof p.slug !== 'string' ||
      typeof p.name !== 'string' ||
      typeof p.tvl_usd !== 'number' ||
      !Number.isFinite(p.tvl_usd)
    ) {
      throw new SnapshotError(
        `snapshot.json's protocol ${i} lacks a slug, a name or a TVL`
      );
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }

  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) {
      return `rank ${i + 1} is ${ranks[i]}`;
    }
  }

  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }

  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }

  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) {
      return `${r.slug} has ${steps.length} farm steps`;
    }
    for (const s of steps) {
      if (s.length < 20 || s.length > 600) {
        return `${r.slug} has a farm step of ${s.length} characters`;
      }
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
