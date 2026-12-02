---
name: Sandbox subprocess credentials
description: Keep generated project processes from inheriting QIROX host credentials.
---

All generated workspace child processes must receive a minimal per-project environment, never the server's full `process.env`. Add only safe runtime values and variables explicitly configured for that project.

**Why:** project code runs under the application server's OS user and would otherwise inherit QIROX, database, and session credentials.

**How to apply:** use the shared sandbox environment builder for agent commands, start/stop, build, and preflight processes. Keep `HOME` and temporary storage project-scoped, reserve loader and path variables, and test that host secrets are absent.
