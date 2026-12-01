---
name: Vercel preview database isolation
description: Safe database targeting for Vercel preview deployments of QIROX
---

Vercel Preview deployments of the QIROX API must use a distinct staging-only `MONGODB_URI`. If the Vercel environment-variable record applies to both Preview and Production, treat database-backed preview testing as blocked until the user separates the target. Never decrypt or inspect the URI value.

**Why:** API startup can create indexes and load database settings. A preview that shares Production's URI can affect live data even when its deployment target is Preview.

**How to apply:** Inspect environment-variable keys and target scopes only. Require confirmation that Preview points to a separate staging database before deployment or database-backed requests. Keep database URIs stored in application settings from overriding Vercel's explicit environment target. Preview URLs are protected by Vercel Authentication; anonymous HTTP checks redirect to SSO, so runtime verification needs an authorized Vercel path.
