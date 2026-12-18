# Daily workflow analytics

Voyage preserves the existing raw event feed and adds an anonymous daily outcome
aggregate in each company Durable Object. A separate random event ID receipt
prevents double counting when ingestion is retried. The receipt and count
increment are in the existing ingestion transaction. Daily rows contain only
UTC day, allowlisted workflow, mode, outcome, duration band and count. Staff
identity, record IDs, raw form content and session IDs are excluded.

Daily buckets persist for 90 UTC dates. Receipt IDs expire after seven days.
The compact snapshot carries totals, errors and slow counts for the most recent
14 UTC dates; the existing history-enabled summary returns detailed buckets
for 90 dates. Missing dates are unknown. There is no backfill from the capped
raw sample, so counts start when this code is actually activated.

This establishes the denominator and coarse timing distribution for comparing
periods. It still needs a release identity dimension to attribute results to
one exact build when deployments share a day. Do not infer client satisfaction
or a staff time sheet from these counters. Use explicit business readback,
staff acceptance and release dates with the reported coverage.
