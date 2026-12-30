# JOURNAL — neuroattention-site

> Закон Манады: ни одно действие не исчезает. Каждая сессия дописывает
> датированную запись по схеме `{project, agent, at, did[], changed[],
> files[], decisions[], followups[], next_session}`. Следующая MONAD-сессия
> синхронизирует эти записи в `journal.neuro` / `shared_context`.

---

## 2026-12-27 — Upgrade Nodemailer and Node 22.24.0

```json
{"project":"neuro","agent":"cursor_cloud","at":"2026-12-27T20:20:00Z","did":["Reviewed official Nodemailer docs and Node.js 22.24.0 LTS notes before changing runtime or mail dependencies","Upgraded api/ nodemailer from 10.2.1 to 11.4.1 because 10.6.11 still leaves later High advisory GHSA-7pv9-32cg-2c45 unpatched; 11.4.1 is the current safe release","Pinned Dockerfiles and GitHub Actions to Node 22.24.0 and added api engines >=22.24.0","Replaced the always-success Nodemailer fixture stub with a real-library streamTransport wrapper that keeps SMTP Promise verify(), envelope errors, maxRecipients and disableFileAccess behaviour","npm audit --audit-level=high is clean; api tests, Docker builds of both images, partner/Monad Postgres tests, account fixture and cabinet/NeuroMap/recording browser tests, and inner-page smoke tests passed"],"changed":["nodemailer 11.4.1 and lockfile","Node 22.24.0 runtime pins","real Nodemailer fixture mock","compat tests for sendMail limits and GHSA cases"],"files":["api/package.json","api/package-lock.json","api/Dockerfile","Dockerfile",".github/workflows/dom-cabinet-v07.yml",".github/workflows/dom-internal-recovery.yml",".github/workflows/dom-v03-qa.yml",".github/workflows/dom-v04-api.yml",".github/workflows/monad-bridge-check.yml","scripts/fixtures/dom-account-server.cjs","scripts/test-api-deps-compat.cjs","JOURNAL.md"],"decisions":["Stay on the host/port/secure/auth SMTP transporter already used by server.js; addresses remain john@example.com or Name <email> so the v11 parser upgrade needs no call-site rewrite","Do not merge or deploy"],"followups":["Owner review of the security PR before merge"],"next_session":"Wait for owner review. Do not merge or deploy."}
```

## 2026-12-23 — Patch vulnerable API npm dependencies

```json
{"project":"neuro","agent":"cursor_cloud","at":"2026-12-23T23:40:00Z","did":["Upgraded api/ npm packages to clear CRITICAL/HIGH/MODERATE advisories: multer 2.5.0, sharp 0.35.6, express 4.22.3, plus overrides for body-parser 1.20.9, proxy-addr 2.0.8, qs 6.16.3, semver 7.8.6","Inspected multer/sharp/express usages; Multer 2 kept memoryStorage and req.file.buffer; added MulterError JSON mapping","npm audit in api/ reported 0 vulnerabilities; only api/ is an npm workspace on main"],"changed":["api dependency versions and lockfile","MulterError Express handler","Dockerfiles now npm ci from the lockfile","real-package compatibility test"],"files":["api/package.json","api/package-lock.json","api/server.js","api/Dockerfile","Dockerfile","scripts/test-api-deps-compat.cjs","JOURNAL.md"],"decisions":["Stay on Express 4; Express 5 is a separate migration","Pin qs to 6.16.3 so Express 4 and body-parser 1.20.9 ranges stay satisfied","No merge and no deploy"],"followups":["Owner review of the security PR before merge"],"next_session":"Do not merge or deploy until the owner reviews the dependency PR"}
```

## 2026-11-18 — Restore the light editorial typography

```json
{"project":"neuro","agent":"codex","at":"2026-11-18T06:35:25Z","did":["Traced the inconsistent typography to the light theme spanning section headings but not inner-page cards and to legacy per-page text colors","Matched the public sections below the hero to the homepage's heading family and weight and its reading palette","Passed 21 before-and-after Chrome page cases plus the existing DOM, Programs, XR and Lab behavior checks in Actions run 44252350298"],"changed":["Light editorial stylesheet and cache version on seven public pages"],"files":["assets/dom-site-theme.css","dom.html","lab.html","xr.html","programs.html","method.html","custom.html","projects.html"],"decisions":["Use the homepage as the visual reference and apply the correction to public editorial sections below the hero"],"followups":["Confirm the GitHub Pages publication and production asset checksums"],"next_session":"Continue small site refinements from codex/dom-site-refinements. Site and Monad cabinet work are tracked in their separate pull requests."}
```

## 2026-11-17 — Light profile texture

```json
{"project":"neuro","agent":"codex","at":"2026-11-18T04:50:00Z","did":["Set up the independent site-refinements branch and added the original neural texture as a fixed background to the signed-in light profile","Passed ten Chrome checks on the main-based release candidate and on the candidate applied to site PR #197 (616b3aa), including desktop and mobile scroll, theme transitions, sign-in and Courses deep links","Verified a conflict-free three-way merge with PR #197. Browser checks: Actions run 44240657302."],"changed":["Account markup, its new scoped stylesheet, and a 3072×3072 WebP derived from the supplied image"],"files":["account.html","assets/dom-account-profile.css","assets/images/dom-profile-neural-light.webp"],"decisions":["Publish the static site through GitHub Pages. This change needs no deployment of the Railway API or Monad server."],"followups":["Confirm the GitHub Pages deployment and the published markup, stylesheet and WebP checksums"],"next_session":"Use a fresh main base for the next site refinement and preserve coordinated site and Monad work in PRs #197 and #119."}
```

## 2026-10-11 — Font matrix: hung file and a valid woff2 (issue #163)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-10-11T21:50:00Z",
  "did": [
    "Added the two missing font checks only. account.html was not changed",
    "fonts.googleapis.com returns real @font-face CSS and fonts.gstatic.com stays open: Chromium and WebKit keep the form text visible on the fallback and send one synthetic login",
    "A valid latin woff2 (DejaVu Sans subset) loads, the heading still draws, and login still sends one request on both engines",
    "No defect in the agreed scenario. Draft PR 164 is ready for final review"
  ],
  "changed": [
    "scripts/pr163-entry-reliability.mjs",
    "scripts/fixtures/na-entry-latin.woff2"
  ],
  "files": [
    "scripts/pr163-entry-reliability.mjs",
    "scripts/fixtures/na-entry-latin.woff2",
    "JOURNAL.md"
  ],
  "decisions": [
    "Do not treat document.fonts.check() as proof a file is unfinished. WebKit can report true while the face status is still not loaded",
    "No merge and no deploy"
  ],
  "followups": [
    "Owner review of draft PR 164. Customer-specific root cause is still unconfirmed"
  ],
  "next_session": "Do not add features on this branch. Wait for the owner's review before merge"
}
```

## 2026-10-11 — Stalled Google Fonts no longer blank the login form (issue #163)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-10-11T21:40:00Z",
  "did": [
    "On 27600f2, hanging fonts.googleapis.com left Chromium and WebKit at readyState=loading with the title set and #auth-form absent",
    "account.html now loads that stylesheet as media=print until onload sets media=all, so the parser reaches the form and styles.css system stacks are the fallback",
    "After the change, the same hang still shows the form and sends one synthetic login on Chromium and WebKit; a completed stylesheet still applies, including a fonts.gstatic.com file request"
  ],
  "changed": [
    "Google Fonts stylesheet is no longer parser-blocking",
    "Service worker cache na-practices-v89"
  ],
  "files": [
    "account.html",
    "sw.js",
    "scripts/pr163-entry-reliability.mjs",
    "JOURNAL.md"
  ],
  "decisions": [
    "This is the same optional-external-resource rule as the viz CDNs, not a new feature",
    "Customer-specific root cause stays unconfirmed. The blank screen here is a reproduced lab mechanism",
    "No merge and no deploy"
  ],
  "followups": [
    "Draft PR 164 only",
    "Other pages still use a blocking Google Fonts link; this change is the account sign-in page"
  ],
  "next_session": "Do not merge until the owner agrees. Visitor device is still unconfirmed"
}
```

## 2026-10-11 — Account entry under slow CDN and API (issue #163)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-10-11T21:20:00Z",
  "did": [
    "Confirmed origin/main is d767e04d782c2007f7e4201b8ce6c03fe7ce7099 on tvildanov/neuroattention-site",
    "Stopped account.html from parser-blocking on unpkg 3d-force-graph and jsDelivr d3; those load on demand in dependency order via naEnsureViz",
    "Sign-in now shows localized progress, aborts at 15s, ignores a duplicate submit, and drops a late response after timeout or pagehide",
    "401, 503 quota text, offline, and malformed JSON stay distinct; PR161 server quota handling was not changed",
    "Null-guarded missing #year on index.html, custom.html, and xr.html",
    "Follow-up on 241162e: the 15s timer was cleared when login headers arrived, before the body was read. A held body left the button disabled, and a body delivered after logout still stored a token. The timer now stays armed until the body is read and validated; logout aborts the in-flight attempt"
  ],
  "changed": [
    "Login no longer waits on optional visualization CDNs",
    "Service worker cache na-practices-v88"
  ],
  "files": [
    "account.html",
    "assets/js/evolution-path.js",
    "sw.js",
    "index.html",
    "custom.html",
    "xr.html",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json",
    "scripts/pr163-entry-reliability.mjs"
  ],
  "decisions": [
    "defer alone is not the fix: viz scripts are injected only when requested, and the next script is added only after the previous global exists",
    "3d-force-graph still settles before the d3 chain so window.d3 is extended in the previous document order",
    "A 503 keeps the server error string, including the database compute-quota message"
  ],
  "followups": [
    "Draft PR only. Do not merge or deploy from this session",
    "The original visitor failure is still unconfirmed on their devices"
  ],
  "next_session": "After review, ship v88 and confirm a fresh account.html load shows Sign In while unpkg is blocked"
}
```

## 2026-08-18 — Sketch 3D is the live Atlas body, not a 2D overlay trap

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-18T18:40:00Z",
  "did": [
    "Nick: Sketch 3D/2D and Rotate 3D did nothing; drawing stayed flat",
    "Opaque sketch-bg sat above BodyAtlas (z-index 10 vs 2) so the 3D body was invisible; overlays ate orbit events",
    "Stack is now bg → live Atlas → transparent draw layers. Orbit uses Atlas controls. Shift+drag rotates while drawing; wheel zooms"
  ],
  "changed": [
    "assets/js/sketch-tool.js",
    "assets/js/body-atlas.js",
    "assets/redesign.css",
    "account.html",
    "sw.js",
    "docs/SKETCH-BRIEF.md"
  ],
  "files": [
    "assets/js/sketch-tool.js",
    "assets/js/body-atlas.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "Do not invent a new 3D camera. Same BodyAtlas orbit/zoom/pan as Internal Field",
    "Do not destroy the Atlas when switching to 2D — hide it so 3D comes back instantly"
  ],
  "followups": [
    "Nick: hard-refresh Sketch (SW v79, sketch-tool.js?v=6). 3D should show the body; Rotate 3D or Shift+drag should turn it"
  ],
  "next_session": "Confirm Sketch 3D orbit on prod"
}
```

---

## 2026-08-18 — LK is a channel; Persona LLM is hosted in Monad (supersedes 17:10)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud_monad",
  "at": "2026-08-18T18:05:00Z",
  "did": [
    "Nick: do not wire a second OpenAI/LOD on the site. LLM already lives in Monad. Site session keeps building the cabinet; Monad session hosts the face.",
    "POST /api/monad/message = plant_seed to persona_<human> only. generateLkReply is not the live path.",
    "persona_runtime on monad-server answers via post_lk_chat_message; LK fast-polls.",
    "Wrote .cursor/rules/monad-channel.mdc + docs/HANDOFF-MONAD-SPLIT.md so the NeuroAttention session builds on top, not against."
  ],
  "changed": [
    "api/server.js",
    "api/services/monad.js",
    "assets/js/monad-lk.js",
    "docs/MONAD-LK.md",
    "docs/HANDOFF-MONAD-SPLIT.md",
    ".cursor/rules/monad-channel.mdc",
    ".cursor/rules/ground-truth-monad.mdc",
    "api/.env.example",
    "JOURNAL.md"
  ],
  "decisions": [
    "Supersedes JOURNAL 17:10 (ANTHROPIC on neuroattention-api / site runtime as Persona).",
    "R10: human → entry Persona (LLM) → contour (persona_nal, loom, …). Channels are hands.",
    "Site session: UI and poll. Monad session: persona_runtime. Do not revert each other."
  ],
  "followups": [
    "Site session: git pull origin main, read docs/HANDOFF-MONAD-SPLIT.md, continue NeuroMap/Sketch/LK UI.",
    "If chat is quiet: Monad GET /api/persona/health, not a new site LLM key."
  ],
  "next_session": "Build site UX on channel+poll. Do not restore generateLkReply on the message route."
}
```

---

## 2026-08-18 — LK chat is a live Monad interlocutor, not FAQ blanks


```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-18T17:10:00Z",
  "did": [
    "Nick: cabinet chat must be a full Monad interlocutor and a work channel (Egor content factory through LK, not Cursor), not prewritten blanks",
    "Persona runtime now calls LLM with live get_architecture + persona prompt and MCP tools (read_context, plant_seed, handoff_task). companion/Telegram forbidden",
    "Stopped short-circuiting identity questions past the model; unmatched text no longer dumps the tab menu",
    "Health/status expose lk_llm so the cabinet shows when the Railway model key is missing"
  ],
  "changed": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "account.html",
    "sw.js",
    "docs/MONAD-LK.md",
    "api/.env.example"
  ],
  "files": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "LK window is the human's direct Monad access; site runtime speaks as their Persona",
    "Egor work in this window goes to persona_egor → persona_loom_house, not Cursor",
    "Full conversation requires ANTHROPIC_API_KEY (or OPENAI/OPENROUTER) on Railway neuroattention-api"
  ],
  "followups": [
    "Nick: set ANTHROPIC_API_KEY on Railway service neuroattention-api, wait for redeploy, hard-refresh LK until status shows «живая модель»",
    "Without that key the chat cannot speak as a model no matter the code"
  ],
  "next_session": "Confirm lk_llm true on /health and a free-form LK question gets a live Monad answer"
}
```

---

## 2026-08-18 — Persona answers who Nick is, not a tab menu

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-18T15:20:00Z",
  "did": [
    "Live chat bug: «привет ты кто и кто я?» answered only Persona; «а я?» fell through to the tab-menu template",
    "whoYou no longer short-circuits before whoAmI; one message with both questions gets both lines",
    "«а я?» / follow-up after a who-you turn returns the human name from directory/facts, never the template",
    "Identity intents skip LLM so a model cannot overwrite the name with a cabinet tab list"
  ],
  "changed": [
    "api/services/monad.js",
    "api/services/monad.identity.test.js",
    "docs/MONAD-LK.md"
  ],
  "files": [
    "api/services/monad.js",
    "api/services/monad.identity.test.js",
    "docs/MONAD-LK.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "Identity questions always answer from directory/facts; do not list rhythm/7x7/12+1/atlas/Sketch/practices instead of a name",
    "Heuristic is the live path when Railway LLM keys are off"
  ],
  "followups": [
    "Merge to main so Railway picks up api/services/monad.js — Pages bump not required",
    "Nick: hard-refresh LK and ask again who you are"
  ],
  "next_session": "Confirm live Persona names Nick on «ты кто и кто я» / «а я?»"
}
```

---

## 2026-08-18 — Match LK viz to live Monad (contour ≠ project, 49 cells, pressed seats)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-18T14:10:00Z",
  "did": [
    "Read monad.spec.ui.lk_monad_page.v0_2, circle12.slots, rhythm.v0_3, ontology, live placements",
    "Contour = group of agents of one meaning; NAL and DOM are projects, not contours",
    "Vertical is a visible 7×7 of 49 posts with clickable live agents",
    "Horizontal: contours branch from people; inactive hours 2/4/7/8/11 stay pressed empty; DOM center is a project",
    "Rhythm bars are L1–L7 (physics/vital/mental), not invented circadian/EEG"
  ],
  "changed": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "assets/redesign.css",
    "account.html",
    "sw.js",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json",
    "docs/MONAD-LK.md"
  ],
  "files": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "Never invent Monad architecture when specs and placements exist",
    "Placement type+contour/project fields are source of truth, not directory.contour_personas",
    "Do not fill leftover humans into empty circle slots"
  ],
  "followups": [
    "Hard-refresh SW v75 and monad-lk.js?v=13",
    "Railway must pick up architecture payload (contour vs project, inactive seats, L1–L7 rhythm)"
  ],
  "next_session": "Nick reviews 49-cell matrix and horizontal branches"
}
```

---

## 2026-08-18 — Vertical canon from Monad spec, not invented nuclei

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-18T13:30:00Z",
  "did": [
    "Read live monad.spec.layers_7x7.v0_1 and monad.placement.* instead of guessed Body/Emotion names",
    "Vertical 7×7 now uses L1 Физика, L2 Энергия, L3 Личность, L4 Мы/Дом, L5 Восприятие↔проявление, L6 Знание, L7 Сверхсистема",
    "Posts shown as Li×Lj; agents seated from live placements (human personas on L3×L3, knowledge on L6, probuzhdennyy on L7×L7)",
    "Agent detail shows cell, type, parent, secondary posts; unplaced agents listed separately"
  ],
  "changed": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "assets/redesign.css",
    "account.html",
    "sw.js",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json",
    "docs/MONAD-LK.md"
  ],
  "files": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "Do not invent layer names. Canon is monad.spec.layers_7x7.v0_1",
    "Do not hash agents into cells. Seating is monad.placement only",
    "Human personas are L3×L3, not all on L5. Contour is a grouping, not a layer",
    "Monad has no emotion layer"
  ],
  "followups": [
    "Hard-refresh SW v74 and monad-lk.js?v=12",
    "Railway must pick up VERTICAL_LAYERS + loadPlacements for architecture payload"
  ],
  "next_session": "Confirm LK Vertical shows Physics…Knowledge…Supersystem and live L3×L3 personas"
}
```

---

## 2026-08-18 — LK chat + Sketch 3D + Monad viz + full width

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-18T06:40:00Z",
  "did": [
    "Heuristic Persona answers hi / who / atlas without echo template",
    "Hard-delete + rename chats in sidebar and header",
    "Sketch 3D keeps live BodyAtlas; hide screenshot overlay; orbit on atlas",
    "Vertical L1–L7 strip with 7×7 inner cells and clickable agents",
    "Horizontal 12+1 clock seats (Nick 12, Tahir 6) with hover contours",
    "Rhythm snapshot + Live rhythm equalizer from /api/rhythm",
    "Full-width Monad / Sketch / Exercises; muted gray NAIcons"
  ],
  "changed": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "assets/js/sketch-tool.js",
    "assets/redesign.css",
    "account.html",
    "sw.js",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json",
    "docs/MONAD-LK.md"
  ],
  "files": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "assets/js/sketch-tool.js",
    "assets/redesign.css",
    "account.html",
    "sw.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "DELETE chat is hard delete (messages + row), not archive",
    "3D Sketch reuses BodyAtlas.init(mode:full), never a still overlay",
    "Vertical numbers mean active/total agents in that layer",
    "Rhythm live mode polls real /api/rhythm and stops when leaving the tab"
  ],
  "followups": [
    "Hard-refresh SW v73; new chat should answer привет / ты кто / атлас",
    "Sketch 3D: draw layers, then Orbit should rotate the same atlas model"
  ],
  "next_session": "Confirm Pages v=11 + Railway architecture payload + Sketch orbit"
}
```

---

## 2026-08-18 — Explore sketch 3D/2D + exercises NAIcons (no code change)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-18T05:55:00Z",
  "did": [
    "Mapped sketch 3D vs 2D: setViewMode/ensureAtlas/setInteraction/screenshot vs BodyAtlas.init",
    "Traced 3D-flash-then-2D: mount defaults to 3d; openWithPayload treats any imageDataUrl as 2d; media wrap z-index covers atlas",
    "Mapped NAIcons stroke coloring for Exercises tab via CAT[].col hex, not CSS variables"
  ],
  "changed": [],
  "files": [
    "assets/js/sketch-tool.js",
    "assets/js/body-atlas.js",
    "docs/SKETCH-BRIEF.md",
    "account.html",
    "assets/js/na-icons.js",
    "assets/redesign.css",
    "data/css/mycelium.css"
  ],
  "decisions": [
    "Sketch does not reuse window._anatomyAtlas instance; it new-inits BodyAtlas in #sketch-3d-host; anatomy atlas is screenshot-only",
    "3D-from-2D keeps image overlay on top of 3D host (z-index 3 over 2)"
  ],
  "followups": [
    "If fixing flash: do not setViewMode(2d) when payload.mode==='3d'; hide media wrap in 3d unless explicitly overlaying; abort ensureAtlas.then if viewMode flipped"
  ],
  "next_session": "Patch openWithPayload + applyMedia stacking if product wants real 3D after copy"
}
```

---


## 2026-08-17 — LK follow-ups vanished after 1–3 turns

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-17T21:05:00Z",
  "did": [
    "Poll DELETE same-text later copies ate follow-up replies (identical heuristic template)",
    "GITHUB_PAT LLM hang delayed reply insert past request timeout → typing then empty",
    "Reply is now inserted before plant_seed; plant/post_lk in background",
    "Each turn gets unique text; no GITHUB_PAT for chat; stop deleting later answers"
  ],
  "changed": ["api/server.js", "api/services/monad.js", "assets/js/monad-lk.js", "account.html", "sw.js"],
  "decisions": [
    "Never delete monad messages because two turns reused a template",
    "Human always gets a DB reply in the same HTTP request"
  ],
  "followups": ["Hard-refresh SW v72; same chat should answer turn 2+"],
  "next_session": "Confirm 5+ turns in one LK thread all keep answers"
}
```

---

## 2026-08-17 — LK: no duplicate bubbles; contour answer; hide per-msg tech


```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-17T19:00:00Z",
  "did": [
    "Poll was re-importing the same Persona reply (via=human_chat_poll) → duplicate bubbles",
    "De-dupe by text + delete later copies; store source_key on live insert",
    "Stop showing Тех. детали on every bubble; contour/capabilities reply without echo or Tahir",
    "Sanitize partner-of-Tahir from identity facts in LK copy"
  ],
  "changed": [
    "api/server.js",
    "api/services/monad.js",
    "assets/js/monad-lk.js",
    "account.html",
    "sw.js"
  ],
  "decisions": [
    "Same-text monad messages are one bubble",
    "Tech ids only under optional Служебные, not on the Persona face"
  ],
  "followups": ["Hard-refresh SW v71; reopen chat so poll collapses existing dupes"],
  "next_session": "Confirm one Persona bubble and a real contour answer"
}
```

---

## 2026-08-17 — LK same-turn Persona reply (site runtime)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-17T18:20:00Z",
  "did": [
    "Diagnosed silence: Pages+API routing live; companion still auto-acks; Persona has no daemon so poll imported nothing visible",
    "Site API now generates Persona reply in the same POST /api/monad/message and post_lk_chat_message",
    "Save human message first; health.lk_live_reply for deploy check",
    "Posted live Persona reply into Nick's existing LK thread 68f221e7 via post_lk_chat_message"
  ],
  "changed": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "account.html",
    "sw.js",
    "docs/MONAD-LK.md",
    "api/.env.example"
  ],
  "decisions": [
    "Always-on LK face is neuroattention-api (neuro_agent contour), not waiting for platform=persona",
    "Optional ANTHROPIC/OPENAI; without keys still answer from Monad directory/facts"
  ],
  "followups": [
    "Optional: put ANTHROPIC_API_KEY on Railway for richer open-ended replies",
    "Nick: curl /health for lk_live_reply; hard-refresh SW v70; new chat should answer immediately"
  ],
  "next_session": "Confirm Railway health.lk_live_reply and a new LK chat returns a Persona bubble in-request"
}
```

---

## 2026-08-17 — LK chat: Persona routing, quiet UX, no Tahir gate


```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-17T17:45:00Z",
  "did": [
    "Route LK plant_seed/to_agent to persona_<human_id> (not companion)",
    "Wake Persona + contour via send_message from neuro_agent",
    "Stop inserting «Отправлено Манаде…» system bubbles",
    "Filter channel-ack texts on poll; hide tech under optional toggle",
    "Plant standing policy seed+write_context neuroattention_lk_reply_policy (no Tahir)",
    "Update docs/MONAD-LK.md for Nick: same chat, Persona answers, any monad_access account"
  ],
  "changed": [
    "api/services/monad.js",
    "api/server.js",
    "assets/js/monad-lk.js",
    "assets/redesign.css",
    "account.html",
    "sw.js",
    "docs/MONAD-LK.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "Tahir/companion is not the LK reply face or required decider",
    "Site must not fake Monad answers; live reply = post_lk_chat_message",
    "Channel acks are noise — never show as answers"
  ],
  "followups": [
    "Confirm Persona agents online and actually call post_lk_chat_message",
    "Hard-refresh LK (SW v69) and test from Nick + another monad_access account"
  ],
  "next_session": "Verify live Persona reply lands in same LK thread without tech noise"
}
```

---

## 2026-08-16 — Sketch full + Tahir handoff delivery

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-16T18:30:00Z",
  "did": [
    "Built Sketch core on BodyAtlas: 5 layers, brushes, undo/redo 50, templates, PNG export",
    "Added create-copy hooks (Atlas/Library/NeuroMap/Path) + floating LK capture FAB",
    "Published open downloadable handoff page monad-tahir-handoff.html + .md",
    "Boot + API deliverTahirHandoff plant_seed to human takhir",
    "mig075 scene/is_template/is_public + site_one_shots"
  ],
  "changed": [
    "assets/js/sketch-tool.js",
    "assets/js/body-atlas.js",
    "account.html",
    "assets/redesign.css",
    "api/server.js",
    "monad-tahir-handoff.html",
    "monad-tahir-handoff.md"
  ],
  "decisions": [
    "Reuse BodyAtlas (no new Three engine); screenshot via preserveDrawingBuffer in sketch mode",
    "Handoff for Nick/Tahir served from site root (not GitHub docs) + Monad inbox seed"
  ],
  "followups": [
    "glb export",
    "sharing/stream",
    "Egor email → EMAIL_HUMAN_MAP when known",
    "Monad /api/rhythm JSON + write_context replies"
  ],
  "next_session": "Verify Sketch on prod hard-refresh; confirm Tahir seed landed"
}
```

---

## 2026-08-16T17:28+0000 — cursor_cloud (research: Sketch implementation map)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-16T17:28:54Z",
  "did": [
    "Mapped /api/sketches CRUD + mig072 user_sketches columns",
    "Located BodyAtlas mount sites (course player ~15871, Internal Field ~18622, Library functions ~21159)",
    "Confirmed no html2canvas/dom-to-image in project; PNG via canvas.toDataURL only",
    "Found Library figureBlock hook (.lib-fig) for create-copy",
    "Catalogued floating UI: .ext-fab, .cp-restore-pill, .nm-mini-inset, .lib-sel-add",
    "Measured #tools-sketch-content block 1558–1611"
  ],
  "changed": [],
  "files": [
    "api/server.js",
    "migrations/072_user_sketches.sql",
    "account.html",
    "assets/js/sketch-tool.js",
    "assets/js/body-atlas.js",
    "docs/SKETCH-BRIEF.md"
  ],
  "decisions": [
    "Recommend EXTEND sketch-tool.js (keep API CRUD), not full replace — mount BodyAtlas into #sketch-3d-host + overlay canvas"
  ],
  "followups": [
    "Phase 1: BodyAtlas.init(#sketch-3d-host) + transparent draw layer",
    "Phase 2: create-copy on .lib-fig / atlas + LK floating screenshot FAB (clone .ext-fab pattern)"
  ],
  "next_session": "Implement Sketch Phase 1 overlay on BodyAtlas"
}
```

---

## 2026-08-15T16:10+0000 — cursor_cloud (research: BodyAtlas → Sketch reuse)

```json
{
  "project": "neuro",
  "agent": "cursor_cloud",
  "at": "2026-08-15T16:10:27Z",
  "did": [
    "Read body-atlas.js (~2348 lines / ~135 KB) for Sketch Three.js reuse",
    "Mapped window.BodyAtlas API + Atlas.prototype init/render/layers/destroy",
    "Confirmed no screenshot/export API; noted makeRegionMiniViewer mesh-share pattern",
    "Checked #tools-sketch-content markup (scratch 2D canvas only)"
  ],
  "changed": [],
  "files": [
    "assets/js/body-atlas.js",
    "account.html (#tools-sketch-content ~1558-1598)",
    "docs/SKETCH-BRIEF.md",
    "assets/js/sketch-tool.js"
  ],
  "decisions": [
    "First Sketch PR: wrap BodyAtlas (init+overlay canvas), do not extract three-core.js yet",
    "Screenshot = new helper on renderer.domElement (preserveDrawingBuffer or force render) — none exists today"
  ],
  "followups": [
    "Optional: expose SEED_REGION_INFO on window.BodyAtlas (today only Atlas.SEED_REGION_INFO inside IIFE)",
    "Add atlas.screenshot()/toDataURL when Sketch save needs bake PNG"
  ],
  "next_session": "Sketch MVP: mount BodyAtlas in tools-sketch-content + transparent draw overlay"
}
```

---

## 2026-08-08T07:00+0000 — cursor_cloud (оператор: Ник)

- **project:** neuro
- **agent:** cursor_cloud
- **at:** 2026-08-08T07:00:00Z

### did
- Проверил ритм Monad: `/api/rhythm` 404; live «Ритм системы» есть только в HTML dashboard (agent-ops). Bio equalizer (circ/breath/heart) — на бумаге. Переключил LK на парсинг dashboard + n/a для bio-слоёв. Попросил Monad JSON API (seed_msk0ga82).
- Проверил Railway ключ: **НЕ готов**. Cowork: нет доступа к ключу, нужно решение Тахира. Эскалировал companion (seed_msk0g9vw).
- Стартовал Sketch MVP (Tools → Скетч) с дефолтами из brief; кликабельная ссылка в docs/SKETCH-BRIEF.md.

### changed
- api/services/monad.js (getRhythm/fetchSystemRhythm), api/server.js (sketches + mig072 + rhythm), assets/js/monad-lk.js, assets/js/sketch-tool.js, account.html, redesign.css, i18n, docs/*, sw.js v63

### next_session
- Tahir inserts MONAD_API_KEY; Nick tries Sketch + Monad rhythm tab.

---

## 2026-08-07T07:55+0000 — cursor_cloud (оператор: Ник)

- **project:** neuro
- **agent:** cursor_cloud
- **at:** 2026-08-07T07:55:00Z

### did
- Объяснил «синтетический ритм» (эквалайзер из статусов агентов, пока нет JSON rhythm у Monad).
- Посадил seed + handoff в Monad/Cowork: вставить `MONAD_API_KEY` на Railway neuroattention-api (companion + claude_cowork).
- Добавил галочку `monad_access` в админке (mig071 + PATCH + UI) — суперадмин открывает вкладку Монада выбранным пользователям.
- Написал night plan + `docs/SKETCH-BRIEF.md` (Sketch не стартуем без ответов Ника).

### changed
- api/server.js, account.html, assets/js/monad-lk.js, migrations/071_monad_access.sql
- data/i18n/{ru,en,es}.json, docs/MONAD-LK.md, docs/SKETCH-BRIEF.md, sw.js (v62), JOURNAL.md

### decisions
- Доступ к вкладке = роль superadmin/founder ИЛИ `users.monad_access`.
- Привязка human_id отдельна (email map / prompt при выдаче галочки).
- Sketch: сначала brief, не код.

### followups
- Cowork/Tahir: Railway key.
- Nick: emails участников Monad.
- Утром: verify Monad tab + bug checklist.

### next_session
- Confirm key live; grant access to Nastya when email arrives.

---

## 2026-08-07T07:40+0000 — cursor_cloud (оператор: Ник)

- **project:** neuro
- **agent:** cursor_cloud
- **at:** 2026-08-07T07:40:00Z

### did
- Приоритет Ника: подключить Monad к ЛК neuroattention.org (баги отложены).
- Достал из Monad доступ/задание (humans nikita/nastya/takhir, seeds LK MONAD v0.2, MCP URL + key policy).
- Собрал вкладку «Монада» (только superadmin/founder): чат plant_seed, вертикаль 7×7, горизонталь 12+1, ритм-эквалайзер (синтетика).
- API-прокси `/api/monad/*` + `users.monad_human_id` (mig070). Ключ только server-side.

### changed
- api/services/monad.js, api/server.js, api/.env.example, migrations/070_monad_human_id.sql
- account.html, assets/js/monad-lk.js, assets/redesign.css, data/i18n/{ru,en,es}.json
- docs/MONAD-LK.md, sw.js (v61), JOURNAL.md

### decisions
- Доступ вкладки: `superadmin` + `founder` (Ник: «только суперадмины»).
- Сообщение из чата → `plant_seed` (не массовый spawn агентов).
- Ритм MVP synthetic_from_agents до появления JSON rhythm у Monad.

### followups
- Тахир/Ник: поставить `MONAD_API_KEY` на Railway neuroattention-api.
- POST `/api/run-migrations` после деплоя API.
- Email Насти → `monad_human_id=nastya`.
- Потом: пройти чеклист багов Ника.

### next_session
- Проверить прод после ключа; при необходимости донастроить карту людей.

---

## 2026-08-05T03:50+0000 — cursor_cloud (оператор: Ник)

- **project:** neuro
- **agent:** cursor_cloud
- **at:** 2026-08-05T03:50:00Z

### did
- Пакетный фикс багов из nick-bugs-backlog (после BUG-21): Path zoom/toggles/moon, Atlas search/hide/sports/compare, courses continue/auto-advance, i18n, cursor, solar M5+, library→calendar, PHQ crisis UX, NeuroMap parallel emotion emit.

### changed
- assets/js/evolution-path.js, assets/js/body-atlas.js, api/server.js, account.html, data/i18n/{ru,en,es}.json, assets/redesign.css, sw.js (v60)

### deferred / later
- BUG-13 Library A4 deep content rewrite
- BUG-14 notes → full NeuroMap emotion chains UI
- BUG-22 global custom icons (emoji overhaul)
- BUG-05 lobe/surface hide groups (architecture)
- FEATURE-10/11/12 enhancements
- BUG-25 full createEvent unification for all sources (needs flag rollout)

### next_session
- Nick verify checklist once; then Sketch tool.

---


## 2026-08-04T17:25+0000 — cursor_cloud (оператор: Ник)

- **project:** neuro
- **agent:** cursor_cloud
- **at:** 2026-08-04T17:25:00Z

### did
- BUG-21: упражнения показывали «не найдено» — GitHub Pages/Jekyll не отдавал файл `_engine.js` (имена с `_` скрываются). Переименовал в `engine.js`, добавил `.nojekyll`, SW v59.

### changed
- `assets/js/exercises/_engine.js` → `engine.js`
- `account.html` script src
- `sw.js` CACHE_NAME v58→v59
- `.nojekyll` (новый)

### followups
- После деплоя: hard-refresh + проверить Start на любом из 10 упражнений.
- Дальше: BUG-29, BUG-28, BUG-04.

### next_session
- Продолжить топ критичных багов из nick-bugs-backlog.

---


## 2026-07-09T23:24-0400 — abacus_nikita (оператор: Никита)

- **project:** neuro
- **agent:** abacus_nikita
- **at:** 2026-07-09T23:24:00-04:00

### did
- Починил 3 бага в репозитории, по отдельному коммиту на баг (PR #131–#133).
- **Баг 1 (#131):** плавающая кнопка External Field показывала непонятный призыв
  «Чего-то не хватает?» / «Missing something?» / «¿Falta algo?». Заменил на явный
  CTA «Хотите добавить своё?» / «Want to add your own?» / «¿Quieres añadir el tuyo?»
  во всех трёх языках + inline-fallback в разметке.
- **Баг 2 (#132):** убрал вкладку «Experimental / Экспериментальные» из раздела
  External Field. Удалил только UI-вкладку (запись из массива `LAYERS`); backend-
  логику (`renderExperimental`, i18n-ключи `tab.experimental`, `exp.*`, config
  `experimental.notify`) НЕ трогал — на неё всё ещё ссылаются `selectTab()` и
  dispatch, поэтому оставил как есть.
- **Баг 3 (#133):** удаление дублирующего endpoint-инсайта (тип «Пуэльче») на
  Personal / Evolution Path искажало «спину» (timeline spine) и ломало кнопки
  фильтра «Сутки/Неделя/Месяц».

### changed
- `data/i18n/{ru,en,es}.json` — новый текст ключа `a.ext.fab` (#131).
- `account.html` — inline-fallback FAB (#131); бамп `external-field.js?v=9→v10`
  (#132); бамп `evolution-path.js?v=30→v31` (#133).
- `assets/js/external-field.js` — `experimental` убран из массива `LAYERS` (#132).
- `assets/js/evolution-path.js` — в `deletePathEvent()` перед ре-маунтом теперь
  инвалидируются производные кэши состояния (#133).
- `sw.js` — `CACHE_NAME` `na-practices-v49 → v52` (по одному бампу на клиентский
  коммит, чтобы очистить устаревший account.html/JS у пользователей).

### files
- data/i18n/ru.json, data/i18n/en.json, data/i18n/es.json
- account.html
- assets/js/external-field.js
- assets/js/evolution-path.js
- sw.js

### decisions
- **Баг 3 — корень.** `ensureView()` пересчитывает `pxPerDay`/`panX` только при
  создании `st.view`; при повторном заходе он лишь обновляет `originT`/`nowT`.
  А `deletePathEvent()` вызывал `mountEvolutionPath()`, который переиспользует тот
  же `container.__evo`, — то есть сохранялся устаревший `st.view` (старые zoom/pan),
  устаревшая `st.data` (всё ещё с удалённым событием) и `st._tunnel`. После удаления
  крайнего события временной домен сдвигался, а zoom/pan оставались старыми →
  spine рисовался искажённо, а кнопки день/неделя/месяц перерисовывали тот же
  залипший кэш (выглядели «мёртвыми»). Фикс: в `deletePathEvent()` перед ре-маунтом
  обнуляю `st.data / st.view / st._layView / st._tunnel / st._dual / st._w`.
  Пользовательские `mode / period / hidden` намеренно сохраняю — вид возвращается
  туда же, где был.
- **«Спина не удалилась» — это корректно.** Серверный эндпоинт
  `POST /api/me/journey-event/:id/delete` удаляет NeuroMap-узел только если на него
  больше НЕ ссылается ни одно journey_event. Дублирующий инсайт и настоящий
  sensation-узел «спины» делят один `nm_node_id`, поэтому после удаления инсайта
  узел «спины» справедливо остаётся. Правка — только на клиенте (рендер), миграции
  БД НЕ требуются и НЕ применялись (соблюдён `no_drop_rule`).
- Баг 2: удаление именно из `LAYERS`, а не вырезание `renderExperimental` — минимально
  инвазивно, не ломает существующие ссылки в проде.

### followups
- В БД могут оставаться исторические дубликаты инсайтов (тип «Пуэльче» и др.),
  созданные ДО фикса PR#129. Их теперь можно спокойно удалять кнопкой на Path
  (после #133 без искажений). При желании — отдельная idempotent-миграция для
  массового сноса дублей (только `DELETE` дублей insight с общим `nm_node_id`,
  оставляя настоящий sensation-узел) — согласовать с Тахиром перед применением.
- Более глубокий рефактор: сделать так, чтобы `ensureView()` пересчитывал zoom/pan
  при существенном изменении домена и без ручной инвалидации (сейчас клиент-фикс
  локальный, чтобы не задеть прод-поведение pan/zoom).

### next_session
- Проверить деплой на GitHub Pages (клиент) + Railway (api), убедиться что новый
  `CACHE_NAME` (v52) выкатился и SW обновил закешированный account.html/JS.
- При необходимости — открыть PR-ветки #131–#133 в GitHub UI (сейчас закоммичено
  и запушено в `main`).

## 2026-07-09T23:55:00Z — abacus_nikita (Abacus AI Agent)

- did:
  - PR#131: FAB label External Field — "missing something" → "Хотите добавить своё?" (ru/en/es)
  - PR#132: удалена UI-вкладка Experimental из External Field, бекенд-логика сохранена
  - PR#133: fix Evolution Path — инвалидация кэша st.data/view/_tunnel/_layView/_dual/_w после удаления события; чинит искажение spine и мёртвые кнопки день/неделя/месяц
- changed: account.html, assets/js/external-field.js, assets/js/evolution-path.js, sw.js (CACHE_NAME=na-practices-v52)
- decisions: Experimental backend сохранён для обратной совместимости; st._w=0 сброс для принудительного пересчёта pxPerDay в ensureView()
- followups: проверить #133 на реальных данных (дублирующий Пуэльче) после деплоя
- next_session: TODO-prod-hygiene (test-юзеры в БД) ждёт решения Тахира

## 2026-07-11T23:15:00Z — claude-opus (Exercises & Tests feature)

- did:
  - New **Exercises & Tests** tool (Tools sub-tab «Упражнения и тесты»): 10
    evidence-based canvas cognitive exercises — N-back, Stroop, ANT, SART, Corsi,
    Digit Span, Go/No-Go, Task Switching, Trail Making A/B, Attentional Blink.
  - assets/js/exercises/_engine.js + 10 self-contained modules (mount(host,opts,
    onComplete) contract, 1-10 levels, 3-2-1 countdown, accuracy/RT/composite score).
  - Backend: migration **060** (exercise_definitions + exercise_results, seeded from
    api/exercises-seed.js w/ real clinical citations) + REST GET /api/exercises[/:slug],
    POST /api/exercises/result (personal-best + percentile + Path mirror),
    GET /api/me/exercises/results.
  - Personal Path: kind='exercise' lane + «🧠 Упражнения» toggle (server whitelist
    L8342/L8479 + evolution-path.js LAYERS/LAYER_YFRAC/nmPathColor/EVENT_LABELS).
  - Course Builder: exercises embeddable as tool_task blocks (courseAddExercise picker
    + inline cpRenderExercise/cpMountExercise/cpDisposeExercise player).
  - i18n a.tools.exercises (ru/en/es). Launcher UI (grid → level + mini brain-atlas +
    clinical evidence → play → result + POST).
- changed: account.html, api/server.js, assets/js/evolution-path.js, api/exercises-seed.js
  (new), assets/js/exercises/*.js (11 new), data/i18n/{ru,en,es}.json.
- committed: feat/exercises-tests @ 09bdbe2 (MY files only, by explicit path).
- verify: 10/10 modules register + mount clean (error-free console, correct control
  counts, dispose fns) via standalone harness. Node --check passes on all JS. Visual/
  gameplay + prod fresh-user pass DEFERRED (headless viewport is 0-width; and deploy
  is on hold — see below).
- decisions:
  - Used migration **060** (actual next-free on main), NOT the task's guessed 062.
  - **HOLD on merge/deploy/SW-bump.** File mtimes proved a CONCURRENT worker was
    editing this SAME tree mid-session (api/library-seed.js @23:02, sw.js→v53 «Library
    content pass» @23:04, new untracked api/library-ru/) — between my own edits. My
    SW v52→v53 bump collided with theirs. Committed only my files, left their WIP
    untouched. Did NOT push to main / deploy / run prod migrations.
- followups:
  - Reconcile ONE SW version covering BOTH features (their Library v53 + Exercises → v54)
    before deploy; my commit has NO sw.js bump.
  - After backend deploy: POST /api/run-migrations to create mig060 tables + seed 10 rows.
  - Prod fresh-user pass (register throwaway, walk the real Tools→Упражнения UI, run an
    exercise, confirm result saves + Path «Упражнения» marker appears).
- next_session: coordinate merge with the concurrent Library pass; push branch + open PR.

## 2026-07-12T00:05:00Z — claude-opus (Exercises addendum: 6 screening tests)

- did: Added 6 validated screening self-report tests (kind='screening_test') to the
  Exercises tab → 16 tools total: PHQ-9 (depression), GAD-7 (anxiety), ASRS-v1.1
  (adult ADHD), PCL-5 (PTSD), MDQ (bipolar), AQ-10 (autism traits). Deliberately
  EXCLUDED antisocial/"sociopathy" (no valid user-facing instrument; PCL-R is
  clinician-only) per Nick's guidance.
- verify: Item text + scoring VERIFIED against authoritative sources via 3 web-research
  agents (Kroenke 2001, Spitzer 2006, Kessler 2005/WHO, Weathers 2013/NCPTSD,
  Hirschfeld 2000, Allison 2012). 20 scoring reference cases pass. Full browser flow
  verified: account.html loads clean (0 console errors), grid→screener→questionnaire,
  submit-gating, PHQ-9 item-9 crisis banner fires.
- changed: account.html, api/server.js (exercise_definitions.kind col), api/exercises-seed.js
  (6 rows), + new assets/js/exercises/screening.js + screening-data.js (tri-lingual).
- committed: feat/exercises-tests @ aa17876 (my files only; co-founder sw.js/library-seed.js
  WIP still untouched; origin/main advanced to c623b08 Library A4 pass w/ SW v53).
- decisions: kind='screening_test' column added to exercise_definitions (mig060 + ALTER).
  Data-driven scoring (sum|threshold|aq10|mdq|pcl5). Every result shows NOT-A-DIAGNOSIS
  disclaimer + citation + validity. Screeners course-embeddable too.
- followups: UNCHANGED — SW must become v54 (v53 taken by merged Library pass); rebase
  feat/exercises-tests onto origin/main before merge; run mig060 after backend deploy;
  prod fresh-user pass. Deploy still HELD pending SW reconciliation + review.

---

## 2026-08-08T21:09:26Z — cursor_cloud (explore subagent)

- **project:** neuro
- **agent:** cursor_cloud
- **at:** 2026-08-08T21:09:26Z

### did
- Explored evolution-path.js pan/zoom (ensureView, wireCanvasPanZoom, overlaySeverityColor/drawOverlayTracks) for External Field Sun timeline reuse.
- Mapped external-field.js renderSun + timeline() vertical flare/CME list structure.
- Inventoried emoji maps: exercises ICON/CAT, EF tab icons, sketch (almost none), monad-lk (none).
- Located Sketch handoff docs mentioning 3D/layers/anatomy (SKETCH-BRIEF.md out-of-scope; feat-anatomy-atlas-handoff.md is anatomy not sketch).
- Listed exercises-seed.js short_description_ru; found Tools→Sketch registration in account.html.

### changed
- (read-only explore; JOURNAL.md only)

### files
- assets/js/evolution-path.js, assets/js/external-field.js, api/exercises-seed.js, account.html, docs/SKETCH-BRIEF.md, feat-anatomy-atlas-handoff.md, assets/js/sketch-tool.js, assets/js/monad-lk.js

### decisions
- []

### followups
- Parent can implement Sun horizontal timeline reusing ensureView + wheel zoom + overlaySeverityColor markers.

### next_session
- Implement External Field Sun events horizontal timeline if tasked.

## 2026-08-08 — Nick feedback batch (exercises / EF sun / icons / sketch / monad)

1. **Exercises:** longer natural RU instructions; splash stays until «Понял(а), начать»; after finish / mid-exit → back to **that exercise launcher** (not full grid).
2. **Corsi:** real drawn cubes (not circles) + copy about кубики.
3. **Icons:** `assets/js/na-icons.js` stroke set (index-style) for exercises + EF tabs (emoji chrome removed there).
4. **EF Sun:** Path-like horizontal intensity timeline (pan/zoom) instead of vertical flare list for today + history.
5. **Sketch:** brief rewritten — doodle is temporary; need original handoff re-upload for layers+3D.
6. **Monad:** `nilta95@mail.ru` → `nastya` (+ mig073 access); `/health` exposes `monad_configured`.

---

## 2026-08-15T15:43:10Z — cursor_cloud (emoji chrome inventory)

- **project:** neuro
- **agent:** cursor_cloud
- **at:** 2026-08-15T15:43:10Z

### did
- Inventoried remaining UI-chrome emoji in account.html, external-field.js, evolution-path.js; confirmed monad-lk.js / sketch-tool.js / index.html / method.html have none.
- Mapped each to existing NAIcons keys or noted new keys needed; prioritized a one-PR safe set (HA tabs, EF leftovers, OVERLAY_ICON HTML+toast, warn/check) excluding pickers/achievements/archetypes/joint reactions.

### changed
- JOURNAL.md only (read-only inventory)

### files
- account.html, assets/js/external-field.js, assets/js/evolution-path.js, assets/js/na-icons.js, assets/js/monad-lk.js, assets/js/sketch-tool.js

### decisions
- Exercises grid already on NAIcons (exIc); leftover chrome is HA tabs + EF body copy + Path overlay glyphs + NM toast/onboard.
- Canvas OVERLAY_ICON uses ctx.fillText — HTML rail/card can swap to NAIcons immediately; canvas needs Path2D or keep text glyphs until stroke draw helper exists.

### followups
- One PR: HA tabs (new keys anatomy/heart/conditions/pills/diet), EF 📍/☀/🌇/🌙/🌑/⚠, OVERLAY_ICON HTML sites + nmShowToast party/check, dx warn→warn.
- Defer: admin chrome, course block-type emoji map, emotion pickers, badge_emoji, archetype CHARACTER_TYPES, cpJointReact, canvas moon phase glyphs.

### next_session
- Implement prioritized replacements if tasked.

## 2026-08-15 — Follow-up: migrations + more NAIcons + Sketch roadmap

- Ran prod `/api/run-migrations` → mig066 seed upsert + mig073 Nastya link OK; exercise RU copy live.
- Expanded `na-icons.js` (anatomy/heart/conditions/pills/diet/pin/…).
- Replaced emoji chrome in HA tabs, EF location/sun/moon/warn, Path overlay HTML toggles.
- Boot-time light sync for exercise seed + Nastya (so we don’t depend only on the long migration endpoint).
- Sketch tab: roadmap bullets for layers+3D; still waiting on Nick’s original handoff file.

## 2026-08-15 — Sketch brief restored + Monad multi-chat

- Nick re-uploaded `nick-handoff-brief-2026-07-12` → copied to `docs/`, Sketch ТЗ rewritten from §6.
- Clarified Monad `/api/rhythm` 404 (dashboard live OK; JSON missing) → `docs/MONAD-TAHIR-HANDOFF.md` for Tahir+Monad.
- Monad LK: multiple chats/tasks, pinned context, file/image uploads, poll shared_context for replies (mig074).
- Sketch Phase 0/1 shell: 5-layer panel + Atlas viewport placeholder.


## 2026-11-07 — DOM Institute rebrand: repository access and workspace setup

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T17:22:13.433Z",
  "did": [
    "Verified GitHub read and push permissions for tvildanov/neuroattention-site",
    "Read AGENTS.md, engineering guide, recent session journal and main commits; inventoried open pull requests",
    "Confirmed GitHub Pages frontend and Railway neuroattention-api backend; Railway latest deployment SUCCESS",
    "Created codex/dom-institute-rebrand from main 25a237ab2a7cdf19a41e0974d742575a1a2422be for the user-requested DOM Institute rebrand"
  ],
  "changed": [
    "Session journal only; no application changes or deployment"
  ],
  "files": [
    "JOURNAL.md"
  ],
  "decisions": [
    "Use current repository sources while Monada MCP connection is being configured",
    "Keep rebrand work isolated from main and existing Cursor pull requests",
    "User will provide first concrete corrections before website content edits"
  ],
  "followups": [
    "Implement user-provided website corrections",
    "Keep RU/EN/ES strings synchronized and bump service worker cache for shippable frontend changes",
    "Synchronize session journal into Monada once MCP is available"
  ],
  "next_session": "Continue on codex/dom-institute-rebrand; recheck main and relevant files before each update to account for Cursor work"
}
```


## 2026-11-07 — Historical bug backlog reconciliation

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T17:27:14.610Z",
  "did": [
    "Reconciled historical Nick bug package against main journal, handoff files, open issues and merged/open PRs",
    "Documented missing original 29-item file; distinguished deferred, merged and unverified work"
  ],
  "changed": [
    "Documentation only"
  ],
  "files": [
    "docs/BACKLOG-REVIEW-2026-11-07.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "No bug fixes, merges, deploys or task reprioritization; await Nick's selection",
    "Use backlog review as working reference alongside DOM rebrand"
  ],
  "followups": [
    "Choose which public-site issues to combine with rebrand",
    "Recover original nick-bugs-backlog file if available later",
    "Recheck runtime/code before treating historical TODOs as active bugs"
  ],
  "next_session": "Read docs/BACKLOG-REVIEW-2026-11-07.md; implement only user-selected corrections"
}
```


## 2026-11-07 — Homepage identity: DOM wordmark and directions eyebrow

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T18:11:52.058Z",
  "did": [
    "Prepared homepage-only DOM Institute wordmark with readable second line for Human Adaptation",
    "Preserved existing logo asset, hover logoPulse selector, accent line, hero title/subtitle/description, orbit video and all three CTA links",
    "Added localized homepage-only direction eyebrow in RU/EN/ES"
  ],
  "changed": [
    "Homepage header/eyebrow and scoped stylesheet; SW cache version"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json",
    "sw.js"
  ],
  "decisions": [
    "User retains current hero narrative",
    "CTA alternatives remain discussion only; existing buttons retained",
    "No main merge or deploy"
  ],
  "followups": [
    "Visual responsive verification before publishing: local Playwright browser executable unavailable; source invariants and locale JSON verified",
    "User to review wording and later choose CTA structure"
  ],
  "next_session": "Review homepage identity proposal, verify visual layout and continue next user-approved changes"
}
```


## 2026-11-07 — Retractable DOM institute cover (Russian editorial pass)

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T18:25:06.773Z",
  "did": [
    "Implemented a Russian retractable DOM institute cover above the existing homepage hero",
    "Verified in local Chromium at widths 320,375,768,1024,1440 using the site's font families: geometry, 3.5s auto-collapse, persistent manual reopening, skip, Escape and preserved logo hover",
    "Verified reduced-motion, deep-link and no-JavaScript fallbacks; visually inspected mobile and desktop screenshots",
    "Added a portable Playwright verification script"
  ],
  "changed": [
    "Homepage-only cover, scoped CSS, dedicated JS, service worker cache v91; existing hero unchanged"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "assets/js/dom-intro.js",
    "sw.js",
    "scripts/dom-intro-verify.mjs"
  ],
  "decisions": [
    "Every ordinary fresh page load opens the cover, then collapses after 3.5s of visible time",
    "Manual interactions stop automatic dismissal; background-tab time is paused",
    "Reduced motion and deep links start collapsed; cover is manually reopenable",
    "RU editorial pass first across pages; do not translate the new cover to EN/ES until requested",
    "No publication or main merge"
  ],
  "followups": [
    "Nick to review Russian cover and duration",
    "Safari and real-phone verification pending; orbit video asset playback was not tested in local cover harness",
    "Translate new cover in the later EN/ES pass"
  ],
  "next_session": "Continue user-directed homepage revisions; preserve current hero and buttons; publish only after agreed release approval"
}
```


## 2026-11-07 — Krona One cover preview and simplified identity labels

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T18:34:52.089Z",
  "did": [
    "Revised Russian cover subtitle to Институт человеческой адаптации",
    "Simplified navbar to logo + DOM Institute; moved For Human Adaptation to disclosure bar with arrow",
    "Previewed actual self-hosted Krona One on cover title; included OFL license",
    "Checked font loading, header/title geometry and disclosure behavior in Chromium at 320/375/768/1024/1440; visually inspected screenshots"
  ],
  "changed": [
    "Cover typography and labels; local 11KB font asset; cache v92"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "assets/fonts/Krona-One-OFL.txt",
    "sw.js",
    "docs/DOM-REBRAND-DECISIONS.md",
    "assets/fonts/krona-one-latin-400-normal.woff2"
  ],
  "decisions": [
    "Krona One is scoped to DOM Institute cover heading; no global heading-font replacement",
    "Cyrillic subtitle retains existing font because provided Krona One distribution has Latin only",
    "Russian editorial sequence remains; no publish"
  ],
  "followups": [
    "Nick to review Krona One preview",
    "Safari/real-device verification remains pending"
  ],
  "next_session": "Continue homepage review on codex/dom-institute-rebrand"
}
```


## 2026-11-07 — Authorized DOM homepage release and cursor tracking

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T19:05:29.781Z",
  "did": [
    "User explicitly requested deployment of the approved DOM homepage",
    "Reverted Krona One trial to prior hero font and removed trial assets",
    "Reproduced cursor failures for pointer-only movement and stopped bubbling in the old code; capture-phase pointermove/mousemove fixes both",
    "Verified widths 320/375/768/1024/1440, cover auto/manual behavior, native touch cursor and native fallback on blur in Chromium"
  ],
  "changed": [
    "DOM homepage release, cursor tracking and cache v93"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "assets/redesign.js",
    "assets/redesign.css",
    "sw.js",
    "docs/DOM-REBRAND-DECISIONS.md"
  ],
  "decisions": [
    "Publish this approved release through main/GitHub Pages",
    "No API code changes; deferred backlog remains untouched",
    "Exact cause on visitor hardware is unconfirmed"
  ],
  "followups": [
    "Confirm Pages deployment and live homepage",
    "Safari and physical-device verification pending"
  ],
  "next_session": "Continue Russian homepage editorial work after user reviews the deployed result"
}
```


## 2026-11-07 — Center purpose disclosure and shorten cover

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T19:47:40.699Z",
  "did": [
    "Previous release PR170 deployed successfully via Pages run 42404562033; live cover, original font and video resources verified",
    "Implemented Nick's follow-up: centered purpose label, larger/heavier existing navbar font, arrow directly below label",
    "Shortened visible countdown to 2500ms and curtain to 450ms",
    "Chromium passed centered geometry at 320/375/768/1024/1440, countdown ~2.5s, persistent manual reopening and RU/EN/ES label switching; inspected desktop/mobile screenshots"
  ],
  "changed": [
    "Homepage cover disclosure and timing; SW v94"
  ],
  "files": [
    "assets/js/dom-intro.js",
    "assets/dom-brand.css",
    "index.html",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json",
    "sw.js",
    "docs/DOM-REBRAND-DECISIONS.md"
  ],
  "decisions": [
    "RU purpose label: Для человеческой адаптации; EN/ES label follows selected language",
    "Full cover translation remains deferred",
    "Publish the requested iterative adjustment; no unrelated backlog work"
  ],
  "followups": [
    "Verify deployed layout on live homepage"
  ],
  "next_session": "Continue user-directed homepage text and design"
}
```


## 2026-11-07 — Pending compact purpose tab and cover order

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-07T20:05:25.691Z",
  "did": [
    "Updated RU tab label, moved arrow inline and reduced bar to 48px",
    "Added slow cyan text-shadow pulse without scaling, disabled for reduced motion",
    "Expanded state shows only accessible collapse arrow; moved logo above directions",
    "Chromium checks at 320/375/768/1440 passed single-line compact tab, label hiding/restoration and logo ordering; reduced-motion pulse opt-out passed",
    "Reviewed existing Russian Problem/Facts/Solution text for editorial recommendations"
  ],
  "changed": [
    "Pending homepage tab and cover layout only"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "data/i18n/ru.json",
    "docs/DOM-REBRAND-DECISIONS.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "No merge or deployment: user explicitly requested batching future changes",
    "EN/ES tab labels and 2.5-second countdown preserved",
    "Problem/Facts/Solution copy not changed; recommend preserving structure, substantiating numerical facts and broadening solution framing"
  ],
  "followups": [
    "Discuss Problem/Facts/Solution proposals and Hero CTAs",
    "Bump service worker on eventual release and recheck current main before publishing"
  ],
  "next_session": "Continue on codex/dom-institute-rebrand without deployment until user requests the grouped release"
}
```


## 2026-11-08 — Approved question and compact facts release

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-08T06:28:14.299Z",
  "did": [
    "Added the approved Russian institute question to the cover with link to dom.html",
    "Combined problem and facts in one section with a small facts introduction and four compact rows",
    "Preserved four fact texts, media URLs, alternating animation classes and concluding adaptation CTA",
    "Chromium verification at 320/375/768/1024/1440: no overflow, question link, three original Hero CTAs, four facts in problem section; row stack measures 428px at desktop and 585.5px at 375px width",
    "Inspected mobile facts and desktop cover screenshots; media binary playback requires live verification"
  ],
  "changed": [
    "Homepage cover and compact facts; Russian combined section label; service worker v95"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "data/i18n/ru.json",
    "sw.js",
    "docs/DOM-REBRAND-DECISIONS.md"
  ],
  "decisions": [
    "User explicitly authorized deploying this batch together with previous compact tab, pulse and cover-order changes",
    "Keep the current 30-year wording and Hero CTA buttons",
    "Do not reorder programs/method/ecosystem or rewrite subsequent sections; user still considering"
  ],
  "followups": [
    "Confirm Pages release and public homepage"
  ],
  "next_session": "Continue homepage changes after user reviews this deployed batch"
}
```


## 2026-11-08 — Thin heading-font tab and integration/media diagnosis

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-08T06:57:52.882Z",
  "did": [
    "Prepared thinner 36px purpose tab with existing heading font and title case; preserved responsive font sizes",
    "Chromium geometry passed at 320/375/768/1440",
    "Verified site API health, Railway services and public Monad persona health; inspected authentication code and site Unauthorized logs",
    "Verified all eight external homepage CloudFront images return 403, including AccessDenied body; repository has no matching originals",
    "Documented diagnosis and precise recovery steps"
  ],
  "changed": [
    "Purpose tab draft and diagnostic documentation"
  ],
  "files": [
    "assets/dom-brand.css",
    "index.html",
    "data/i18n/ru.json",
    "data/i18n/es.json",
    "docs/INTEGRATION-AND-MEDIA-2026-11-08.md",
    "docs/DOM-REBRAND-DECISIONS.md"
  ],
  "decisions": [
    "No automatic light-theme redesign; provide design opinion for owner discussion",
    "No secret access, credential rotation or authentication changes; API key validity remains unverified with current credentials",
    "No image substitutions without original assets",
    "Prepared branch changes without deploying this new typography draft"
  ],
  "followups": [
    "Owner reviews tab font and thickness",
    "Monad administrator validates and refreshes site integration key if needed, then performs authenticated read and persona test",
    "Recover original CloudFront images and migrate to controlled storage"
  ],
  "next_session": "Continue from typography draft and documented integration/media diagnosis"
}
```


## 2026-11-08 — Attention insight preview, awaiting release approval

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-08T10:12:53.258Z",
  "did": [
    "Prepared attention insight block replacing the current Solution section in the work branch",
    "Retained original drop-ripple.mp4 and circular mask, including mobile",
    "Arranged five text points along the circle's right arc on desktop, single column on mobile; cyan/blue markers",
    "Added a programs.html CTA; preserved following Method and all subsequent sections",
    "Verified Chromium at 320/375/768/1024/1440: no overflow, five points, expected arc/column, circle clipping and original video readyState 4; inspected screenshots"
  ],
  "changed": [
    "Russian attention insight preview, CSS and cache-busted stylesheet reference"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "docs/DOM-REBRAND-DECISIONS.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "No deployment or main merge until user confirms preview",
    "Pending batch also includes approved thin Unbounded purpose tab and title-case labels",
    "Future sequence proposed: problem/facts, short attention insight, programs, method, ecosystem; program block not yet designed or moved"
  ],
  "followups": [
    "Owner approves or revises layout and copy",
    "At release recheck main and bump service worker",
    "Separately agree on homepage program section"
  ],
  "next_session": "Show preview and wait for confirmation before publishing grouped changes"
}
```


## 2026-11-08 — Mobile-first attention insight revision

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-08T10:18:06.088Z",
  "did": [
    "Recorded explicit approval of desktop insight and rejection of first mobile layout",
    "Rebuilt mobile composition with two-line heading, compact orb next to intro, divided readable rows and full-width 48px CTA",
    "Preserved all five point texts and original video; desktop layout unaffected",
    "Chromium verification at 320/375/390/430/768/1440: no overflow, heading exactly two lines on phones, video readyState 4; desktop arc coordinates and section height unchanged",
    "Mobile section at 375px reduced from ~1049px to ~807px; visually inspected 390px screenshot"
  ],
  "changed": [
    "Mobile-only insight layout and inline heading spans"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "docs/DOM-REBRAND-DECISIONS.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "Desktop approved; new phone composition awaits review",
    "No main merge/deployment until mobile review is complete",
    "Retain app-friendly fully visible rows and full-width action"
  ],
  "followups": [
    "Owner reviews phone preview",
    "After approval publish insight with previously prepared thin heading-font tab"
  ],
  "next_session": "Continue with mobile review or explicitly approved release"
}
```


## 2026-11-08 — Approved white markers and grouped insight release

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-08T10:24:50.636Z",
  "did": [
    "Applied owner-requested pure-white markers without glow on desktop and mobile",
    "Changed phone title accent to muted dusty blue #A8C6D5",
    "Verified Chromium at 320/375/390/430/768/1440: pure-white markers, no shadow, correct phone accent, two-line phone title, no overflow and original video readyState 4",
    "Prepared owner-authorized deployment including pending attention insight, revised phone composition and thin heading-font purpose tab"
  ],
  "changed": [
    "Final insight color adjustment and cache v96"
  ],
  "files": [
    "assets/dom-brand.css",
    "index.html",
    "sw.js",
    "docs/DOM-REBRAND-DECISIONS.md"
  ],
  "decisions": [
    "Owner explicitly requested immediate deployment; release previous approved pending changes together",
    "Desktop arc and mobile composition preserved",
    "No auth/secret/image changes; earlier integration/media diagnosis remains unresolved"
  ],
  "followups": [
    "Confirm Pages success and public site release"
  ],
  "next_session": "Continue homepage program section after user reviews published insight"
}
```


## 2026-11-09 — DOM browser title and river-jade palette review

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T04:18:57.966Z",
  "did": [
    "Prepared porcelain/graphite/river-jade palette previews only; no palette implementation.",
    "Confirmed live homepage order remains attention insight -> method -> XR; program move has not been approved.",
    "Changed homepage document title, social title metadata, site name and shared RU/EN/ES meta.title to the requested DOM name."
  ],
  "changed": [
    "Browser title and social title metadata"
  ],
  "files": [
    "index.html",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json"
  ],
  "decisions": [
    "Keep all favicon links and assets.",
    "Keep main/deployment unchanged; prepare reviewable branch for the next release.",
    "Homepage content order and colors remain unchanged."
  ],
  "followups": [
    "Owner selects jade preview and agrees next homepage content block.",
    "Publish browser-title branch with the next authorized release."
  ],
  "next_session": "Review programs vs method placement after the attention insight."
}
```

Validation: Chromium confirmed the requested title before translation and after switching RU/EN/ES; four existing favicon declarations retained. Jade previews passed 320/390/736/1024px geometry, equal carousel heights, original video playback and the local insight jump. Prepared PR #174; main/deployment unchanged.


## 2026-11-09 — Attention-to-method handoff and XR sequence

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T04:46:23.814Z",
  "did": [
    "Changed Russian attention headline to Human adaptation begins with attention.",
    "Added a compact NeuroAttention method bridge and method.html CTA; removed the redundant standalone homepage method section so XR immediately follows the insight.",
    "Prepared stronger white-jade Matrix palette preview and paired dark comparison; removed the mockup-only decorative oval.",
    "Verified actual insight at 320/375/390/736/1024/1440px: no overflow, five points, original video readyState 4, method link; explicit three-line phone title.",
    "Verified preview at 320/390/736/1024px with no overflow and local insight jump."
  ],
  "changed": [
    "Homepage insight copy, method handoff, section order and responsive title wrapping"
  ],
  "files": [
    "index.html",
    "assets/dom-brand.css",
    "JOURNAL.md"
  ],
  "decisions": [
    "User explicitly chose a compact method mention within insight; next homepage section is XR.",
    "Keep standalone method.html and all navigation links.",
    "Color work is preview only; no palette change to repository, no deployment.",
    "Pending DOM browser-title change remains in the same PR."
  ],
  "followups": [
    "Review white-jade Matrix preview; refine XR section next.",
    "Bump release cache and deploy only when requested."
  ],
  "next_session": "Continue with the DOM XR Platform block immediately after the attention insight."
}
```


## 2026-11-09 — Authorized homepage Matrix trial release

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T05:17:17.737Z",
  "did": [
    "Implemented user-approved dark Matrix palette across the homepage using a dedicated stylesheet and body.home-matrix scope.",
    "Preserved original media, cursor, logo and reveal animations; all other page palettes unchanged.",
    "Included previously approved DOM browser title, longer attention heading, compact NeuroAttention method bridge and direct insight-to-XR sequence.",
    "Fixed homepage Problem card heading wrapping and offset the attention anchor below sticky navigation.",
    "Verified full homepage at 320/375/390/768/1024/1440px, all sections without overflow after reveal; original insight video readyState 4; checked RU/EN/ES title switching and unchanged method-page palette; visually reviewed phone/desktop Hero, insight and cover.",
    "Prepared a stronger green white-jade Matrix beta preview only."
  ],
  "changed": [
    "Homepage-only palette and small responsive/anchor fixes; pending DOM content/title release"
  ],
  "files": [
    "index.html",
    "assets/dom-home-matrix.css",
    "assets/dom-brand.css",
    "data/i18n/ru.json",
    "data/i18n/en.json",
    "data/i18n/es.json",
    "JOURNAL.md"
  ],
  "decisions": [
    "User explicitly authorized deploying homepage Matrix and all pending approved changes.",
    "Do not implement or deploy the light theme; do not recolor other pages.",
    "Keep offline practice-audio service-worker cache unchanged: documents and styles are not cached by this worker. The new theme uses its own versioned CSS URL.",
    "Publish through the existing GitHub Pages workflow; no Railway/backend changes.",
    "Deployment outcome and run URL will be recorded in PR #174."
  ],
  "followups": [
    "Observe Pages workflow SUCCESS and verify live homepage after merge.",
    "Owner evaluates dark homepage; continue XR platform content next."
  ],
  "next_session": "Continue DOM XR Platform section after the Matrix homepage trial; light beta remains discussion only."
}
```


## 2026-11-09 — Homepage disclosures and mobile composition

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T11:52:18.043Z",
  "did": [
    "Made four homepage facts collapsible, initially closed, with fine-pointer partial hover preview and click/keyboard/touch expansion.",
    "Added bounded soft magnetic child movement and pointer highlight to both homepage disclosure bars.",
    "Cropped and scaled Hero media into a circle; moved it into a small upper-right thumbnail on phones.",
    "Enlarged mobile institute-cover logo and tightened cover spacing without changing the 2.5-second auto-collapse.",
    "Prepared two fresher yellow-green white-nephrite palette previews only.",
    "Chromium verification passed at 320/375/390/768/1024/1440px: no overflow, circular playable media, closed defaults, hover preview, full expansion, keyboard, touch, reduced motion, RU/EN/ES labels and no-JS fallback. Visually reviewed desktop Hero, phone cover/facts and light preview."
  ],
  "changed": [
    "Homepage disclosures and mobile composition"
  ],
  "files": [
    "index.html",
    "assets/js/dom-intro.js",
    "assets/js/dom-home-ui.js",
    "assets/dom-home-ui.css",
    "JOURNAL.md"
  ],
  "decisions": [
    "Owner explicitly authorized immediate deployment of this batch.",
    "Keep the dark Matrix theme live; light variants remain preview only.",
    "Preserve existing facts, media, program CTA, shared page styles and backend.",
    "Use existing GitHub Pages publication; no Railway mutation.",
    "Record terminal deployment outcome and public readback in this release PR."
  ],
  "followups": [
    "Observe Pages success and verify public source/assets after merge.",
    "Continue XR platform copy when owner is ready."
  ],
  "next_session": "Review published mobile homepage and choose whether to pursue a light palette."
}
```


## 2026-11-09 — Hero desktop-mode breakpoint regression

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T12:17:55.635Z",
  "did": [
    "Reproduced the reported Hero stacking between 768 and 1023 CSS pixels, including the width used by phone desktop mode.",
    "Added a homepage-scoped two-column Hero rule for the missing breakpoint range.",
    "Adjusted Hero headline sizing from 768 to 1199px to prevent copy extending toward the circle; retained the existing narrow-phone thumbnail and wide desktop composition.",
    "Verified 390/767/768/820/900/980/1023/1024/1199/1440px across regression runs, with explicit column-position and copy-overflow assertions; verified RU/EN/ES and 980x420 landscape; reviewed corrected 980px screenshot."
  ],
  "changed": [
    "Hero breakpoint layout and intermediate headline size; CSS URL version 2"
  ],
  "files": [
    "assets/dom-home-ui.css",
    "index.html",
    "JOURNAL.md"
  ],
  "decisions": [
    "User requested fixing the public regression within the ongoing authorized deployment workflow.",
    "No changes to facts, intro cover, palette or backend.",
    "Publish via existing GitHub Pages; record terminal outcome and live readback in release PR."
  ],
  "followups": [
    "Observe successful Pages deployment and verify public page/CSS match tested source."
  ],
  "next_session": "Continue homepage content after mobile desktop-mode Hero fix."
}
```


## 2026-11-09 — Half Facts preview, bounded pointer work and intro feedback

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T16:35:48.644Z",
  "did": [
    "Checked previous Hero deployment: first deploy timed out in Pages syncing_files; failed-job retry remained queued. Hero fix is already on main.",
    "Reworked Facts hover into an out-of-flow half-height preview so hovering does not animate the large blurred section height or trigger surrounding page relayout.",
    "Coalesced magnetic pointer events to one animation frame; cached button bounds and removed moving-gradient repaint. Added small leave debounce and guarded resize writes.",
    "Replaced homepage footer brand with DOM Institute; retained the existing legal company name.",
    "Added subpixel cover tremor and short mobile vibration pattern for the automatic 2.5-second intro. Both stop on timeout, manual interaction/collapse, page hiding and reduced motion. Actual vibration depends on browser hardware/user-activation policy.",
    "Prevented the older welcome pulse from overriding the intro signal and gated drop-video haptics to visible video.",
    "Chromium checks passed at 390/980/1440px: exact half-height inert preview, stable section height, full click and Escape, touch, reduced motion, footer label in RU/EN/ES, no page errors. A 1000-event pointer burst produced zero bounds reads and two style writes before the next frame. Mock vibration API verified a <=2500ms pattern and stop command at cover close. Reviewed preview screenshot."
  ],
  "changed": [
    "Facts preview performance and size",
    "DOM footer brand",
    "Intro visual/haptic feedback"
  ],
  "files": [
    "index.html",
    "assets/dom-home-ui.css",
    "assets/js/dom-home-ui.js",
    "assets/js/dom-intro.js",
    "assets/redesign.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "User reported whole-page lag, not merely visual shaking; remove repeated layout/paint work instead of adding more animation to the Facts bar.",
    "Hover is visual half-preview; click/tap remains full expansion.",
    "Only automatic intro receives tremor; respect reduced-motion preference and do not repeat on manual reopening.",
    "Publish this authorized batch with the previously merged Hero fix; light theme remains preview only.",
    "A full hardware/browser freeze was not reproduced on the test machine; structural costs were reduced and bounded behavior verified. Deployment outcome belongs in the release PR."
  ],
  "followups": [
    "Observe new Pages workflow terminal status and public asset readback.",
    "If Pages continues to fail due the existing 2.5GB media artifact, address deployment/media hosting separately without removing practice audio."
  ],
  "next_session": "Confirm public release; continue DOM XR section after homepage interaction fixes."
}
```


## 2026-11-09 — Public Matrix rollout and readable three-second cover

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T16:56:48.665Z",
  "did": [
    "Rolled the approved Matrix palette out to 14 public HTML pages using an explicitly linked shared assets/dom-matrix.css and body.dom-matrix scope.",
    "Aligned legacy cyan/violet decorative colors and dark surfaces in public page-local styles with the Matrix palette; retained semantic error/warning and program-category colors.",
    "Kept account.html, private practice.html, internal handoff and developer harness unchanged. Shared base styles and shared dashboard scripts are unchanged.",
    "Extended the automatic cover reading countdown and mobile signal to 3000ms; wait for fonts/logo with a bounded 1500ms fallback and two paint frames before countdown.",
    "Increased tremor amplitude from <=0.35px to <=0.85px; stops at close/manual intervention/reduced motion as before.",
    "Temporarily disable scroll anchoring during the height-collapse animation; no automatic scrolling added.",
    "Removed a pre-existing unmatched IIFE closer on method.html, verified identical syntax error existed in original main.",
    "Chromium checked all 14 pages at 390px and 1440px: correct Matrix background/accent and no horizontal overflow. Reviewed method, programs, test and checkout screenshots, including settled chat text.",
    "Measured phone cover: ~3 seconds open after readiness; height transitions 514px -> 88px -> 0, scrollY remains 0, zero scrollTo/scrollBy calls. Manual reopening stays open and does not repeat tremor. All public inline scripts pass node --check; method page has no page errors after syntax fix."
  ],
  "changed": [
    "Shared public Matrix palette",
    "Public page palette links/classes and legacy decorative colors",
    "Three-second cover timing, stronger tremor and collapse anchoring"
  ],
  "files": [
    "index.html",
    "checkout-confirm.html",
    "checkout-success.html",
    "custom.html",
    "dom.html",
    "lab.html",
    "method.html",
    "payment-coming-soon.html",
    "privacy-policy.html",
    "programs.html",
    "rehabilitation-application.html",
    "terms-of-service.html",
    "test.html",
    "xr.html",
    "assets/dom-matrix.css",
    "assets/dom-home-ui.css",
    "assets/js/dom-intro.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "User explicitly authorized sitewide public theme and immediate deployment.",
    "Personal dashboard and its practice player are outside this rollout.",
    "Retain old homepage-only stylesheet for cached older HTML; new public pages use the shared theme explicitly.",
    "Keep existing images/animations, product behavior and legal entity data.",
    "Use existing GitHub Pages publication; record terminal deployment/public readback in release PR."
  ],
  "followups": [
    "Observe Pages terminal success and compare public assets with tested files."
  ],
  "next_session": "Review the public Matrix rollout; continue DOM XR platform content."
}
```


## 2026-11-09 — Cover close/hover cleanup

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T17:00:59.383Z",
  "did": [
    "Final interaction check found that hovering the purpose bar during the 470ms closing transition cancels its conceal timer. Explicitly clear temporary dom-intro-closing scroll-anchor suppression when entering/leaving hover preview.",
    "Chromium regression passed: hover during automatic collapse, wait 600ms, temporary HTML class is absent; leaving hides panel; no page errors."
  ],
  "changed": [
    "Cleanup for cover-close/hover race; intro script URL version 6"
  ],
  "files": [
    "index.html",
    "assets/js/dom-intro.js",
    "JOURNAL.md"
  ],
  "decisions": [
    "Include this narrow cleanup in the same owner-authorized public Matrix release; no dashboard changes."
  ],
  "followups": [
    "Observe the newest Pages workflow and verify public palette/timer assets."
  ],
  "next_session": "Review published Matrix public pages."
}
```


## 2026-11-09 — Remove obsolete envelope and ground XR preview in real tools

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-09T18:40:52.274Z",
  "did": [
    "Owner rejected the obsolete mannequin/skin and wireframe demo. Identified the remaining body-male.glb asset and hidden load/mount path in BodyAtlas.",
    "Removed the legacy asset from the branch tree, removed its URL and loader/mounter, and initialize numeric 2-unit anatomy metadata instead. No skin group is created; historical skin-toggle requests remain disabled.",
    "Kept real Z-Anatomy loaders, existing layer coordinates, controls, sensation region mapping, and brain-detail behavior. Preserved asynchronous ready notification so init().then() subscribers receive it.",
    "Bumped account/harness atlas references to v42; removed obsolete skin/brain-placeholder controls from the developer harness. Updated credits/current geometry policy and marked old handoff instructions historical.",
    "Read existing account.html Profile, Sensation Map and NeuroMap implementation plus profile-stats.json and the live public sensation vocabulary. The preview uses the actual five configured profile types and all 13 exact default stats.",
    "Built a revised local-only interactive preview using reduced samples from the actual nervous/vessels GLBs (CC-BY-SA), actual body-part slugs and sensation vocabulary, emotion/thought entry and a local four-node graph. No legacy envelope or net is included.",
    "Chromium preview checks passed at 320/390/736/1024px: 13 stats, exact configured values, group switching, anatomical layers/rotation, required body/sensation validation, emotion/thought validation and graph text, no page errors.",
    "Atlas integration test with real Three.js and anatomical loader fixtures: no legacy load requests, no skin geometry before/after toggles, finite height=2 metadata, ready event delivered once after init, nervous/vessels/organs stream, tint/focus/brain enter/exit do not recreate skin, destroy succeeds."
  ],
  "changed": [
    "Remove obsolete body asset and dependency path",
    "Version atlas loader references; document no-envelope policy"
  ],
  "files": [
    "assets/js/body-atlas.js",
    "assets/3d/body/body-male.glb (deleted)",
    "assets/3d/CREDITS.md",
    "account.html",
    "test-atlas.html",
    "feat-anatomy-atlas-handoff.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "Owner explicitly requested permanent removal of this obsolete geometry; do not replace it with a generic fallback.",
    "Do not deploy or merge this turn: the user is reviewing the micro-experience preview first.",
    "Do not claim this is an authenticated account audit: implementation was inspected in code, not by logging into the user's account.",
    "Prototype values are configured reference profiles, not measured personal results. Sensation/emotion/thought text stays in-memory and is not submitted to any service.",
    "Anatomical preview uses downsampled real layers; full clinical anatomy sources are unchanged in the product."
  ],
  "followups": [
    "Owner reviews the revised micro-experience, then authorize publication of the removal branch and separately approve homepage XR integration.",
    "On eventual publication, verify obsolete asset returns 404 and the account loads atlas v42."
  ],
  "next_session": "Review real-profile and sensation-to-NeuroMap preview; keep obsolete generic geometry excluded."
}
```


## 2026-11-12 — DOM rebrand continuation and publication recovery

```json
{
  "project": "neuro",
  "agent": "codex_chatgpt_work",
  "at": "2026-11-12T05:24:09.939Z",
  "did": [
    "Recovered DOM rebrand continuity from repository decisions, session reports, current GitHub history, Library XR handoff and prior-conversation retrieval.",
    "Confirmed GitHub repository push/admin permissions and Railway service configuration.",
    "Confirmed c437895 restores Matrix logo hover pulse and rotates visible XR cues every 3600ms; d2932f6 refreshes cache references.",
    "Confirmed Pages runs 43097206532 and 43097790955 ended startup_failure; previous 7330558 release run 43075044607 succeeded.",
    "Confirmed neuroattention-api is in monad-mcp project, production, /api from main; latest Railway deployment is SUCCESS.",
    "Shared-chat URL could not be read through web retrieval; continuity is reconstructed from durable sources rather than a full transcript."
  ],
  "changed": [
    "Session journal only; application files remain the existing approved interaction-fix release."
  ],
  "files": [
    "JOURNAL.md"
  ],
  "decisions": [
    "User explicitly authorizes ongoing edits and deployment for neuroattention.org in this continuation.",
    "Publish through GitHub Pages for public frontend; Railway runs the API and is not a substitute frontend deployment target.",
    "This journal commit starts a fresh publication attempt for the already approved source; do not claim live until terminal success.",
    "Previously recorded integration/media issues are historical and require current verification before being reported as active."
  ],
  "followups": [
    "Observe the fresh Pages run; compare published assets if it succeeds.",
    "Keep the user informed of any remaining publication blocker."
  ],
  "next_session": "Continue DOM rebranding from the current main branch and the latest publication status; no need to recreate either interaction fix."
}
```


## 2026-11-16 — Homepage interaction refinements

- Restored the original drop video and existing impact/ripple haptic listener; dark defaults to drop, light defaults to rings. Explicit mode switch, viewport playback, reduced-motion handling.
- Added pinned ring explanations with dimmed surrounding content, keyboard controls and Escape; hover preview stays available when unpinned.
- Added an explicit theme label and split light/dark icon, electric-blue light-theme cursor, and restored the attention trail over XR with a homepage-scoped script.
- Matched cover title sizes across languages; enlarged light-cover brain by 30%; restored wide XR composition.
- Compacted ecosystem wheel and made center DOM open its own overview.
- Replaced anatomy background with an AI-cleaned transparent cutout and removed CSS white-key filtering.
- Reduced team portraits and added selectable illustrative profiles using the existing 13 indicators in three groups. Values are explicitly labelled demonstration scenarios, not personal measurements.
- Validation: browser interaction checks for pin/unpin/Escape, theme defaults, DOM overview, all 13 team indicators, cursor over XR, wide scene and overflow at 390/768/1366px in RU/EN/ES. No runtime errors. Existing shared pages and API are untouched.
- Publish through GitHub Pages; verify the terminal workflow result and deployed assets before reporting live.


## 2026-11-16 — Viewport composition, theme preview and lightweight interaction

- Moved the theme control after Account as a small luminous point without persistent text. Added a soft preview corner on hover/focus, short localized tooltip, radial full-screen reveal and a non-View-Transition fallback. Decorative preview clones are inert and stripped of IDs/data bindings.
- Replaced explanatory text beneath the attention visual with a side arrow that responds to the video ripple. Retained drop defaults/haptics and pinned explanations. Measured alignment of the third point with the visual centre.
- Reworked desktop spacing to fit attention, founder practice, Platform, XR, methods, ecosystem, campus, Institute & Lab and team within the available viewport on 1366×768, 1440×900 and 1536×864, RU/EN/ES and both themes. Founder image retains a large vertical format.
- Constrained XR by the space remaining between actual header/footer heights; did not crop the interactive image or remove text.
- Replaced the detached digital-only bridge with a compact positive ecosystem transition in RU/EN/ES. Standardized ecosystem title size.
- Displayed the cleaned anatomy at full opacity in its own left column; original green in dark theme, electric blue in light theme.
- Moved all 13 illustrative team indicators into translucent panes covering the three unselected cards; no extra section height. Values remain explicitly demonstrative.
- Fixed full-width cream intro bar, rehabilitation CTA and light-theme electric-blue highlights. Kept ecosystem logo monochrome without colour flashing; XR scene colours are unchanged.
- Reduced cover-question background opacity by roughly fivefold, unified supporting type and colour, and added a shared frame-limited pointer reaction to buttons and distinguished cards.
- Prioritized the light-cover image, prepared videos ahead of scrolling while retaining viewport-only playback, shortened decorative image reveal delays, and used opacity for large halos. Preview recolouring is limited to the visible corner.
- Browser checks: 18 desktop theme/language/viewport combinations fit; theme preview/switch, rings, all four team overlays, mobile width and reduced-motion pass without runtime errors. Focused five-hover run recorded one 56ms task; no continuous animation loop added for pointer reactions.
- Publication authorized by the user; frontend destination is verified GitHub Pages repository tvildanov/neuroattention-site with CNAME dom.institute.

- Additional short-window pass: 1280×720 fits all nine target sections; 1366×700 uses the same compact spacing. Below the supported desktop width, content stays readable with natural page scrolling rather than clipping or shrinking all typography. Corrected the 1001–1100px team grid to keep overlays aligned with portraits.


## 2026-11-16 — Larger anatomy and XR; shared team profile

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-16T17:59:27.866979+00:00",
  "did": [
    "Enlarged Institute & Lab anatomy to 142% of the section height; full head remains visible, eyes align with the heading and lower body continues beyond the section boundary. Original green and light-theme electric blue are preserved.",
    "Exported the original 935×1681 transparent cutout to a 244 KB WebP to retain detail at the larger display size.",
    "Rebuilt XR into one compact header and a three-column footer with a separate CTA. Scene width increased from approximately 838px to 1023px at 1366×768, with all text visible.",
    "Replaced repeated team metadata with one shared title, one demo note, one explanation and one close control. Edge portraits open one continuous sheet; middle portraits open two sheets around the selected card. All 13 indicators remain interactive."
  ],
  "changed": [
    "Homepage composition, XR caption placement and team renderer only."
  ],
  "files": [
    "index.html",
    "assets/dom-home-composition.css",
    "assets/js/dom-home-refinements.js",
    "assets/images/theme/anatomical-presence-hd.webp",
    "JOURNAL.md"
  ],
  "decisions": [
    "No personal measurement claims were introduced; the existing illustrative values are unchanged.",
    "Preserve all XR narrative text, theme behaviour and section height while increasing the image."
  ],
  "followups": [
    "Observe GitHub Pages publication and verify the live homepage before reporting completion."
  ],
  "next_session": "Continue from the deployed large-anatomy, larger-XR and unified team profile layout."
}
```


## 2026-11-16 — Fit the complete anatomical figure

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-16T18:12:50.634182+00:00",
  "did": [
    "Corrected the anatomy fit: display the complete source height instead of 142% enlargement. The original lower-thigh crop aligns with the section bottom; the foreground bounding box fits horizontally.",
    "Retained the source quality, theme-specific colours and existing Institute & Lab text layout. Corrected intrinsic image dimensions to 935×1681.",
    "Verified both themes at 1366×768, 1280×720 and 1440×900; image and section heights match, the top and bottom edges align, and the complete foreground remains inside its column. Visually inspected the result."
  ],
  "changed": [
    "Figure sizing and stylesheet cache revision only."
  ],
  "files": [
    "assets/dom-home-composition.css",
    "index.html",
    "JOURNAL.md"
  ],
  "decisions": [
    "Keep the full silhouette rather than cropping the torso to simulate a larger figure."
  ],
  "followups": [
    "Verify the deployed homepage after GitHub Pages completes."
  ],
  "next_session": "Continue from the fully fitted anatomical figure; do not restore 142% scaling."
}
```


## 2026-11-16 — Pending cover wrap and parallel-work handoff

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-16T18:24:53.103076+00:00",
  "did": [
    "Prepared a Russian light-theme desktop cover line break after «условиям»; dark theme and narrow screens retain natural wrapping.",
    "Prepared docs/DOM-PARALLEL-WORK.md with separate checkout/branch ownership, shared-file rules, sequential fresh-main publication and context handoff guidance."
  ],
  "changed": [
    "Pending homepage branch only; no production publication."
  ],
  "files": [
    "index.html",
    "assets/dom-home-composition.css",
    "assets/js/dom-home-refinements.js",
    "docs/DOM-PARALLEL-WORK.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "User explicitly requested batching the small copy-layout change into the next homepage release.",
    "A new typology work should start from fresh main in its own checkout and feature branch, not reuse this pending homepage branch.",
    "The handoff is a coordination protocol, not an installed branch-protection or automatic publishing lock."
  ],
  "followups": [
    "Include the pending line break in the next authorized homepage batch.",
    "Give the new work the handoff document and have it inspect the current account implementation."
  ],
  "next_session": "Read docs/DOM-PARALLEL-WORK.md and current main; preserve the pending cover line break."
}
```


## 2026-11-16 — Site-wide themes and cabinet presentation

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-16T19:01:17.144764+00:00",
  "did": [
    "Extended persisted dark/light theme to all 17 public-facing HTML pages, including account and standalone application/payment/legal pages.",
    "Restyled cabinet auth, navigation, cards, profile bars and dynamic dialog surfaces with Matrix dark and cream/blue light palettes.",
    "Included previously deferred Russian light-cover break after условиям.",
    "Verified all public pages with local browser fixtures; original cabinet executable inline scripts are byte-for-byte unchanged."
  ],
  "changed": [
    "New isolated theme and cabinet stylesheets; shared theme controller; local font connections and DOM navigation wordmark."
  ],
  "files": [
    "checkout-success.html",
    "terms-of-service.html",
    "projects.html",
    "index.html",
    "xr.html",
    "custom.html",
    "method.html",
    "account.html",
    "programs.html",
    "practice.html",
    "dom.html",
    "payment-coming-soon.html",
    "checkout-confirm.html",
    "privacy-policy.html",
    "lab.html",
    "rehabilitation-application.html",
    "test.html",
    "assets/dom-site-theme.css",
    "assets/dom-site-light.css",
    "assets/dom-account-light.css",
    "assets/dom-account-skin.css",
    "assets/js/dom-theme.js",
    "assets/dom-home-composition.css",
    "assets/js/dom-home-refinements.js",
    "docs/DOM-PARALLEL-WORK.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "No changes to typology calculations, backend, API, DB, access control or profile values.",
    "Default remains dark. Stored theme persists between pages and syncs between tabs.",
    "Separate typology work should use fresh main; changes and ownership documented in DOM-PARALLEL-WORK.md."
  ],
  "followups": [
    "Observe terminal GitHub Pages deployment success and verify live domain.",
    "Authenticated production account flows were not exercised with real credentials; visual dashboard/modal checks use local fixtures without API writes."
  ],
  "next_session": "Read current main and docs/DOM-PARALLEL-WORK.md before typology changes. Use shared theme variables for new account components."
}
```


## 2026-11-16 — DOM v0.3 source intake and safe implementation branch

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-16T23:29:56.746Z",
  "did": [
    "Read full user-pasted Quickstart and master XR-01…16 / HOME-17…73 through final changelog.",
    "Audited main/parallel branch, existing scene handlers and backend auth; established feature branch and requirement registry."
  ],
  "changed": [
    "Documentation checkpoint only; production unchanged."
  ],
  "files": [
    "docs/DOM-V03-IMPLEMENTATION.md",
    "JOURNAL.md"
  ],
  "decisions": [
    "Package 03 and current explicit deployment authorisation supersede collection-era no-edit notes.",
    "Require real verified-email partner flow; reject readonly service principal on application data.",
    "Preserve parallel typology documentation and existing client functionality."
  ],
  "followups": [
    "Implement in staged commits; remote CI required while local environment unavailable; no untested production claims."
  ],
  "next_session": "Read docs/DOM-V03-IMPLEMENTATION.md; continue from branch codex/home-master-v03-20261116, inspect latest commit and checks."
}
```


## 2026-11-16 — v0.3 public experience implementation checkpoint

- Added isolated localized narrative data, existing-wheel seven-step controller, four Space perspectives, six directions/full catalogue, four pilot disclosures and common invitation.
- Added versioned anonymous local journey state (30-day TTL), passive section completion and local-only optional observation inputs. Existing profile values/method triad and campus/anatomy source images retained.
- Added safe partner return-state hooks; partner destination and backend are the next stage, so this feature branch is not publishable yet.
- Checks executed: JS parser compilation via orchestration runtime and pure journey direct-DOM/out-of-order/repeat-close/completion checks. Browser/layout/API checks have NOT run. Local execution remains unavailable.


## 2026-11-16 — v0.3 partner API checkpoint

- Added verified-email partner intake reusing JWT signing and SMTP transport, namespaced additive application/challenge/proof/permission/audit/rate tables; user role is always user for new accounts.
- Real submissions require email proof and consent, use authenticated DB ownership and idempotency key. User reads are owner-only; admin review uses superadmin or explicit read/manage permission; readonly service principals denied. Status updates use version checks and atomic audit.
- Added isolated PostgreSQL integration tests; SMTP test adapter only. Syntax checked in orchestration runtime; CI results pending. No production migration/deployment yet.


## 2026-11-16 — Interrupted operation recovery and browser QA correction

- Verified remote feature head e3cbc41a3026de11d427a4fb3d32af1847275e5c; production main remains 687f60703fb54d70536534ef39e95b8ee0a5a0e7.
- Latest partner form/cabinet commit did not reach the branch and must be restored; do not claim it saved.
- Isolated PostgreSQL partner API suite passed (Actions job 133703979774).
- Browser job reported ecosystem height 797.78px at 1366x768, then test harness kept browser processes alive until job timeout. Fixed fail-fast termination, added computed-geometry/screenshot evidence, and corrected selector precedence for compact heading/intro/wheel. Not a passing browser result yet.


## 2026-11-16 — Local executor recovered; partner integration hardening

- Recovered branch 67fb611 into a separate worktree; original worktree and its unrelated attention CSS change preserved.
- Changed only the account theme-controller cache revision; the partner module injects its independent tab and reuses existing tab switching without replacing account calculations.
- Removed unverified signup-to-privileged-role/identity assignment and limited boot allowlist healing to already privileged accounts.
- Added payload digest protection against silently treating changed content as the same idempotent submission; existing account roles and client access are retained.
- Added browser form/account/history integration scenarios with explicitly isolated API fixtures; backend suite uses real isolated PostgreSQL.
- First local form test found a return-scroll defect caused by a stale interaction flag and smooth-scroll restoration. Reset the return interaction flag and restore without scrolling animation. Checks remain pending until observed.
- Production has not been updated.

## 2026-11-16 — Final visual and source checkpoint

- Temporary feature-branch patch application succeeded at e54ebef; this avoids retransmitting entire large account/API files. Remove temporary sync workflow before release.
- Local Chromium: all 30 locale/theme/viewport public cases pass, including expanded Space/Lab layouts; all six partner form/history/cabinet cases pass with an isolated API fixture.
- Added XR regression suite: 12 cases (RU/EN/ES, dark/light, 1280x720 and 375px), all 12 hotspots, actual new copy, Hz/bpm, repeat-close, full scene size, all direction/pilot detail heights. All pass.
- XR suite exposed controller-before-copy initialization; deferred the scene controller. Mobile detail cards now flow below the image to keep selected controls reachable. One disclosure follows the full scene. Fixed navy-screen light-theme link contrast and Space primary CTA visibility.
- Added localized privacy notice. Remote analytics remains disabled. Real production OTP delivery still requires a mailbox exercise; no real personal application has been sent by these tests.
- Production still unchanged; final remote CI and fresh-main release observation remain required.


## 2026-11-17 — v0.4 interrupted-work recovery and release QA

```json
{"project":"neuro","agent":"codex","at":"2026-11-17","did":["Recovered the existing v0.4 feature branch and draft PR #190 rather than restarting v0.3","Fixed faculty repeat-click overlap, cover CSS specificity, restored CTA context and observation skip state","Passed 30 narrative, 24 additional Retina/wide-screen, 12 XR and 6 isolated partner browser scenarios; API/container CI passed"],"changed":["Homepage v0.4 only; added narrow API Docker context so the root build excludes 2.5GB of unrelated media"],"files":["assets/dom-v04.css","assets/js/dom-v03.js","scripts/test-dom-v04-public.cjs",".github/workflows/dom-v03-qa.yml",".dockerignore","docs/DOM-V04-RELEASE.md"],"decisions":["Typology branch remains separate and untouched","Higher-resolution media sources and real mailbox delivery remain explicitly unverified"],"followups":["Observe final CI and merge; set Railway build context to repository root; verify terminal Pages/Railway success and read-only startup schema audit"],"next_session":"Read docs/DOM-V04-RELEASE.md; preserve current main and the independent typology branch."}
```


## 2026-11-17 — v0.4.1 usability checkpoint

User requested original drop restoration, a reusable export of the new renderer, visible contained text scrolling, octagonal journey/reset, stepped ecosystem heading, image recrops, native modal cursor, noun research labels, and updated Crystal positioning. Implemented on an isolated branch from ade9700. Initial 1366x768 visual inspection passed for ecosystem, Space and Institute reading surfaces. The local environment disconnected during export upload; no claim of saved Library delivery or final QA/publication is made. Continue with GitHub CI and export artifact generation. Account/API/profile values and parallel typology work are outside this change.


## 2026-11-17 — Monad cabinet authorization repair

- Observed authenticated cabinet inbox calls failing downstream in MCP with Unauthorized; existing per-human Persona routing is preserved.
- Updated only neuroattention-api MONAD_API_KEY to the protected Railway reference to monad-server.MONAD_API_KEY. No credential value was read, logged or committed. No master key, user role or permission changes.
- Added a read-only operator CLI with an offline routing check for Nikita/Egor/Nastya and unmapped users. Live mode uses the existing MCP client and prints booleans only.
- Deployment and live verification are in progress; see docs/MONAD-AUTH-REPAIR-20261117.md for final evidence. No user conversations have been sent during verification. Parallel typology branch remains untouched.


## 2026-11-17 — Monad authorization restored; production checkpoint

- PR #192 merged at 023940a after successful routing, API and canonical-profile container checks.
- Railway deployment 87d937a0-7886-44e0-948a-d2a6bd145816 reached SUCCESS; the actual production MCP client successfully called get_architecture at 16:39:48 UTC. Offline routing checks for three personas passed in the same deployed image.
- Protected MONAD_API_KEY reference retained; startCommand restored to node server.js; temporary preDeployCommand cleared. A subsequent runtime-health-only verification deployment d88fb6a3-e469-4a8e-a23f-5ba7759a3572 remains BUILDING at this checkpoint.
- No real user chat or model response was generated during verification. No roles, model policy or parallel typology work changed. Detailed evidence: docs/MONAD-AUTH-REPAIR-20261117.md.


## 2026-11-17 — Egor chat regression investigation

- Current persona_runtime logs show repeated Cursor HTTP 429 weekly-usage-limit errors (reset reported in three days), explaining silence after MCP authorization was restored. Existing Anthropic key and closed circuit were observed via the public runtime health endpoint; no provider/model or billing setting was changed.
- Fixed empty-success poll falling back into raw context, which bypassed Monad's origin=lk_site echo filter. Added permanent human seed matching, batch import serialized per chat, and non-destructive display filtering of identifiable historical echoes. Voice transcripts and human technical vocabulary are preserved.
- Added frontend send/poll guards and stale-thread response isolation; advanced Monad asset and service-worker revisions. Preserved the separate typology work and per-user Persona entry points.
- Public home and cabinet login rendered in cloud Chrome outside Russia; this does not reproduce Egor's Russian/VPN network. Exact failed URL and Chrome error remain needed.
- Local syntax/routing/UI checks pass; isolated PostgreSQL CI and publication remain pending. Real user conversations and provider calls have not been sent during these checks.

- Added a sanitized model-quota status for the currently selected LK provider and RU/EN/ES notices; the cabinet no longer labels the Persona live when current runtime telemetry reports an exhausted weekly quota. Provider policy is unchanged.


## 2026-11-17 — Monad cabinet echo fix published

- PR #194 merged as 7cdb2711e54f9dab5c399532b138c68da357e38f after successful final API/PostgreSQL/container CI 44137576840, including six concurrent imports and owner isolation; UI send/poll/thread and RU/EN/ES quota notice checks passed.
- Pages 44137989183 succeeded. Public Monad JS v24 and SW v97 match the tested source byte-for-byte; account references v24.
- Railway 7a2bfdb0-a71e-468a-a5c1-b09fd801d037 reached SUCCESS. API startup, five canonical profiles and the read-only partner schema audit are healthy. No schema migration, role changes, provider changes or real user chats were performed.
- Outstanding: Cursor weekly quota blocks model inference. Enabling the existing Anthropic transport only for LK requires an explicit provider/billing decision; key presence and a closed circuit do not prove paid inference. Russian/VPN failure still needs the exact failed URL and Chrome error.
- Full report: docs/MONAD-CHAT-REPAIR-20261117.md. Keep the independent typology branch untouched.

## 2026-11-17 — DOM account acceptance and Monad integration (PR #197)

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-18T04:36:00Z",
  "did": [
    "Resumed PR #197 on its existing branch and exercised the real account and NeuroMap entry points with isolated identities and database records",
    "Moved the existing NeuroMap survey into the global modal layer and supported a single-thought save through the existing survey",
    "Verified that separate chains can share concepts while keeping distinct graph occurrences and positions",
    "Connected room participants, room context and agent cards to the existing DOMunity messages and Monad handoff flow",
    "Added version-aware instruction writes, recorded agent activity, agent registration by architecture cell, chat progress, and partner queue regressions"
  ],
  "changed": [
    "Account UI, existing NeuroMap and Evolution Path integration, and Monad account and room APIs",
    "Isolated authenticated API and browser checks",
    "Retired temporary CI workflows that generated follow-up commits"
  ],
  "files": [
    "account.html",
    "api/server.js",
    "api/services/dom-monad-v07.js",
    "assets/js/dom-room-agents.js",
    "scripts/test-dom-account-api.cjs",
    "scripts/test-dom-cabinet-v07.cjs"
  ],
  "decisions": [
    "Keep production on the published release until the linked Monad PR and the site head pass the required acceptance checks",
    "Use an isolated database and test inbox for integration checks, keeping customer records and working instructions out of fixtures"
  ],
  "followups": [
    "Verify the live provider and an actual DOMunity room reply before release",
    "Confirm production authorization for the owner-only registration and cross-owner writes, and real mail delivery"
  ],
  "next_session": "Continue PR #197 and tvildanov/monad#119, verify both head SHAs and complete the linked acceptance and release."
}
```

## 2026-11-18 — DOMunity participant styles and release

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-18T07:19:38.370Z",
  "did": [
    "Released the checked Monad server branch with its real OpenRouter room transport",
    "Gave responses from Monad agents a separate violet style inside the shared DOMunity timeline",
    "Added a browser regression that checks the three participant colors in both themes"
  ],
  "changed": [
    "Room message styling and its browser coverage"
  ],
  "files": [
    "assets/dom-cabinet-v07.css",
    "assets/js/dom-theme.js",
    "scripts/test-dom-cabinet-v07.cjs"
  ],
  "decisions": [
    "Use OpenRouter for this test release. The owner's direction removed the live OTP check from the release gates."
  ],
  "followups": [
    "Check exact Railway production revisions and the live DOMunity room after coordinated release"
  ],
  "next_session": "Continue the remaining homepage v0.4 work independently of the profile and typography changes."
}
```

## 2026-11-18 — DOM site Package 06 and v0.4 follow-up

```json
{
  "project": "neuro",
  "agent": "codex",
  "at": "2026-11-18T17:33:03.856Z",
  "did": [
    "Verified already-published v0.4 and v0.4.1 before changing the site",
    "Implemented P06-01 through P06-08, the new six NeuroMap forms and palettes, and the current NASA CCMC DONKI archive"
  ],
  "changed": [
    "Cabinet surface, navigation and existing NeuroMap entry UI",
    "Light editorial color hierarchy, Method layout and responsive card motion",
    "Theme-aware node rendering and external weather feed recovery"
  ],
  "files": [
    "account.html",
    "assets/dom-cabinet-v07.css",
    "assets/dom-site-theme.css",
    "method.html",
    "api/services/external/donki.js"
  ],
  "decisions": [
    "Use circle, pentagon, diamond, hexagon, octagon and dodecagon by layer; retain labelled emotion icons with a subdued presentation",
    "Keep the existing NASA gateway and NOAA flare service as fallback paths",
    "Preserve the original v0.4 media; higher-resolution source files remain needed for full Retina detail"
  ],
  "followups": [
    "Check exact CI revisions, static page hashes and Railway health after publishing"
  ],
  "next_session": "Use the current release as the baseline for further website work."
}
```

## 2026-11-18 — DOM site corrections from production review

- Shared the homepage brand and standardized blue headings in light mode. Added frosted buttons and pointer motion.
- Restored NeuroMap force layout, shape legends and local 3D dependencies. Enabled independent expansion of the seven Monad rows.
- Added agent invitations to direct conversations, read-only agent inspection for administrators and evidence-backed activity.
- Updated the program catalog, hid unfinished Sketch entry points and added required contact fields and a full, protected application detail view.
- Added read-only object storage checks. Historical applications retain their original fields, with account contact details used when present.

```json
{"project":"neuro","agent":"codex","at":"2026-11-18T14:43:00Z","did":["Ran Chromium public and signed-in account scenarios in RU, EN and ES","Validated NeuroMap on the page and in fullscreen, separate body and sensation nodes, sidebar clearance and direct agent delivery on an isolated database","Verified independent expansion of the Monad cross in Chromium"],"changed":["Production review follow-up in PR #201"],"files":["account.html","assets/dom-interface.css","assets/js/evolution-path.js","assets/js/dom-room-agents.js","api/server.js","scripts/test-dom-account-api.cjs","scripts/test-dom-cabinet-v07.cjs","scripts/test-dom-inner-v06.cjs"],"decisions":["Use published descriptions for the specialist levels pending detailed curricula","Show owner canon materials with their provenance, report tasks from the execution sources, and route explicit direct mentions only"],"followups":["Verify the exact production revision on Pages and Railway, including bucket checks"],"next_session":"Review deployment and update specialist curriculum when approved."}
```

## 2026-11-19 — DOM follow-up and production audit

```json
{"project":"neuro","agent":"codex","at":"2026-11-19","did":["Confirmed site PR #201 merged and Railway API SUCCESS for its commit","Prepared attention contrast, responsive images, hero posters, grouped NeuroMap and touch / agent directory fixes"],"changed":["Website and DOM account follow-up"],"files":["index.html","assets/js/monad-cross.js","assets/js/dom-room-agents.js","dom.html","custom.html","assets/js/media.js","api/services/dom-monad-v07.js","assets/js/monad-lk.js","sw.js","assets/js/neuromap-chains.js","account.html"],"decisions":["Keep original image and video assets available","Combine repeated concept occurrences within the selected date range"],"followups":["Verify GitHub Checks and production publication","Complete DOMunity message management and live device / provider validation"],"next_session":"Continue from released commit and verify authenticated behavior."}
```

## 2026-11-19 — Cabinet and NeuroMap production corrections

```json
{"project":"neuro","agent":"codex","at":"2026-11-19","did":["Investigated reported production regressions and handoff authentication failures"],"changed":["Cabinet navigation, DOMunity context menus and forwarding, canonical Monad placements, NeuroMap branch rendering"],"files":["assets/js/dom-cabinet-v07.js","assets/dom-cabinet-v07.css","assets/js/dom-theme.js","account.html","assets/js/dom-chat-controls.js","api/services/dom-chat-controls.js","api/server.js","api/services/dom-monad-v07.js","assets/js/dom-room-agents.js","assets/js/neuromap-chains.js","scripts/test-dom-account-api.cjs","scripts/test-dom-cabinet-v07.cjs","sw.js"],"decisions":["Keep incoming-message deletion personal and preserve invitation permissions","Show a partial activity notice if only the canonical inbox can be read"],"followups":["Verify browser and API checks, Railway, and Pages"],"next_session":"Validate with production account and devices."}
```

## 2026-11-19 — Sidebar hierarchy and recorded NeuroMap chains

```json
{"project":"neuro","agent":"codex","at":"2026-11-19","did":["Traced the sidebar to its live account routes and NeuroMap to recorded chain membership"],"changed":["Expandable account sections and nested destinations","Independent recording occurrences with chain selection and isolation","Elastic node release, volumetric layer shapes and projected labels"],"files":["account.html","assets/js/neuromap-chains.js","assets/js/dom-cabinet-v07.js","assets/dom-cabinet-v07.css","assets/js/dom-theme.js","scripts/test-dom-cabinet-v07.cjs","sw.js"],"decisions":["Keep role-gated navigation bound to the original controls","Join equivalent concepts only in the repeats view"],"followups":["Verify signed-in fixture, WebGL and production release"],"next_session":"Compare the released interactions with personal records."}
```

## 2026-11-19 — NeuroMap inspection and layout

```json
{"project":"neuro","agent":"codex","at":"2026-11-19","did":["Traced center evacuation, competing node interaction handlers and graph replacement during inspection"],"changed":["Local collision and recording anchors","Single and double tap handling in 2D and 3D","Visible focus reset and recording-backed node cards"],"files":["account.html","sw.js","scripts/test-dom-cabinet-v07.cjs"],"decisions":["Preserve recording occurrences in the repeats filter and derive membership from the same snapshot as the graph"],"followups":["Verify the browser regression scenarios and Pages publication"],"next_session":"Compare the published layout against personal records."}
```

## 2026-11-19 — Recover recorded NeuroMap paths and align the daylight header

```json
{"project":"neuro","agent":"codex","at":"2026-11-19","did":["Traced actual diary, sensation and emotion writes and the legacy graph fallback"],"changed":["Recover missing membership from ordered personal journey events","Keep archival facts separate and bind recorded body locations to the felt sensations","Unify light navigation wordmark across homepage, method and cabinet"],"files":["api/server.js","account.html","assets/js/neuromap-chains.js","assets/dom-interface.css","scripts/test-dom-account-api.cjs","scripts/test-dom-cabinet-v07.cjs","scripts/fixtures/dom-account-server.cjs","index.html","method.html","sw.js"],"decisions":["Preserve existing records and distinguish archived information with unknown recording order"],"followups":["Check Railway revision and Pages deployment"],"next_session":"Verify the release against the owner's historical recordings if available."}
```

## 2026-11-20 — Restore Monad navigation after early session restoration

```json
{"project":"neuro","agent":"codex","at":"2026-11-20","did":["Reproduced the hidden tab when the session is already restored before MonadLK loads","Tested authorized and unauthorized profiles in both initialization orders"],"changed":["Apply the existing visibility check when registering MonadLK"],"files":["assets/js/monad-lk.js","JOURNAL.md"],"decisions":["Keep existing role and grant checks"],"followups":["Verify Pages publication"],"next_session":"If the owner still reports a missing link, check the signed-in profile grants and sidebar rendering."}
```

## 2026-11-20 — Keep the account greeting on the profile

```json
{"project":"neuro","agent":"codex","at":"2026-11-20","did":["Checked the dashboard header, nested navigation and the active account tab set by the router"],"changed":["Hide the client dashboard header outside the overview, reclaiming its height"],"files":["assets/dom-account-skin.css","JOURNAL.md"],"decisions":["Keep role and logout in the profile; defer the DOM agent interface"],"followups":[],"next_session":"Validate the DOM guide separately with representative account scenarios."}
```

## 2026-11-21 — DOM observation foundation implementation

Implemented an additive, owner-scoped observations API with an operation ID and a transaction spanning original source, graph occurrence membership, journey and the compatibility view. Added a short capture form, original-source dialog, latest-record history, retry receipts scoped to the current user/tab, explicit save states, optional intensity, keyboard chip choices and light-theme sensory contrast. Added server authorization for migrations, course completion and RTC membership. Preserved the latest Monad tab and profile-header fixes from main.

The earlier uncommitted worktree was removed by workspace maintenance; implementation was recreated from the retained task context and checked again. The server module was checkpointed remotely before further integration. Publication of the audit was explicitly authorized and PR #209 is available. This entry does not claim application deployment; consult the release outcome appended after verification. Existing hardware, dependent idempotency and repeated-practice history remain separate work.

## 2026-11-21 — Staff DOM guide, development workspace and member profiles

The profile now separates identity from test results. A member chooses audiences for results, recent NeuroMap labels, pulse and wall posts. Authorization also applies to downloading wall files. A closed profile revokes these reads. BLE live samples expire after 15 seconds. The staff pilot uses the account operator's configured model and explicit administrator corrections. Its role is grounded in DOM Agent Core v0.1. Development routes and existing access checks are reused under a shared workspace switcher. Monad remains directly accessible and linked from DOMunity.


## 2026-11-21 — Verified observation foundation release

PR #212 merged as `e3cc703ccb8356c8cf4cc91bbecab40dc3f6cdfb`. API shipped first as `e708c05ea4334aa45f177615c8c77bc8c1c6b210`: Railway deployment `18c5f697-4201-4776-b72e-1602d3b6f2cf` SUCCESS. The frontend merge deployment `cd07c8e2-667b-4e9e-b43b-80c957b8fbb1` was SKIPPED because the watched API source was already live; it is not a second API release. Pages run `44962277665` SUCCESS. Published account.html, recording JS/CSS, social JS and service-worker Git blob hashes match the merge commit.

Candidate `bb261de0adc1e19d1971388b079556ec61e43659` passed Actions `44961615868`, `44961615900`, `44961615933`: observations x20 retry/rollback/access matrix, lost-ack/reload browser retry, RU/EN/ES responsive themes, existing cabinet/NeuroMap/social/Monad regression and container checks. Live ordinary test USER smoke: one explicitly synthetic short record, acknowledged source dialog, unknown intensity, reload, one retained history row, original reopened, Path workspace navigation. No faults were injected into production. API health 200, unauthenticated observations 401. PR #209 closed as superseded; its audit is included in #212.

This completes the first personal recording foundation, not the whole premium platform. Next: package D list/inspector/map navigation, then practice-to-result loop E. Family idempotency, paid user walkthrough, real devices and XR remain open. Preserve the parallel staff-guide/social work from #211, typology and current main; coordinate through docs/DOM-PLATFORM-WORK.md. The protocol is not an automatic lock between chats.

```json
{"project":"DOM","agent":"codex","at":"2026-11-21","did":["Passed final CI candidate","Released API before frontend","Verified Pages, published blob hashes and live synthetic USER capture/reopen"],"changed":["Confirmed observation infrastructure and UI","Release context and coordination register"],"files":["api/services/dom-observations.js","assets/js/dom-recording.js","assets/dom-recording.css","docs/DOM-PLATFORM-WORK.md","docs/platform-audit/context.json"],"decisions":["Preserve parallel staff guide/social work","First foundation only; subsequent platform packages remain open"],"followups":["Package D: readable record list and NeuroMap inspector","Package E: practice-to-result loop","Family/paid-role/hardware validation"],"next_session":"Read current main, docs/DOM-PLATFORM-WORK.md and docs/platform-audit/AGENT.md; continue package D without reverting released work."}
```

2026-11-23 · Codex · neuro. Compact expandable staff guide, the registered persona_dom project instruction and optional published Monad project knowledge, profile roles and audiences, device chooser and 16 MiB wall attachments. Training clients with authorized Monad write access publish reviewed shareable material to dom.guide.published.v1 as {"text":"…"} (6000 characters); the guide refreshes on questions after 60 seconds. Publish a complete replacement. Keep private personas and raw chats out of this project knowledge. Foundation documents and device adapters await their sources.

2026-11-23 · Codex · neuro. Living Profile integrates the existing typology hero and XP with identity, scopes Presence through the social profile API, and keeps wall posts in Stream. Presence stores ordered cards and named compositions with versioned writes and JSON transfer.

2026-11-23 · Codex · neuro. One profile board for identity, previous cards, inline media and deliberately shared DOM excerpts. Layout persists on the account. Private observation journal has owner-scoped deletion and retry tombstones. Internal diagnostic slots 1–12 take precedence over introductory results.

### 2026-11-27 · Codex · Стена профиля и лента сообщества
Добавлены уникальные ники, поиск, лента открытых публикаций, отклики с проверкой аудитории, удаление прежних карточек и закрепление рядом с профилем. Разделены группы пути и инструментов. Обновлены фотокарточки и сворачивание истории DOM. Расширены сценарии проверки кабинета и API.

### 2026-11-27 · Codex · Кабинет, регистрация и сверка релиза

Исходный production на момент проверки — `01acb351` (PR #218). SHA опубликованных account.html и скриптов профиля, навигации и каталога совпали с main. Pages завершился успешно. На Railway для neuroattention-api за 27 ноября до этой работы была одна запись, SUCCESS, deployment `29f86eed-ba76-4156-9440-bd36a7e178d7`. Четыре коммита в PR #218. Детализации использования Work по шагам нет.

| Пункт передачи от 27 ноября | Что удалось установить на исходном релизе |
|---|---|
| PROFILE-001, 002, 004, 005, 006 | Блок 13 статов существует. API /api/stats/init берёт значения из шаблона типа (есть тип по умолчанию), /api/stats/me возвращает stats, WMC и дату. В ответе нет происхождения и уверенности каждого стата. Восьмиосевого радара, версионированных коэффициентов, покрытия и ряда сопоставимых снимков в реализации не найдено. Для превью допустимы явно синтетические данные. Для настоящих пользователей требуется источник прямых измерений. |
| PROFILE-003 | Есть раздельные механизмы вводного типа и 12 слотов завершённой диагностики. Формула перевода из восьми осей в 12 профилей не установлена. |
| KNOWLEDGE-001 | В Ask DOM есть чтение опубликованного резюме и обратная связь от сотрудников. Автоматический сбор с проверкой и журналом из всех рабочих процессов не подтверждён. |
| NAV-001, NAV-002 | Есть боковое меню, общая панель пути и инструментов, переходы в Нейрокарту, отдельный вход Monad с учётом доступа. На исходном релизе каталог был отдельным верхним пунктом. Сохранение геометрии всех инструментов по требованиям старой заметки отдельно не подтверждено. |
| LIVING-001, LIVING-002 | Есть профиль участника, доска, публикации, медиа, поиск по нику, реакции, ссылки из сообщества. По результатам, пульсу, стене и карточкам применяются настройки аудитории. Политики для потенциальных будущих биосигналов требуют отдельной спецификации. |
| CHAT-001 | Отправка Enter, отдельная строка Shift+Enter, серверные маршруты чатов и уведомлений присутствуют. Доставка в нужную комнату и личную беседу проверялась на тестовом сервере. Доставка от живого внешнего агента в production в этом аудите не измерялась. |
| AGENT-001 | /api/monad/agents/search ищет по имени, функции, ячейке, синонимам и фрагменту строки. Допуск опечаток не установлен. |
| API-001 | Маршруты внутренних статов найдены. Подключение отдельной внешней оценки NAL, её версионированные снимки и настройки CORS для такой интеграции не подтверждены. |

В этом пакете четыре действия профиля перенесены в боковое меню, ник выведен отдельно, добавлены проверка при регистрации и атомарное создание пользователя с ником. Каталог из шести направлений открывается из «Мой путь» без обязательного теста. Существующие курсы доступны из каталога. Обновлены тексты карточек RU/EN/ES. В гостевом просмотре используются только публичные действия. У фотопоста без текста начальный размер учитывает исходные пропорции снимка с ограничениями сетки. Ручная раскладка сохраняет приоритет.


### 2026-11-28 · Codex · Восемь контуров под личным путём

По запросу Никиты добавлен частный блок под существующим #evo-path. Он виден только в личной подвкладке пути. Новая карта содержит восемь авторских областей в исходном порядке, шкалу 0–100, таблицу, раскрываемые веса, покрытие и объяснение экспериментального метода v0.1. Карточка остаётся в личном пути, её публикация в Living Profile потребует отдельного действия владельца.

Матрица из передачи 27 ноября и порог 0.75 реализованы как экспериментальные предложения. Числовые значения действующего stats API являются стартовыми значениями профиля без происхождения. Они не заполняют фигуру. Расчёт принимает только явный direct_score в диапазоне 0–100. На текущем API пользователи увидят пустую карту с объяснением недостаточности данных. Следующая необходимая задача — определить и подключить источник прямых измерений с датой, методом, уверенностью и происхождением. История сопоставимых снимков и сопоставление с 12 типами остаются отдельными задачами.

Проверены веса, все 13 входов, 0/100, отсутствующие и некорректные данные, точный порог покрытия, отсутствие подмены прямого измерения скорректированным. Браузерные проверки на ширинах 390, 1024 и 1360 подтвердили отсутствие горизонтального переполнения, смену языка, переключение подвкладки и очистку при выходе. Пользовательский путь выше карты не изменён.


## 2026-12-23 — GNOSIS private-library pilot

Read-only proposal for the existing MONAD cabinet. Owner binding is checked in SQL; source is the approved projection of the existing private vault. No copy of private contents in this repository. Independent security and deployment review, dedicated read-only GitHub token and explicit enablement are required before access. No MONAD MCP mutations or new storage. Test and rollout status is tracked in the pull request.


## 2026-12-24 — GNOSIS 2D graph interaction
Existing pilot PR: expanded authorized graph with directed edges, stable clustered layout, zoom/pan, search, type/shelf filters, selected neighbor mode and inbound/outbound inspector; 5 graph and 6 server unit tests pass. Browser fixture still blocked by missing local browser binary. No production, new store, access grants, credentials or runtime changes. Live review/enablement still pending.

## 2026-12-24 — GNOSIS inline visualization (staged)

```json
{"project":"neuro","agent":"chatgpt-gnosis","at":"2026-12-24","did":["Implemented a declarative inline Markdown visualization renderer supporting six-part radial, 49-cell matrix and structured list, with strict bounded data validation and authorized graph target navigation.","Passed 13 node tests and validated actual private manifest and three widget schemas without committing private data to the public repo."],"changed":["Existing GNOSIS viewer only; no new UI route, corpus, dependency, secret or permission."],"files":["assets/js/gnosis-library.js","scripts/test-gnosis-graph.cjs"],"decisions":["No HTML/JS execution, external resource fetching or arbitrary targets from Markdown. HARMONIA/HEPHAESTUS direct bounded UI/dev collaboration; PRAXIS project coordination optional."],"followups":["Authenticated browser/security review and account binding; install dedicated server read token; flag remains disabled until approval; no deploy or merge."],"next_session":"Continue existing GNOSIS viewer PR and release gates; not production."}
```

## 2026-12-30 — DOM Platform GNOSIS + CHORA draft

```json
{"project":"neuro","agent":"codex","at":"2026-12-30","did":["Audited latest main, PR #222, GNOSIS Harness, existing PWA/auth/observation source and Railway service read-only","Applied #222 without conflicts onto current main and implemented mobile-first DOM Platform shell, protected GNOSIS improvements, owner-only CHORA S0 capture/S2 review, temporary shortcuts and synthetic path","Ran unit, existing observation regression, local PGlite/API and desktop/mobile Chromium demo tests"],"changed":["Existing source table extension (feature-gated), no second DB or agent identity","PWA start route and account entry, no existing site removal","Source-preserving reviews, no automatic PRAXIS execution"],"files":["platform.html","assets/js/dom-platform.js","assets/dom-platform.css","api/services/chora.js","api/services/gnosis-library.js","assets/js/gnosis-library.js","docs/DOM-PLATFORM-MVP-2026-12-30.md"],"decisions":["CHORA is personal module, not a new MONAD runtime ID","No real data in public Git, no access grants, no merge/deploy","Keep GNOSIS pilot owner-only and verified private projection"],"followups":["Independent security and staging tests, dedicated GNOSIS token and separate flag approvals","Actual device install, full-text search, pagination, scoped PRAXIS/Todoist and durable shortcuts","Actual personal path feeds and KAIROS/XR separate POCs"],"next_session":"Review draft branch platform/gnosis-chora-mvp-20261230 alongside PR #222; see DOM-PLATFORM-MVP-2026-12-30.md. Do not merge or deploy without separate founder approval."}
```

2026-12-30 · Codex · read-only projection integrity: current private GNOSIS tree verified 61/66 approved blob hashes at revision 64e0d19d; five changed. The viewer now omits stale cards and associated links, fails closed for truncated trees, reports only the withheld count, and leaves the private manifest/canon unchanged. No authorization widened.
