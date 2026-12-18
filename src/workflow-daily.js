// Anonymous daily counts. The short-lived receipt contains only a random event ID.
const DAY = 86400000;
const codePattern = /^outcome\.(attendance|coach-hours|schedule|rotations|enrollment|families|evaluation|billing|mailbox|makeup|support)\.(read|write)\.(ok|error)\.(lt250|lt1000|lt3000|gte3000)$/;
const eventId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function prepareWorkflowDaily(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS workflow_daily (day INTEGER NOT NULL, workflow TEXT NOT NULL, mode TEXT NOT NULL, outcome TEXT NOT NULL, duration TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(day,workflow,mode,outcome,duration))');
  sql.exec('CREATE TABLE IF NOT EXISTS workflow_daily_receipts (id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS workflow_daily_receipts_date ON workflow_daily_receipts(at)');
}

// Called from the same transaction as event ingestion, so deduplication and
// aggregate increments commit together even when a source retries.
export function recordWorkflowDaily(sql, event) {
  if (event.kind !== 'activity' || event.source !== 'wonplace' ||
      !eventId.test(event.id) || !Number.isFinite(event.at)) return false;
  const match = String(event.code || '').match(codePattern);
  if (!match) return false;
  const receipt = sql.exec('INSERT INTO workflow_daily_receipts(id,at) VALUES(?,?) ON CONFLICT(id) DO NOTHING RETURNING id', event.id, event.at).toArray();
  if (!receipt.length) return false;
  const [,workflow,mode,outcome,duration] = match;
  const day = Math.floor(event.at / DAY) * DAY;
  sql.exec('INSERT INTO workflow_daily(day,workflow,mode,outcome,duration,count) VALUES(?,?,?,?,?,1) ON CONFLICT(day,workflow,mode,outcome,duration) DO UPDATE SET count=count+1', day, workflow, mode, outcome, duration);
  return true;
}

export function pruneWorkflowDaily(sql, now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  sql.exec('DELETE FROM workflow_daily WHERE day < ?', today - 89 * DAY);
  sql.exec('DELETE FROM workflow_daily_receipts WHERE at < ?', now - 7 * DAY);
}

export function workflowDailySnapshot(sql, includeHistory = false, now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  const span = includeHistory ? 90 : 14;
  const rows = sql.exec(
    includeHistory
      ? 'SELECT day,workflow,mode,outcome,duration,count FROM workflow_daily WHERE day >= ? AND day <= ? ORDER BY day,workflow,mode,outcome,duration'
      : `SELECT day,SUM(count) total,
          SUM(CASE WHEN outcome='error' THEN count ELSE 0 END) errors,
          SUM(CASE WHEN duration='gte3000' THEN count ELSE 0 END) slow
         FROM workflow_daily WHERE day >= ? AND day <= ? GROUP BY day ORDER BY day`,
    today - (span - 1) * DAY, today
  ).toArray();
  return {
    timeZone: 'UTC', asOf: now, windowDays: span, rows,
    coverage: 'Observed WonPlace request outcomes since deployment. Missing days are unknown; counts exclude customer record values and staff identity.'
  };
}
