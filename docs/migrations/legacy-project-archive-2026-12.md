# Historical Project Archive Import

| Requirement | Detail |
|---|---|
| Purpose | Keep the user-provided project snapshot visible in a separate archive while the old database is unavailable. |
| Risk | A source contract amount could be mistaken for a paid invoice or assigned to the wrong client. |
| Safeguards | The archive is a separate MongoDB collection. It stores no customer user ID, order ID, payment status, paid amount, repository URL, or generated date year. Contract values never feed revenue, expenses, or profit calculations. |
| Rollback strategy | Disable `FEATURE_LEGACY_PROJECT_ARCHIVE_V1`; imported rows remain intact and no current financial or project records are changed. |
| Verification checklist | Confirm 26 unique source rows, 13 listed contract values, a source-value sum of 22,627, no invoice creation, and a zero-impact check against finance summary. |
| Expected downtime | ZERO |

The import uses `$setOnInsert` and a unique source key so reruns do not overwrite existing archive data. Unspecified currency and year are not inferred.

## Approval and main-project visibility

The user explicitly approved all supplied historical records for visibility in the main project page. Approval adds only `approvalStatus`, `approvedAt`, and `approvalSource` metadata in the archive collection. It does not change the original project stage, create an order or customer, or record a payment.

The user also confirmed all 26 records were delivered and completed. Store that statement as additive delivery-confirmation metadata, with its confirmation timestamp; preserve the source stage/date/subscription text separately. This does not establish a customer assignment, payment, or subscription term/date year.

The approval script first verifies the known 26-record, 13-amount, 22,627 source totals. It updates only records that are not already approved, so reruns preserve the first approval date. Main projects and finance read the same record source using authenticated, role-restricted endpoints with private/no-store responses. The existing finance endpoint remains available.

Verification: all 26 approved; a rerun modifies zero records; both read routes deny unauthenticated and unauthorized roles; disabled flag makes no database read; read failures are explicit. Disabling the existing archive flag hides the new historical display without deleting records. Expected downtime remains ZERO.
