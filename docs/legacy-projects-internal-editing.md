# Completed project records in the project center

## Purpose

Show the supplied completed-project records inside the existing project center and allow authorized staff to correct their source details and recorded subscription snapshot.

## Risk

An incorrect edit can change a contract amount or source subscription label. These records do not have confirmed client/order links, currency, or subscription years. Their contract values must remain separate from collected revenue, and editing a recorded subscription must not create an invoice, renewal, or client-facing subscription.

## Rollback strategy

The change is additive: new optional fields and a new staff-only edit endpoint are added; existing GET routes and source fields remain. To disable editing, hide the edit controls and disable the PATCH endpoint while leaving existing records untouched. Existing finance totals remain based on the same contract amount fields.

## Verification checklist

- Confirm the 26 supplied records still load in the project center.
- Confirm the 13 listed contract amounts still total 22,627, separate from collected revenue.
- Confirm edits persist and reject invalid amounts, subscription states, and payment fields.
- Confirm unauthorized roles cannot edit and the feature flag still gates reads and writes.
- Confirm the Finance page opens the regular project center rather than a second project list.

## Expected downtime

ZERO. No existing records are deleted or rewritten by this change.
