# DOM Platform · GNOSIS + CHORA increment
Date: 2026-12-30. Scope: draft, not production. Canon: MONAD GNOSIS Harness v0.5.0,
adapters/dom-platform.md and adapters/dom-context/dom-platform-app-mvp-2026-12-30.md
in gnosis/knowledge-harness-v0.2-20261222. User decision CHORA is the personal
space; the name is a UI module, not a new runtime agent.
## Baseline / coordination
- Latest main at audit: c1181a6784735faa1d55eda70c31f080fcf8e1d0. Existing #222 open,
  head 922c7a2cb014ad58e3ae86398bfe6eee1c0f12b1. Applied its exact patch onto
  main with a three-way apply, no conflicts and no remote merge. New branch
  platform/gnosis-chora-mvp-20261230 contains #222 as a prerequisite, not a competing viewer.
  Review the two PRs together; if #222 lands first, reconcile/retest before merge.
- Existing site is static web/PWA plus the Railway neuroattention-api service (Express/Neon);
  production is connected to main. No change to Railway configuration, credentials,
  data, permissions or deployment. The approved GNOSIS manifest has 66 documents,
  254 internal directed links (read-only Git metadata check). At revision 64e0d19da378e4d51328d5dfb516092e55cf8d22, 61 of 66 approved blob hashes match; five are stale and intentionally withheld by the index until GNOSIS reapproves them. No private titles or content exposed in Git. Production has no
  GNOSIS or CHORA flags/credential configured according to Railway variable-name inventory.
- MONAD MCP/JEV runtime tools were not available here. No new Persona/IDs, no
  copy of private manifest or library, no live MONAD mutation.
## Implementation
- platform.html uses existing site identity (na_token, /api/auth/me) and PWA manifest,
  with an entry and quick capture link from account.html. Existing public site
  and personal account remain in place; Workbench remains a restricted account area.
  Client registry contains UI keys only, adapter/entitlement/flag metadata and
  actual routes. Visibility toggles are not permission changes or runtime skill activation.
- GNOSIS uses the same #222 server routes, reader, owner projection, pinned hashes,
  backlink/2D graph and safe declarative Markdown widgets. Added reusable mount,
  folder tree, type/shelf and title/path/ID filters, revision/blob inspector,
  computed counts by semantic type/maturity, exclusion of stale approved SHAs and edges, mobile graph, no-store even on errors,
  soft-deleted-account denial and periodic access recheck. No private client cache.
  Full-text corpus search is not implemented; title/path/ID search is explicit.
- CHORA reuses dom_observations as the original source store; one additional
  chora_review JSONB field in that table, lazily added only when feature is enabled.
  Capture stores S0 exact original, owner, idempotency key, hash, channel and timestamps.
  Review records S1/S2 anchored text units, edits, optional date, topic/project label,
  priority, status, version and bounded history (50). No automatic action, no
  new task database and no synthetic NeuroMap links. Existing observation routes
  exclude this source kind because it has no graph projection. Personal items are
  owner-scoped and not sent to PRAXIS or Todoist. Soft deletion removes original
  and review history while retaining operation tombstone; backup retention not changed.
  Anonymous, machine read-only token, deleted account, other owner denied.
  Feature switch DOM_CHORA_ENABLED=1 requires separate release approval.
- CHORA suggestions are local deterministic line classification, not a claimed
  model analysis; no invented semantic links, project IDs or dates. Confirmed
  items remain linked to original through source ID + character anchors. The UI
  lists first 100 captures (explicit truncation); production pagination/full-text
  and GNOSIS S3 verified semantic linking/PRAXIS S4 handoff remain future work.
  If a request fails, retry uses same ID in memory; no sensitive offline cache.
  Losing/closing a tab may discard an unconfirmed draft; it can be seen after
  reconnect if the server accepted it. An explicit deletion retains a tombstone.
- Stage 2 prototype: editable allowlisted shortcuts (session-only; requested time
  budget is descriptive; routes do not impersonate an agent); personal path
  same synthetic event set in 2D, geometric 3D projection, list; time scrub,
  movable layer toggles, rotation, zoom, event selection, distinct future
  branches and synthetic exercise data. Not full WebGL or actual health data.
  PAIDEIA existing programs link; plans for PRAXIS/Todoist/KAIROS/XR are labeled.
  KAIROS demo branches do not run predictions. No study consent change.
## Tests / gates
- node --test scripts/test-chora.cjs scripts/test-gnosis-{graph,library}.cjs
- scripts/test-chora-api.cjs against existing dom-account-server.cjs PGlite
  fixture, using synthetic users; x10 concurrent same-ID capture, owner isolation,
  exact text, review conflict, only explicitly assigned date, deletion tombstone,
  no-store. Existing scripts/test-dom-observations.cjs also passed.
- scripts/test-dom-platform-browser.cjs uses local static server and Chromium:
  desktop 1440x950 and mobile 390x844; demo tree, graph, linked note, capture,
  review, date, shortcut, path and no overflow/error.
  DOM_PLATFORM_LIVE_FIXTURE=1 also passed actual local fixture sign-in, owner
  persistence after reload, GNOSIS denial for ordinary account, logout and second-account
  isolation, manifest start URL, all icons, service worker activation and no cached API.
  No production credentials or records involved.
- CI uses existing cabinet workflow; automatic CI is not a deployment.
- Before enabling: independent security review, explicit owner binding and scoped
  dedicated private read credential, GNOSIS flag, independent CHORA enablement,
  compare live API and Pages revisions, test actual mobile installation/update,
  authenticated data/negative tests, review backup retention/absent data. No
  merge or production release authorized. Existing JWT logout is local token
  clearing; server-side session invalidation is a shared-auth followup. Feature
  disable/account deletion checked by backend and periodic revalidation.
## Next sequence
1. Release review and protected staging verification; no new paid services.
2. Paginated authorized full-context search; safe S3 knowledge links and S4
   explicit PRAXIS route after actual MONAD runtime contract audit. Todoist read-only
   with scoped auth/IDs, no duplicate task database or automatic writes.
3. Persist private shortcuts in existing account preferences; add actual personal
   path projection from existing journey/learning/sport APIs after source review,
   accessible 3D rendering, and opt-in KAIROS scenario versions.
4. DOM XR separate POC (voice/text -> typed scene schema -> isolated procedural
   geometry/Blender worker -> editable source + GLB/glTF -> web renderer -> WebXR);
   allowlisted geometry/material commands, no arbitrary generated code execution,
   no personal data or new paid service by default. Measure mobile performance,
   object editability and export fidelity before considering native.
