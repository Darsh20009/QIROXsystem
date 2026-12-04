---
name: E2B live-test approval
description: The current approval boundary for billable E2B sandbox tests and project execution.
---

Do not create another E2B sandbox or enable customer-project execution without fresh, explicit user approval. The one-time synthetic preview smoke test did not pass; the user declined a second diagnostic attempt. Keep the execution feature flag off until renewed approval.

**Why:** the initial live test did not verify a working private preview, and the user stopped further billable testing.

**How to apply:** mock-based tests and local code review are allowed; any new E2B resource creation or enabling customer project execution requires approval first.
