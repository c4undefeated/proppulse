<?php
/**
 * PropLine — intended production source for player props, odds and line movement.
 *
 * STATUS: NOT INTEGRATED. This class is the slot PropLine plugs into; it deliberately contains no
 * endpoint URLs, authentication scheme or response field names, because none of those have been
 * verified against PropLine's official API documentation. Guessing them would risk storing wrong
 * prices as if they were real.
 *
 * To integrate (see docs/DATA_PROVIDERS.md):
 *   1. From the official docs, fill in request() (base URL, auth header, endpoints, paging,
 *      rate limits) and normalize() (PropLine fields → the normalized quote in provider.php,
 *      including market and sportsbook key mapping).
 *   2. Record the response fixtures used to test the mapping under tests/fixtures/propline/.
 *   3. Set PROPLINE_BASE, PROPLINE_API_KEY and PROPLINE_CONTRACT_VERIFIED = true in the server
 *      config (never in frontend code: the key stays server-side).
 * Until then the sync job skips PropLine and /api/status.php reports it as "awaiting docs".
 */
declare(strict_types=1);

require_once __DIR__ . '/provider.php';

final class PropLineProvider implements OddsProvider
{
    public function __construct(private HttpClient $http, private SyncLogger $log)
    {
    }

    public function key(): string
    {
        return 'propline';
    }

    public function notReadyReason(): ?string
    {
        if (!PROPLINE_CONTRACT_VERIFIED) {
            return 'PropLine integration awaits the official API documentation (PROPLINE_CONTRACT_VERIFIED is false)';
        }
        if (PROPLINE_API_KEY === '' || PROPLINE_BASE === '') {
            return 'PROPLINE_BASE / PROPLINE_API_KEY not set';
        }
        return null;
    }

    public function fetchQuotes(string $sport): array
    {
        $reason = $this->notReadyReason();
        if ($reason !== null) {
            throw new ProviderNotReady($reason);
        }
        $quotes = [];
        foreach ($this->request($sport) as $raw) {
            $q = $this->normalize($sport, $raw);
            if ($q !== null) {
                $quotes[] = $q;
            }
        }
        $this->log->info('  PropLine: ' . count($quotes) . " normalized $sport quotes");
        return $quotes;
    }

    /** @return iterable<array> raw PropLine records — implement from the official docs. */
    private function request(string $sport): iterable
    {
        throw new ProviderNotReady('PropLineProvider::request() has not been implemented from the official PropLine API documentation');
    }

    /** Map one raw PropLine record to a normalized quote (or null to skip it). */
    private function normalize(string $sport, array $raw): ?array
    {
        throw new ProviderNotReady('PropLineProvider::normalize() has not been implemented from the official PropLine API documentation');
    }
}
