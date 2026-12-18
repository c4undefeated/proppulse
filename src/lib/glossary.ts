/**
 * Plain-language explanations for every metric PropPulse shows. Used by <InfoTip term="…" />.
 * Keep these honest: they describe what a number measures, never what it guarantees.
 */
export const GLOSSARY = {
  edgeScore: {
    title: 'Edge Score (0–100)',
    body:
      'A research ranking, not a prediction. 45 pts × hit rate at the line, + 30 pts × how soft the opponent is vs. this position, + 25 pts × how far the hit rate beats the price’s implied probability. Higher means the history, matchup and price line up — it never guarantees a result.',
  },
  hitRate: {
    title: 'Hit rate',
    body: 'Share of recent decided games in which the player beat the sportsbook line in the chosen direction (above it for overs, below it for unders). A game that lands exactly on a whole-number line is a push, as books settle it: shown separately and left out of the hit rate, but still counted in the average, median and games played. A Player Lab threshold you set yourself (≥ / <) has no pushes. Games where the stat wasn’t recorded are left out, not counted as zero.',
  },
  timeframes: {
    title: 'L5 / L10 / L20 / H2H',
    body: 'Last 5, 10 or 20 games played, or head-to-head games vs. the upcoming opponent. Small samples swing a lot — read L5 alongside L20.',
  },
  average: {
    title: 'Average & median',
    body: 'Mean and middle value of the stat over the selected games. A median well below the average means a few big games are lifting the mean.',
  },
  trend: {
    title: 'Trend',
    body: 'L5 average vs. L20 average. "Up"/"Down" when the gap is more than 5% of the L20 average; needs at least 3 and 8 games.',
  },
  impliedProb: {
    title: 'Implied probability',
    body: 'The win chance a price implies: −120 → 54.5%, +110 → 47.6%. It includes the sportsbook’s margin, so both sides add up to more than 100%.',
  },
  fairOdds: {
    title: 'Fair odds (no-vig)',
    body: 'The sharp book’s (Pinnacle) over and under prices with the margin removed proportionally (multiplicative de-vig). Used as the best estimate of the true probability. Not shown when no sharp book is quoting.',
  },
  ev: {
    title: 'Expected value (EV)',
    body: 'In Best Value mode, EV uses PropPulse’s blended L20 + market-anchor probability against the best available price at the exact same line, with recent push frequency included for whole-number lines. +3% means a projected $3 net per $100 staked over many comparable bets, not a guarantee. High Hit Rate mode retains the market-relative EV comparison.'
  },
  kelly: {
    title: '¼ Kelly',
    body: 'A quarter of the Kelly-criterion stake, as a share of bankroll, if the fair probability is right. Shown for context only; not a betting recommendation.',
  },
  lineMove: {
    title: 'Line movement',
    body: 'Consensus line now vs. when it opened. Steam = at least half of the move came in the latest snapshots. Reverse juice = the price moved against the direction of the line.',
  },
  matchup: {
    title: 'Matchup rank',
    body: 'Where the opponent ranks in what it allows to this position for this stat: 1st = toughest, last = softest. When no rank is available the Edge Score uses a neutral mid-table rank and says so.',
  },
  coHit: {
    title: 'Co-hit rate & lift',
    body: 'How often both legs hit in the same game, over games both players played. Lift = co-hit rate ÷ (rate A × rate B); above 1× the legs have tended to hit together. Needs at least 5 shared games.',
  },
  modelProb: {
    title: 'Model probability',
    body: 'Each leg blends its L20 hit rate with the sharp no-vig probability (more weight to the sample as it grows). It’s an estimate from historical data, not a guarantee.',
  },
  parlay: {
    title: 'Parlay estimate',
    body: 'Combined odds multiply the legs’ decimal odds. The estimated hit chance multiplies the model probabilities and applies the measured, shrunk co-hit lift for linked pairs. Books price same-game correlation too, so real SGP payouts are usually lower.',
  },
  freshness: {
    title: 'Data freshness',
    body: 'When this price was captured. Live prices older than the stale threshold are flagged. Demo data is always labelled "Simulated" — it is not live sportsbook data.',
  },
  bestPrice: {
    title: 'Best price',
    body: 'The highest payout for this side among books quoting the consensus line. Books on a different line are shown separately (amber).',
  },
} as const;

export type GlossaryTerm = keyof typeof GLOSSARY;
