<?php
/**
 * Non-destructive schema sync used by api/migrate.php.
 *
 * 1. Splits database/schema.sql into statements (quote- and comment-aware).
 * 2. Runs only an allow-list of statement types: CREATE TABLE IF NOT EXISTS, CREATE INDEX
 *    and SET. Anything else (DROP, TRUNCATE, DELETE, ALTER, INSERT…) is refused, so a deploy
 *    can never wipe rows.
 * 3. For tables that already existed, adds any column / KEY the schema defines but the
 *    table lacks, and widens ENUM columns (e.g. new leagues) — the "upgrade in place" step
 *    that CREATE TABLE IF NOT EXISTS alone cannot do. Nothing is ever dropped or narrowed.
 *
 * Safe to run on every deploy: a second run reports no changes.
 */
declare(strict_types=1);

/**
 * Split SQL into statements on ";" outside quotes/backticks, dropping -- and /* *\/ comments.
 * @return string[]
 */
function pp_sql_statements(string $sql): array
{
    $out = [];
    $buf = '';
    $len = strlen($sql);
    $quote = null;
    for ($i = 0; $i < $len; $i++) {
        $c = $sql[$i];
        $next = $i + 1 < $len ? $sql[$i + 1] : '';
        if ($quote !== null) {
            $buf .= $c;
            if ($c === '\\' && $quote !== '`') {
                $buf .= $next; // escaped char inside a string
                $i++;
            } elseif ($c === $quote) {
                if ($next === $quote) { // doubled quote ('' or ``)
                    $buf .= $next;
                    $i++;
                } else {
                    $quote = null;
                }
            }
            continue;
        }
        if ($c === '-' && $next === '-' && ($i + 2 >= $len || ctype_space($sql[$i + 2]))) {
            $eol = strpos($sql, "\n", $i);
            $i = $eol === false ? $len : $eol - 1;
            continue;
        }
        if ($c === '#') {
            $eol = strpos($sql, "\n", $i);
            $i = $eol === false ? $len : $eol - 1;
            continue;
        }
        if ($c === '/' && $next === '*') {
            $end = strpos($sql, '*/', $i + 2);
            $i = $end === false ? $len : $end + 1;
            $buf .= ' ';
            continue;
        }
        if ($c === "'" || $c === '"' || $c === '`') {
            $quote = $c;
            $buf .= $c;
            continue;
        }
        if ($c === ';') {
            if (trim($buf) !== '') {
                $out[] = trim($buf);
            }
            $buf = '';
            continue;
        }
        $buf .= $c;
    }
    if ($quote !== null) {
        throw new RuntimeException('schema.sql has an unterminated quoted string');
    }
    if (trim($buf) !== '') {
        $out[] = trim($buf);
    }
    return $out;
}

/** Split on commas at paren depth 0, outside quotes. @return string[] */
function pp_sql_split_top(string $s): array
{
    $parts = [];
    $buf = '';
    $depth = 0;
    $quote = null;
    $len = strlen($s);
    for ($i = 0; $i < $len; $i++) {
        $c = $s[$i];
        if ($quote !== null) {
            $buf .= $c;
            if ($c === $quote) {
                $quote = null;
            }
            continue;
        }
        if ($c === "'" || $c === '"' || $c === '`') {
            $quote = $c;
        } elseif ($c === '(') {
            $depth++;
        } elseif ($c === ')') {
            $depth--;
        } elseif ($c === ',' && $depth === 0) {
            $parts[] = trim($buf);
            $buf = '';
            continue;
        }
        $buf .= $c;
    }
    if (trim($buf) !== '') {
        $parts[] = trim($buf);
    }
    return $parts;
}

/**
 * Parse "CREATE TABLE IF NOT EXISTS name ( … ) options".
 * @return array{table: string, columns: array<int, array{name: string, def: string}>, keys: array<int, array{name: string, def: string}>}|null
 */
function pp_parse_create_table(string $stmt): ?array
{
    if (!preg_match('/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+`?(\w+)`?\s*\(/i', $stmt, $m, PREG_OFFSET_CAPTURE)) {
        return null;
    }
    $table = $m[1][0];
    $open = $m[0][1] + strlen($m[0][0]) - 1;
    $depth = 0;
    $close = null;
    $quote = null;
    for ($i = $open, $n = strlen($stmt); $i < $n; $i++) {
        $c = $stmt[$i];
        if ($quote !== null) {
            if ($c === $quote) {
                $quote = null;
            }
            continue;
        }
        if ($c === "'" || $c === '"' || $c === '`') {
            $quote = $c;
        } elseif ($c === '(') {
            $depth++;
        } elseif ($c === ')' && --$depth === 0) {
            $close = $i;
            break;
        }
    }
    if ($close === null) {
        throw new RuntimeException("Unbalanced parentheses in CREATE TABLE $table");
    }
    $columns = [];
    $keys = [];
    foreach (pp_sql_split_top(substr($stmt, $open + 1, $close - $open - 1)) as $part) {
        $part = (string) preg_replace('/\s+/', ' ', $part);
        if (preg_match('/^(PRIMARY\s+KEY|CONSTRAINT|FOREIGN\s+KEY|CHECK)\b/i', $part)) {
            continue; // never retro-fit primary keys / foreign keys onto live tables
        }
        if (preg_match('/^(?:(UNIQUE|FULLTEXT|SPATIAL)\s+)?(?:KEY|INDEX)\s+`?(\w+)`?/i', $part, $km)) {
            $keys[] = ['name' => $km[2], 'def' => $part];
            continue;
        }
        if (preg_match('/^`?(\w+)`?\s+(.+)$/s', $part, $cm)) {
            $columns[] = ['name' => $cm[1], 'def' => $cm[2]];
        }
    }
    return ['table' => $table, 'columns' => $columns, 'keys' => $keys];
}

/** Normalise "ENUM('a', 'b')" → "enum('a','b')" for comparison. */
function pp_enum_signature(string $def): ?string
{
    if (!preg_match("/^(enum|set)\s*\(((?:'(?:[^'\\\\]|\\\\.|'')*'\s*,?\s*)+)\)/i", trim($def), $m)) {
        return null;
    }
    return strtolower($m[1]) . '(' . preg_replace('/\s*,\s*/', ',', trim($m[2])) . ')';
}

/** Statements a deploy may run. */
function pp_schema_statement_allowed(string $stmt): bool
{
    return (bool) preg_match('/^(CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS|CREATE\s+(UNIQUE\s+)?INDEX|SET\s+(NAMES|FOREIGN_KEY_CHECKS|SQL_MODE|TIME_ZONE|@))\b/i', $stmt);
}

/**
 * Apply schema.sql non-destructively.
 * @return array{tables: string[], created: string[], changes: string[]}
 */
function pp_schema_sync(PDO $db, string $sql): array
{
    $statements = pp_sql_statements($sql);
    foreach ($statements as $stmt) {
        if (!pp_schema_statement_allowed($stmt)) {
            $head = substr((string) preg_replace('/\s+/', ' ', $stmt), 0, 60);
            throw new RuntimeException("Refusing to run non-additive statement in schema.sql: \"$head…\"");
        }
    }

    $existing = static function (PDO $db, string $table): bool {
        $q = $db->prepare('SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?');
        $q->execute([$table]);
        return (int) $q->fetchColumn() > 0;
    };

    $tables = [];
    $created = [];
    $changes = [];
    foreach ($statements as $stmt) {
        $parsed = pp_parse_create_table($stmt);
        if ($parsed === null) {
            if (preg_match('/^CREATE\s+(UNIQUE\s+)?INDEX\s+`?(\w+)`?\s+ON\s+`?(\w+)`?/i', $stmt, $im)) {
                // CREATE INDEX has no portable IF NOT EXISTS: check first.
                $q = $db->prepare('SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?');
                $q->execute([$im[3], $im[2]]);
                if ((int) $q->fetchColumn() === 0) {
                    $db->exec($stmt);
                    $changes[] = "{$im[3]}: added index {$im[2]}";
                }
                continue;
            }
            $db->exec($stmt); // SET …
            continue;
        }

        $table = $parsed['table'];
        $tables[] = $table;
        if (!$existing($db, $table)) {
            $db->exec($stmt);
            $created[] = $table;
            continue;
        }

        // ---- upgrade an existing table in place (additive only)
        $q = $db->prepare('SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?');
        $q->execute([$table]);
        $have = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $have[strtolower($r['COLUMN_NAME'])] = (string) $r['COLUMN_TYPE'];
        }
        $prev = null;
        foreach ($parsed['columns'] as $col) {
            $name = $col['name'];
            $def = $col['def'];
            if (!isset($have[strtolower($name)])) {
                $db->exec("ALTER TABLE `$table` ADD COLUMN `$name` $def" . ($prev ? " AFTER `$prev`" : ' FIRST'));
                $changes[] = "$table: added column $name";
            } else {
                $want = pp_enum_signature($def);
                $got = pp_enum_signature($have[strtolower($name)]);
                if ($want !== null && $got !== null && $want !== $got) {
                    preg_match_all("/'((?:[^'\\\\]|\\\\.|'')*)'/", $want, $w);
                    preg_match_all("/'((?:[^'\\\\]|\\\\.|'')*)'/", $got, $g);
                    if (array_diff($g[1], $w[1])) {
                        // Narrowing an ENUM could rewrite existing rows: leave it for a human.
                        $changes[] = "$table: skipped $name (schema ENUM drops values still allowed in the table)";
                    } else {
                        $db->exec("ALTER TABLE `$table` MODIFY COLUMN `$name` $def");
                        $changes[] = "$table: widened $name to " . strtoupper($want);
                    }
                }
            }
            $prev = $name;
        }

        $q = $db->prepare('SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?');
        $q->execute([$table]);
        $haveKeys = array_map('strtolower', $q->fetchAll(PDO::FETCH_COLUMN));
        foreach ($parsed['keys'] as $key) {
            if (!in_array(strtolower($key['name']), $haveKeys, true)) {
                $db->exec("ALTER TABLE `$table` ADD {$key['def']}");
                $changes[] = "$table: added key {$key['name']}";
            }
        }
    }
    return ['tables' => $tables, 'created' => $created, 'changes' => $changes];
}
