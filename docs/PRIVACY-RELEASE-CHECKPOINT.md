# Privacy implementation release checkpoint — 2026-12-04

Draft implementation only. Do not merge or deploy this checkpoint. This document describes the candidate and its limits; it is not a compliance certification.

## Migration and order

Review `migrations/079_privacy_sessions_access.sql`. It adds session, private-object, assignment/grant, rate-counter and privacy-event tables plus password/deletion session revocation. Startup ensures the same schema before listening. It does not create consent from purchases, rewrite existing audiences, delete real objects or rotate encryption keys. Existing bearer and recovery links must be reissued after the API upgrade. Ship compatible clients and API together; an old client must never regain access through a bypass.

All private objects created by this candidate require the configured private bucket. A private file is not marked ready until its upload succeeds. Registry entries retain object metadata after failed uploads. Object deletion errors stop account purge before the registry can cascade away. Existing public objects require an independently approved inventory, copy/hash verification and cutover; this candidate does not migrate or remove them. Live bucket policies have not been verified.

Public profile defaults apply to new records only. Existing publication settings remain deliberate user choices. Specialist permissions require both a live assignment and an owner-issued, unrevoked grant for the specific category, time period and expiry. Child representatives, AI transfer, research and marketing are not authorized by that grant.

## Tested and pending

Local real HTTP/PostgreSQL fixture tests cover account-purpose isolation, media owner/range checks, invitation/participation, grant scope/time-range/revocation, logout and concurrent password reset. The existing account API regression also passes. The first saved candidate passed all four GitHub workflows, including actual Chromium rendering checks. The scoped-grant candidate also passed the account browser workflow, including an actual owner grant/revoke flow. Later changes require their own CI result. Local registry/proxy tests exercise SQL and HTTP with a synthetic object-store adapter; they do not verify live provider ACLs. Session-bound fetch tests reject delayed responses and bodies after a session change.

Release still requires completing the remaining consent/representation/staff-access workflows; full privacy request, retention and deletion including provider/backups; remaining UI cache/rich-text review; live storage/provider validation; complete release smoke/negative access matrix; and independent review. No production data, settings or deployment was changed in this implementation session.

## Rollback constraints

Do not restore a previous API that accepts unrevocable or wrong-purpose credentials. Preserve additive tables and denial checks. A frontend rollback must keep the compatible session exchange and authenticated media client. Failed storage must remain a visible failure and must not enable a public fallback. Do not rotate JWT_SECRET during rollback: older wearable ciphertext may depend on it.

## Remaining audit acceptance register

This register uses only IDs from the confidential brief and avoids reproducing sensitive evidence.

| ID | Candidate status | Remaining acceptance |
|---|---|---|
| 01 | Partial | Complete all consumers and staff service-access controls; grant UI CI |
| 02 | Implemented, local synthetic checks pass | Live owner/other/revoked smoke after approved release |
| 03 | Partial | Practice lifecycle, invitation history policy and full RTC/group matrix |
| 04 | Partial | Legacy manifest/cutover and live storage ACLs; private-file provider test |
| 05 | Partial | Two reported render paths fixed; remaining sinks and rich text review |
| 06 | Partial | Revocable bounded sessions implemented; refresh/MFA and complete lifecycle matrix |
| 07 | Implemented, local synthetic checks pass | Missing-SMTP deployment configuration smoke |
| 08 | Partial | Main persisted caches removed; all IndexedDB/queues/stale-response review |
| 09 | Partial | Incorrect sensitive-data wording corrected in three languages; complete inventory/vendor review |
| 10 | Open | Purpose-specific consent beyond specialist grants |
| 11 | Partial | New private objects have deletion retry safety; complete cross-store lifecycle/export/backups |
| 12 | Open | Representative verification and approved direct minor-use model |
| 13 | Partial | Shared credential-attempt counters; source abuse controls/password policy/MFA |
| 14 | Partial | Minimal legacy directory and new private defaults; remaining discovery consumers |
| 15 | Partial | API no-store/nosniff/referrer/CORS tightened; Pages/edge/CSP/HSTS verification |
| 16 | Partial | Lockfile/container install updated; zero npm audit advisories locally; final image/SBOM |
| 17 | Partial | Service credential cannot impersonate a user; complete provider/agent retrieval and consent review |
| 18 | Open | Enforced participant recording consent and revocation |
| 19 | Implemented; access-purpose checks pass locally | Complete magic-link and email browser lifecycle |
