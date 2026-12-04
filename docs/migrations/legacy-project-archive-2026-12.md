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
