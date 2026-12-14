<?php
/**
 * Odds provider contract.
 *
 * Every upstream odds source (PropLine in production, The Odds API as an alternative)
 * is mapped into PropPulse's own normalized quote shape before anything is stored. The frontend
 * never sees a provider's raw response: it reads MySQL through the Repository, so swapping or
 * adding a provider never changes the API contract in src/data/types.ts.
 *
 * Normalized quote (one sportsbook price for one player prop):
 *   eventId   string   provider event id (stable per game)
 *   commence  string   game start, UTC "Y-m-d H:i:s"
 *   player    string   player name as quoted (matched to players.full_name / odds_api_name)
 *   market    string   PropPulse StatKey, e.g. "rec_yds" (see PP_MARKETS)
 *   book      string   PropPulse BookKey, e.g. "fanduel"
 *   line      float
 *   over      int      American odds
 *   under     int      American odds
 */
declare(strict_types=1);

/** Thrown when a provider is not ready to be called (no credentials, unverified contract). */
final class ProviderNotReady extends RuntimeException
{
}

interface OddsProvider
{
    /** Short key stored in sync_runs.provider and prop_odds_snapshots.source. */
    public function key(): string;

    /** Null when ready; otherwise a human-readable reason it can't run. */
    public function notReadyReason(): ?string;

    /**
     * @return array<int, array{eventId:string, commence:string, player:string, market:string, book:string, line:float, over:int, under:int}>
     * @throws ProviderNotReady|RuntimeException
     */
    public function fetchQuotes(string $sport): array;

    /**
     * Upcoming events seen by the last fetchQuotes() call (used to set players' next game).
     * @return array<int, array{home_team:string, away_team:string, commence_time:string}>
     */
    public function upcomingEvents(): array;
}
