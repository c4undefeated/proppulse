<?php
/**
 * POST /api/parlay-save.php — change the signed-in member's parlays. JSON body, one action:
 *   { action: "create", name, legs?: [Leg], allowDuplicate? }
 *   { action: "rename", id, name }
 *   { action: "delete", id }
 *   { action: "addLeg", parlayId, leg: Leg, allowDuplicate? }
 *   { action: "removeLeg", legId }
 *   { action: "moveLeg", legId, toParlayId }
 *   { action: "setLegResult", legId, result: pending|won|lost|push|void }
 * Leg = { playerId, playerName, sport, team?, opponent?, market, side, line, odds?, book?, custom?,
 *         eventId?, startsAt?, demo? }: a player, a market of his league, a side, a line and the
 *         game (eventId and/or startsAt).
 *
 * Every id is checked against the signed-in account: someone else's parlay answers 404.
 * A settled parlay's legs cannot be added, removed or moved (409); a leg's result can be corrected.
 * A leg whose game has already started (server start time) answers 422 with code "late"; send
 * "historical": true to log it anyway as a historical pick, which is never counted in the record.
 * The same open prop already in another unsettled parlay answers 409 with code "duplicate"
 * unless allowDuplicate is true.
 * 200 → { ok, id, legId? } then GET /api/parlays.php for the new state.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/parlays.php';

pp_run(function (): array {
    $owner = Parlays::ownerKey(pp_current_member());
    if ($owner === null) {
        throw new ApiError('Parlays belong to a signed-in account', 403);
    }
    $in = pp_json_body();
    try {
        // Legs are verified against the data this server actually serves: the canonical `players`
        // table when live, the demo dataset (and every leg marked demo) when serving demo data.
        $repo = pp_repo();
        $demo = $repo instanceof MockRepository;
        $parlays = new Parlays(pp_db(), $owner, $demo ? Parlays::directoryOf($repo->players()) : null, $demo);
        return ['ok' => true] + $parlays->apply($in);
    } catch (ApiError $e) {
        if (str_starts_with($e->getMessage(), 'DUPLICATE:')) {
            pp_json(['ok' => false, 'code' => 'duplicate', 'error' => substr($e->getMessage(), 10)], 409, false);
        }
        if (str_starts_with($e->getMessage(), 'LATE:')) {
            // The game has started (server time): resend with "historical": true to log it anyway.
            pp_json(['ok' => false, 'code' => 'late', 'error' => substr($e->getMessage(), 5)], 422, false);
        }
        throw $e;
    } catch (PDOException $e) {
        error_log('[PropPulse] parlay-save: ' . $e->getMessage());
        throw new ApiError('Database unavailable', 503);
    }
}, 'POST', false);
