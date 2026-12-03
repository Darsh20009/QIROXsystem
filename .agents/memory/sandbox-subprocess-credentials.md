---
name: Sandbox subprocess credentials
description: Keep generated project processes from inheriting QIROX host credentials.
---

All generated workspace child processes must receive a minimal per-project environment, never the server's full `process.env`. Add only safe runtime values and variables explicitly configured for that project.

**Why:** customer code is untrusted. Environment filtering alone cannot stop it from reading host files, other processes, or internal services when executed under the platform's OS identity.

**How to apply:** use the shared sandbox environment builder for agent commands, start/stop, build, and preflight processes. Keep `HOME` and temporary storage project-scoped, reserve loader and path variables, and test that host secrets are absent.

Execution must fail closed without an independently verified tenant execution boundary. A successful namespace/chroot file-hiding probe is not approval to execute customer code: retained privileges, shared networking, aggregate resource limits, and cross-tenant access still need verification.

**Why:** initial file-isolation probes could hide QIROX files but did not establish complete workload isolation. Do not mistake a successful probe for a secure hosted runtime.

**How to apply:** connect and verify a separate execution service before enabling untrusted workloads. Never restore a same-user local shell as a convenience fallback.
