import { SPORT_STATS } from './constants';
import type { Dataset, GameLog, Player, StatKey } from './types';

/**
 * Combined markets, summed from their parts in every game log (mirrors PP_COMBOS and
 * pp_add_combo_stats in api/lib/bootstrap.php). A missing part counts as 0 — a receiver with no carries has 0 rushing
 * yards — but a game with none of the parts has no value.
 */
export const COMBOS: Partial<Record<StatKey, StatKey[]>> = {
  pra: ['pts', 'reb', 'ast'],
  pts_reb: ['pts', 'reb'],
  pts_ast: ['pts', 'ast'],
  reb_ast: ['reb', 'ast'],
  stocks: ['stl', 'blk'],
  rush_rec_yds: ['rush_yds', 'rec_yds'],
  pass_rush_yds: ['pass_yds', 'rush_yds'],
};

const SPORT_COMBOS: Partial<Record<Player['sport'], StatKey[]>> = {
  NBA: ['pra', 'pts_reb', 'pts_ast', 'reb_ast', 'stocks'],
  NFL: ['rush_rec_yds', 'pass_rush_yds'],
};

/** Yes/No markets worked out from a box score (no defense rankings). */
export const DERIVED_FLAGS: StatKey[] = ['dbl_dbl', 'trp_dbl'];

const NBA_ALWAYS: StatKey[] = ['pra', 'pts_reb', 'pts_ast', 'reb_ast', 'stl', 'blk', 'stocks', 'tov', 'dbl_dbl', 'trp_dbl'];

/** Markets a player gets in the Lab even before a book prices them (mirrors pp_add_combo_markets). */
export const comboMarkets = (p: Player): StatKey[] => {
  const out = [...p.markets];
  const add = (k: StatKey) => !out.includes(k) && out.push(k);
  // Every NBA box score carries these, so every NBA player gets them.
  if (p.sport === 'NBA') NBA_ALWAYS.forEach(add);
  if (p.sport !== 'NFL') return out;
  if (p.position !== 'QB' && (out.includes('rush_yds') || out.includes('rec_yds'))) add('rush_rec_yds');
  if (out.includes('pass_yds')) add('pass_rush_yds');
  return out;
};

const comboStats = (sport: Player['sport'] | undefined, log: GameLog): GameLog => {
  const combos = sport ? SPORT_COMBOS[sport] : undefined;
  if (!combos) return log;
  let stats = log.stats;
  // Double-double / triple-double: 10+ in two / three of points, rebounds, assists, steals, blocks.
  if (sport === 'NBA' && [stats.pts, stats.reb, stats.ast].every((v) => typeof v === 'number') && typeof stats.dbl_dbl !== 'number') {
    const tens = (['pts', 'reb', 'ast', 'stl', 'blk'] as StatKey[]).filter((k) => (stats[k] ?? 0) >= 10).length;
    stats = { ...stats, dbl_dbl: tens >= 2 ? 1 : 0, trp_dbl: tens >= 3 ? 1 : 0 };
  }
  for (const c of combos) {
    if (typeof stats[c] === 'number') continue;
    const parts = COMBOS[c]!;
    if (!parts.some((k) => typeof stats[k] === 'number')) continue;
    if (stats === log.stats) stats = { ...stats };
    stats[c] = parts.reduce((sum, k) => sum + (stats[k] ?? 0), 0);
  }
  return stats === log.stats ? log : { ...log, stats };
};

/**
 * Every market a player has data for: the listed ones, every stat he recorded in his game logs (combined and
 * Yes/No ones are added by the rules above, not from the logs) and every market with a current
 * price. In league order, so the tabs don't reshuffle from one sync to the next.
 */
const allMarkets = (p: Player, logged: Set<StatKey> | undefined, priced: Set<StatKey> | undefined): StatKey[] => {
  const order = SPORT_STATS[p.sport];
  const have = new Set<StatKey>(p.markets);
  logged?.forEach((k) => !COMBOS[k] && !DERIVED_FLAGS.includes(k) && have.add(k));
  priced?.forEach((k) => have.add(k));
  const out = comboMarkets({ ...p, markets: [...have] });
  return out.filter((k) => order.includes(k)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
};

/** Adds combined markets to players and their values to game logs. Safe to run twice. */
export const withCombos = (d: Dataset): Dataset => {
  const sportOf = new Map(d.players.map((p) => [p.id, p.sport]));
  const logged = new Map<string, Set<StatKey>>();
  d.logs.forEach((l) => {
    const s = logged.get(l.playerId) ?? new Set<StatKey>();
    // A stat counts once he actually recorded some (a QB's logs carry receiving yards as 0).
    (Object.keys(l.stats) as StatKey[]).forEach((k) => (l.stats[k] ?? 0) > 0 && s.add(k));
    logged.set(l.playerId, s);
  });
  const priced = new Map<string, Set<StatKey>>();
  d.props.forEach((x) => priced.set(x.playerId, (priced.get(x.playerId) ?? new Set<StatKey>()).add(x.market)));
  return {
    ...d,
    players: d.players.map((p) => {
      const markets = allMarkets(p, logged.get(p.id), priced.get(p.id));
      return markets.join() === p.markets.join() ? p : { ...p, markets };
    }),
    logs: d.logs.map((l) => comboStats(sportOf.get(l.playerId), l)),
  };
};
