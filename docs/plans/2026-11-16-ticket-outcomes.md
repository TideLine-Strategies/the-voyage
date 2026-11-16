# Verified ticket outcomes

Owner: Quan. Tracking ticket: ENG-EEB9E950.

Voyage should turn a real report into an accountable next action, verified delivery
and an accepted user outcome. Engineering activity and ticket counts are not the
outcome. Preserve source UUIDs, tenant permissions, original images and history.

## Delivery plan

1. Repair progress collection. Read the coordinator journal through one bounded,
   read-only connection per pass, retain independent acknowledged cursors and
   exact retry events, and report failures without exposing private command logs.
   Completed snapshots do not require a current lease. Maintenance events stay
   in the coordinator audit rather than displacing delivery evidence.
2. Derive a delivery and acceptance view from current evidence. Show original
   source identity, every required task, source commit, publication receipt and
   final report. Never infer publication from a merge or human acceptance from
   resolution. Do not rewrite historical status or manufacture signatures.
3. Make the queue actionable. Preserve existing priority grouping and navigation.
   Show unresolved, review and accepted counts, ticket age, owner, missing
   evidence and a concrete next action. Filters must preserve the selected ticket
   and unsaved drafts. Feed outcome evidence into the existing daily review.
4. Verify and publish. Exercise mocked evidence combinations, real SQLite journal
   reads, product isolation, lost receipts, browser filtering, detail navigation,
   narrow layouts and reload. Use managed Voyage publication, reconcile the exact
   live revision, then refresh the installed helper without disrupting workers.
   Record actual live acceptance separately from owner workflow acceptance.

## Constraints and follow-through

WonPlace changes stay on dev. No WonPlace production source, schema or activation
is included. A production gate needs fresh exact commit approval. Existing daily
mail policy and recipients remain unchanged. No extra reminders are introduced.
A source outage is unknown coverage, never a healthy zero count.

Human review intentionally remains a human action. The derived accepted stage
requires a current signature and resolved status. Technical resolution without a
signature is visible as awaiting acceptance. Existing versioned task resolution
gates remain in effect; final reports must follow delivery and match task/commit.

After release, use the actual queue to prioritize recovery and office acceptance.
Do not restart historical tasks, map uncertain tickets by title, sign as Quan,
or convert unrelated recovery records into live workers. Escalate only an exact
owner action that cannot be completed autonomously.
