<?php
/** Owner-only deterministic marketing content generator. Generates reviewable drafts only; never publishes. */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

function pp_marketing_escape(string $value): string {
    return htmlspecialchars($value, ENT_QUOTES | ENT_XML1, 'UTF-8');
}
function pp_marketing_decimal(int $odds): float {
    return $odds > 0 ? 1 + $odds / 100 : 1 + 100 / abs($odds);
}
function pp_marketing_svg(array $p): string {
    $name = pp_marketing_escape((string)$p['player_name']);
    $market = pp_marketing_escape(strtoupper(str_replace('_', ' ', (string)$p['market'])));
    $side = pp_marketing_escape(strtoupper((string)$p['side']));
    $sport = pp_marketing_escape((string)$p['sport']);
    $line = pp_marketing_escape((string)$p['line']);
    $odds = pp_marketing_escape(((int)$p['odds'] > 0 ? '+' : '') . (string)$p['odds']);
    $ev = pp_marketing_escape(number_format((float)$p['ev'] * 100, 1) . '%');
    return '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675"><rect width="1200" height="675" fill="#090d12"/><rect x="42" y="42" width="1116" height="591" rx="34" fill="#111923" stroke="#a3f76b" stroke-opacity=".45" stroke-width="2"/><text x="88" y="120" fill="#a3f76b" font-family="Arial,sans-serif" font-size="28" font-weight="700" letter-spacing="5">PROPPULSE · DAILY EDGE</text><text x="88" y="245" fill="#f4f7fb" font-family="Arial,sans-serif" font-size="58" font-weight="700">'.$name.'</text><text x="88" y="315" fill="#9aa8b8" font-family="Arial,sans-serif" font-size="30">'.$sport.'  /  '.$market.'</text><text x="88" y="430" fill="#a3f76b" font-family="Arial,sans-serif" font-size="68" font-weight="700">'.$side.' '.$line.'</text><text x="88" y="505" fill="#f4f7fb" font-family="Arial,sans-serif" font-size="28">Best captured price: '.$odds.'</text><text x="88" y="575" fill="#9aa8b8" font-family="Arial,sans-serif" font-size="20">Model-implied expected value: '.$ev.' · Verify availability before wagering.</text></svg>';
}

pp_run(function (): array {
    if (pp_admin_session() === null) throw new ApiError('Owner sign-in required', 401);
    $db = pp_db();
    $db->exec("CREATE TABLE IF NOT EXISTS marketing_content_queue (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      content_key CHAR(64) NOT NULL,
      campaign VARCHAR(24) NOT NULL,
      title VARCHAR(180) NOT NULL,
      caption TEXT NOT NULL,
      graphic_svg MEDIUMTEXT NOT NULL,
      source_json MEDIUMTEXT NOT NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      created_at DATETIME NOT NULL,
      UNIQUE KEY uq_marketing_content_key (content_key),
      KEY ix_marketing_queue (status, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

    // Keep the public PNG URL alongside the generated SVG. The upload action accepts only
    // raster PNG bytes rendered by the owner's browser from this queue item's stored SVG.
    try { $db->exec("ALTER TABLE marketing_content_queue ADD COLUMN graphic_url VARCHAR(500) NULL"); }
    catch (PDOException $e) { if (stripos($e->getMessage(), 'Duplicate column') === false) throw $e; }

    $input = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($input)) throw new ApiError('Invalid marketing content request.');
    if (($input['action'] ?? '') === 'upload_graphic') {
        $id = filter_var($input['id'] ?? null, FILTER_VALIDATE_INT);
        $data = (string)($input['png_base64'] ?? '');
        if (!$id || $id < 1 || !preg_match('/^data:image\\/png;base64,([A-Za-z0-9+\\/=]+)$/', $data, $m)) {
            throw new ApiError('A valid queue ID and PNG image are required.');
        }
        $q = $db->prepare('SELECT graphic_svg FROM marketing_content_queue WHERE id=?');
        $q->execute([$id]); $svg = $q->fetchColumn();
        if (!is_string($svg) || $svg === '') throw new ApiError('Content item not found.', 404);
        $png = base64_decode($m[1], true);
        if ($png === false || strlen($png) < 100 || strlen($png) > 8 * 1024 * 1024 || substr($png,0,8) !== "\x89PNG\r\n\x1a\n") {
            throw new ApiError('Invalid PNG image data.');
        }
        $hash = substr(hash('sha256', $svg), 0, 16);
        $dir = dirname(__DIR__) . '/uploads/marketing';
        if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) throw new ApiError('Could not create marketing image storage.', 500);
        $path = $dir . '/pp-marketing-' . $id . '-' . $hash . '.png';
        if (file_put_contents($path, $png, LOCK_EX) === false) throw new ApiError('Could not save marketing image.', 500);
        @file_put_contents($dir . '/.htaccess', "Options -Indexes\n<FilesMatch \"\\.(php|phtml|phar)$\">\nRequire all denied\n</FilesMatch>\n");
        $url = 'https://proppulse.nexacloudweb.com/uploads/marketing/' . basename($path);
        $db->prepare('UPDATE marketing_content_queue SET graphic_url=? WHERE id=?')->execute([$url,$id]);
        return ['ok'=>true,'graphic_url'=>$url];
    }
    if (($input['action'] ?? '') === 'create_manual') {
        $title = trim((string)($input['title'] ?? ''));
        $caption = trim((string)($input['caption'] ?? ''));
        $type = (string)($input['content_type'] ?? 'text_post');
        $allowed = ['text_post','education','engagement','product_spotlight','promotion','community'];
        if (!in_array($type, $allowed, true)) throw new ApiError('Choose a valid content type.');
        if ($title === '' || mb_strlen($title) > 180) throw new ApiError('A title of 1–180 characters is required.');
        if ($caption === '' || mb_strlen($caption) > 5000) throw new ApiError('Post text must be 1–5,000 characters.');
        $safeTitle = pp_marketing_escape($title);
        $safeType = pp_marketing_escape(strtoupper(str_replace('_', ' ', $type)));
        $svg = !empty($input['include_graphic']) ? '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675"><rect width="1200" height="675" fill="#090d12"/><rect x="42" y="42" width="1116" height="591" rx="34" fill="#111923" stroke="#a3f76b" stroke-opacity=".45" stroke-width="2"/><text x="88" y="120" fill="#a3f76b" font-family="Arial,sans-serif" font-size="28" font-weight="700" letter-spacing="5">PROPPULSE</text><text x="88" y="220" fill="#9aa8b8" font-family="Arial,sans-serif" font-size="24">'.$safeType.'</text><foreignObject x="88" y="260" width="1024" height="250"><div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Arial,sans-serif;font-size:48px;font-weight:700;color:#f4f7fb;overflow-wrap:anywhere">'.$safeTitle.'</div></foreignObject><text x="88" y="570" fill="#a3f76b" font-family="Arial,sans-serif" font-size="24">RESEARCH THE GAME DIFFERENTLY · PROPPULSE</text></svg>' : '';
        $source = ['source'=>'owner_composed','content_type'=>$type];
        $key = hash('sha256', 'manual|'.bin2hex(random_bytes(16)));
        $ins = $db->prepare("INSERT INTO marketing_content_queue (content_key,campaign,title,caption,graphic_svg,source_json,status,created_at) VALUES (?,?,?,?,?,?,'pending',UTC_TIMESTAMP())");
        $ins->execute([$key,$type,$title,$caption,$svg,json_encode($source,JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR)]);
        return ['ok'=>true,'created'=>1,'message'=>'Your post was saved as a draft. Review it before publishing.'];
    }
    if (($input['action'] ?? '') === 'load') {
        $rows = $db->query("SELECT id,campaign,title,caption,graphic_svg,graphic_url,status,created_at FROM marketing_content_queue ORDER BY id DESC LIMIT 30")->fetchAll();
        return ['ok'=>true,'items'=>array_map(static function($r){$r['id']=(int)$r['id'];return $r;},$rows)];
    }
    if (($input['action'] ?? '') !== 'generate') throw new ApiError('Unsupported marketing content action.');
    $campaign = (string)($input['campaign'] ?? 'daily_edge');
    if (!in_array($campaign, ['daily_edge','green_recap','weekly_report','education','product_spotlight','trial_offer'], true)) throw new ApiError('Unknown campaign.');

    $created = 0; $skipped = 0;
    if (in_array($campaign, ['education','product_spotlight','trial_offer'], true)) {
        // Evergreen, fact-safe brand content. These posts make no claims about live picks,
        // model performance, membership pricing, or trial duration.
        $library = [
            'education' => [
                ['title'=>'A projection is not a prediction of certainty','headline'=>'A PROJECTION IS NOT A PROMISE','caption'=>"A player prop projection is an estimate—not a guarantee.\n\nBefore evaluating a line, look at the role, expected minutes or playing time, recent opportunity, matchup, and the price being offered. One hot streak alone is not a complete case.\n\nThe goal is to understand the number, not chase a result.\n\nExplore the research tools at https://proppulse.nexacloudweb.com"],
                ['title'=>'Why the price matters','headline'=>'THE LINE IS ONLY HALF THE STORY','caption'=>"Two books can offer the same player prop line at different prices. That difference matters.\n\nA useful analysis considers both the projection and the odds attached to the market. A strong-looking projection can still be a poor price.\n\nCompare the number and the price before drawing a conclusion.\n\nResearch with PropPulse: https://proppulse.nexacloudweb.com"],
                ['title'=>'Context beats box-score chasing','headline'=>'LOOK BEYOND THE LAST BOX SCORE','caption'=>"A player's last game is only one data point. Role, minutes, matchup, teammate availability, and opportunity can all change what a performance means.\n\nGood research asks what changed—and whether that change is likely to matter again.\n\nExplore PropPulse: https://proppulse.nexacloudweb.com"],
            ],
            'product_spotlight' => [
                ['title'=>'Explore live player props','headline'=>'RESEARCH THE LIVE BOARD','caption'=>"Stop bouncing between scattered notes. PropPulse brings live player-prop markets into one research workspace so you can compare opportunities and investigate the numbers.\n\nOpen the board, explore the available markets, and do your own analysis.\n\nExplore PropPulse: https://proppulse.nexacloudweb.com"],
                ['title'=>'Take your research into the Lab','headline'=>'GO DEEPER THAN THE LINE','caption'=>"A player prop is a starting point—not the whole analysis. PropPulse Player Lab helps bring player trends and supporting context into your research workflow.\n\nInvestigate the data. Form your own view. Make your own decisions.\n\nExplore PropPulse: https://proppulse.nexacloudweb.com"],
                ['title'=>'Keep your picks organized','headline'=>'KEEP YOUR RESEARCH ORGANIZED','caption'=>"Track the players and ideas you're watching, organize legs into slips, and keep your research in one place with PropPulse.\n\nA better workflow starts with better organization.\n\nExplore PropPulse: https://proppulse.nexacloudweb.com"],
            ],
            'trial_offer' => [
                ['title'=>'Your prop research deserves a home','headline'=>'MAKE YOUR RESEARCH WORK HARDER','caption'=>"Still tracking player props across screenshots, tabs, and scattered notes? Bring your research into one place.\n\nExplore PropPulse for live props, player research, edge analysis, and pick tracking. Visit the site to see the current access options.\n\nStart here: https://proppulse.nexacloudweb.com"],
                ['title'=>'Meet your new prop research workspace','headline'=>'LESS SCATTER. MORE STRUCTURE.','caption'=>"PropPulse is built for people who want more structure around player-prop research. Explore the board, investigate player trends, and organize the picks you're tracking.\n\nSee the platform and current membership options: https://proppulse.nexacloudweb.com"],
            ],
        ];
        $choices = $library[$campaign];
        $day = gmdate('Y-m-d');
        $index = (int) (hexdec(substr(hash('sha256', $campaign.'|'.$day), 0, 6)) % count($choices));
        $entry = $choices[$index];
        $title = $entry['title'];
        $caption = $entry['caption']."\n\n21+ where applicable. Informational content only. No outcome is guaranteed.";
        $source = ['content_type'=>$campaign,'template_date'=>$day,'template_index'=>$index,'source'=>'approved_evergreen_copy'];
        $headline = pp_marketing_escape($entry['headline']);
        $tag = $campaign === 'education' ? 'BETTER RESEARCH STARTS HERE' : ($campaign === 'product_spotlight' ? 'YOUR PROP RESEARCH WORKSPACE' : 'MEET PROPPULSE');
        $svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675"><rect width="1200" height="675" fill="#090d12"/><rect x="42" y="42" width="1116" height="591" rx="34" fill="#111923" stroke="#a3f76b" stroke-opacity=".45" stroke-width="2"/><text x="88" y="120" fill="#a3f76b" font-family="Arial,sans-serif" font-size="28" font-weight="700" letter-spacing="5">PROPPULSE</text><text x="88" y="235" fill="#9aa8b8" font-family="Arial,sans-serif" font-size="24">'.pp_marketing_escape($tag).'</text><text x="88" y="345" fill="#f4f7fb" font-family="Arial,sans-serif" font-size="54" font-weight="700">'.$headline.'</text><text x="88" y="465" fill="#a3f76b" font-family="Arial,sans-serif" font-size="30" font-weight="700">RESEARCH THE GAME DIFFERENTLY</text><text x="88" y="555" fill="#9aa8b8" font-family="Arial,sans-serif" font-size="22">proppulse.nexacloudweb.com</text></svg>';
        $key = hash('sha256', $campaign.'|'.$day);
    } elseif ($campaign === 'daily_edge') {
        // Frozen model probabilities + current same-line quote. Exclude stale, started, warned, thin-sample and non-positive-EV candidates.
        $sql = "SELECT p.id prediction_id,p.sport,p.player_id,p.market,p.line,p.commence_time,p.captured_at,p.prob_over,p.prob_under,p.best_over_odds,p.best_under_odds,p.l10_total,p.warnings,pl.full_name player_name
          FROM predictions p JOIN players pl ON pl.id=p.player_id AND pl.is_tracked=1
          WHERE p.commence_time > UTC_TIMESTAMP() + INTERVAL 30 MINUTE
            AND p.captured_at > UTC_TIMESTAMP() - INTERVAL 12 HOUR
            AND p.warnings='' AND p.l10_total >= 8
            AND (p.prob_over IS NOT NULL OR p.prob_under IS NOT NULL)
            AND EXISTS (SELECT 1 FROM prop_odds_current q WHERE q.player_id=p.player_id AND q.market=p.market AND q.event_id=p.event_id AND q.line=p.line AND q.captured_at > UTC_TIMESTAMP() - INTERVAL 3 HOUR)
          ORDER BY p.commence_time ASC LIMIT 150";
        $rows = $db->query($sql)->fetchAll();
        $candidates = [];
        foreach ($rows as $r) foreach (['over','under'] as $side) {
            $prob = $r['prob_'.$side] !== null ? (float)$r['prob_'.$side] : 0.0;
            $odds = (int)($r['best_'.$side.'_odds'] ?? 0);
            if ($prob <= 0 || $odds === 0) continue;
            $ev = $prob * pp_marketing_decimal($odds) - 1;
            if ($ev >= 0.02) { $r['side']=$side; $r['odds']=$odds; $r['ev']=$ev; $candidates[]=$r; }
        }
        usort($candidates, static fn($a,$b) => $b['ev'] <=> $a['ev']);
        $pick = $candidates[0] ?? null;
        if ($pick === null) return ['ok'=>true,'created'=>0,'skipped'=>1,'message'=>'No qualifying fresh positive-EV prediction was found. No post was created.'];
        $source = ['prediction_id'=>(int)$pick['prediction_id'],'sport'=>$pick['sport'],'player_id'=>$pick['player_id'],'market'=>$pick['market'],'line'=>(float)$pick['line'],'side'=>$pick['side'],'odds'=>(int)$pick['odds'],'ev'=>(float)$pick['ev'],'commence_time'=>$pick['commence_time']];
        $title = $pick['player_name'].' · '.strtoupper($pick['side']).' '.(string)$pick['line'].' '.str_replace('_',' ',$pick['market']);
        $caption = "PROP PULSE DAILY EDGE\n".$title."\nCaptured best price: ".(((int)$pick['odds']>0?'+':'').$pick['odds'])."\nModel-implied expected value: +".number_format($pick['ev']*100,1)."% (based on the frozen prediction and captured price).\nLines and availability move. Verify the current market before making any decision. This is informational content, not a guarantee.";
        $svg = pp_marketing_svg(['player_name'=>$pick['player_name'],'market'=>$pick['market'],'side'=>$pick['side'],'sport'=>$pick['sport'],'line'=>$pick['line'],'odds'=>$pick['odds'],'ev'=>$pick['ev']]);
        $key = hash('sha256','daily_edge|'.$pick['prediction_id'].'|'.$pick['side']);
    } else {
        $days = $campaign === 'weekly_report' ? 7 : 1;
        $stmt = $db->prepare("SELECT sport,COUNT(*) total,SUM(CASE WHEN grade_status='graded' AND ((edge_side='over' AND outcome_over=1) OR (edge_side='under' AND outcome_under=1)) THEN 1 ELSE 0 END) wins,SUM(CASE WHEN grade_status='graded' AND ((edge_side='over' AND outcome_over=0) OR (edge_side='under' AND outcome_under=0)) THEN 1 ELSE 0 END) losses,SUM(CASE WHEN grade_status='push' THEN 1 ELSE 0 END) pushes FROM predictions WHERE commence_time >= UTC_TIMESTAMP() - INTERVAL ? DAY AND grade_status IN ('graded','push') GROUP BY sport");
        $stmt->execute([$days]); $records=$stmt->fetchAll();
        if (!$records) return ['ok'=>true,'created'=>0,'skipped'=>1,'message'=>'No verified settled prediction records in this reporting window.'];
        $lines=[];$total=0;$wins=0;$losses=0;$pushes=0;
        foreach($records as $r){$t=(int)$r['total'];$w=(int)$r['wins'];$l=(int)$r['losses'];$p=(int)$r['pushes'];$lines[]=$r['sport'].': '.$w.'W-'.$l.'L-'.$p.'P';$total+=$t;$wins+=$w;$losses+=$l;$pushes+=$p;}
        $title = ($campaign==='weekly_report'?'Weekly':'Daily').' verified prediction recap';
        $caption = "PROP PULSE · ".$title."\n".implode("\n",$lines)."\nOverall: ".$wins." wins · ".$losses." losses · ".$pushes." pushes.\nThis recap includes the full verified settled record in the reporting window; it is not a profit/ROI claim.";
        $source=['window_days'=>$days,'sports'=>$records,'wins'=>$wins,'losses'=>$losses,'pushes'=>$pushes,'total'=>$total];
        $svg='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675"><rect width="1200" height="675" fill="#090d12"/><rect x="42" y="42" width="1116" height="591" rx="34" fill="#111923" stroke="#a3f76b" stroke-opacity=".45" stroke-width="2"/><text x="88" y="125" fill="#a3f76b" font-family="Arial" font-size="30" font-weight="700">PROPPULSE · VERIFIED RESULTS</text><text x="88" y="255" fill="#f4f7fb" font-family="Arial" font-size="54" font-weight="700">'.$wins.' W  /  '.$losses.' L  /  '.$pushes.' P</text><text x="88" y="350" fill="#9aa8b8" font-family="Arial" font-size="28">'.($campaign==='weekly_report'?'7-DAY':'24-HOUR').' SETTLED PREDICTION RECAP</text><text x="88" y="540" fill="#a3f76b" font-family="Arial" font-size="24">Full verified record · informational only</text></svg>';
        $key=hash('sha256',$campaign.'|'.gmdate('Y-m-d-H',time()).'|'.json_encode($source));
    }
    $ins=$db->prepare("INSERT IGNORE INTO marketing_content_queue (content_key,campaign,title,caption,graphic_svg,source_json,status,created_at) VALUES (?,?,?,?,?,?,'pending',UTC_TIMESTAMP())");
    $ins->execute([$key,$campaign,$title,$caption,$svg,json_encode($source,JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR)]);
    $created=$ins->rowCount();
    return ['ok'=>true,'created'=>$created,'skipped'=>$created?0:1,'message'=>$created?'Draft added to the review queue.':'This content has already been generated; duplicate skipped.'];
}, 'POST', false);
