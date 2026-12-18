// Events contain semantic page/action labels, never form values or customer records.
export const COMPANIES = Object.freeze({ tideline: 'TideLine', wonplace: 'WonPlace', loki: 'Loki', voyage: 'Voyage' });
const token = /^[a-zA-Z0-9_.:-]{1,100}$/;
export function companyEvent(value, now = Date.now()) {
  if (!value || !token.test(value.id || '') || !['activity','presence','incident','source'].includes(value.kind)) throw Error('Invalid company event');
  const clean = (v, n = 100) => String(v || '').replace(/[\r\n]/g, ' ').slice(0,n);
  const event = { id: value.id, kind: value.kind, at: now, source: clean(value.source || 'application'), userId: clean(value.userId), userName: clean(value.userName), sessionId: clean(value.sessionId), page: clean(value.page,50), action: clean(value.action), code: clean(value.code), severity: ['info','warning','error'].includes(value.severity) ? value.severity : 'info', ticketId: token.test(value.ticketId || '') ? value.ticketId : null };
  if (value.kind === 'presence' && (!token.test(event.userId) || !token.test(event.sessionId))) throw Error('Invalid presence');
  return event;
}
// Analyze only the semantic outcome contract emitted by WonPlace.
export function workflowOutcomes(events) {
  const groups = new Map();
  const seen = new Set();
  const workflowStages = {started:0,verified:0,failed:0,unconfirmed:0};
  let firstAt = null;
  let lastAt = null;
  for (const event of events) {
    if (event.kind !== 'activity' || event.source !== 'wonplace' || seen.has(event.id)) continue;
    const stage=String(event.code||'').match(/^workflow\.attendance\.(started|verified|failed|unconfirmed)$/)?.[1];
    if(stage){seen.add(event.id);workflowStages[stage]++;continue;}
    const match = String(event.code || '').match(/^outcome\.(attendance|coach-hours|schedule|rotations|enrollment|families|evaluation|billing|mailbox|makeup|support)\.(read|write)\.(ok|error)\.(lt250|lt1000|lt3000|gte3000)$/);
    if (!match || !Number.isFinite(event.at)) continue;
    seen.add(event.id);
    const [, workflow, mode, result, bucket] = match;
    const key = workflow + '.' + mode;
    const row = groups.get(key) || { workflow, mode, total: 0, errors: 0, slow: 0 };
    row.total++;
    if (result === 'error') row.errors++;
    if (bucket === 'gte3000') row.slow++;
    groups.set(key, row);
    firstAt = firstAt === null ? event.at : Math.min(firstAt, event.at);
    lastAt = lastAt === null ? event.at : Math.max(lastAt, event.at);
  }
  return {
    observations: [...groups.values()].reduce((sum,row)=>sum+row.total,0),
    attendanceStages: workflowStages,
    firstAt,
    lastAt,
    rows: [...groups.values()].sort((a,b)=>b.errors-a.errors || b.slow-a.slow || b.total-a.total || a.workflow.localeCompare(b.workflow)),
    coverage: 'Retained WonPlace request outcomes only, up to seven days and 2000 company events. This is a bounded sample, not a count of business completions.'
  };
}
export function snapshotFrom(events, now=Date.now()) {
  const sessions = new Map();
  for (const event of [...events].reverse()) if (event.kind === 'presence' && !sessions.has(event.sessionId)) sessions.set(event.sessionId,event);
  return {asOf:now,workflowOutcomes:workflowOutcomes(events),events:events.slice(-200).reverse(),activeUsers:[...sessions.values()].filter(e=>e.action!=='left'&&now-e.at<90000),coverage:'Active means visible and active within 90 seconds. Recent events are retained for 7 days, capped at 2000 per company. Staff activity only; portal visitors and historical sessions are not yet instrumented.'};
}
