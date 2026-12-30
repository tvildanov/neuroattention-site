// NeuroAttention Service Worker — offline audio practices
// v2: only intercept GET requests for same-origin audio files; pass everything else
//     through to the browser natively. This fixes "FetchEvent.respondWith received
//     an error: Returned response is null" that the old SW raised on POST uploads
//     (multipart audio) to the cross-origin Railway API, where caches.match returned
//     undefined and respondWith got null.
// v22: cache-bust for PR#110 — External Field fixes: (1) Sun tab «Solar Flares» now
//      fed by NOAA SWPC xray-flares-7-day (KEYLESS — DONKI needed a NASA key it
//      didn't have, so flares + «Last flare» were empty); (2) Moon tab moonrise/
//      moonset computed astronomically via new suncalc-lite.js (Open-Meteo omits
//      them → were dashes), default Palm Springs CA when no location; (3) Evolution
//      Path lunar-phase day markers (🌑🌓🌕🌗) along the time axis.
// v19: cache-bust for PR#107 — (1) migration 039 label-sweeps any «всё тело» area
//      node that 038 (slug-only) missed + re-cleans orphan sensations; (2) a dragged
//      sensation bubble SNAPS BACK to its body part on release (can't be torn off);
//      (3) multi-anchor BRIDGE — a sensation logged on two body parts (e.g. left+right
//      hand) sits at their centroid and glues to both, visually bridging them.
// v18: cache-bust for PR#106 (NeuroMap clean slate + real sticky bubbles. (a) the
//      «всё тело» fallback is GONE — migration 038 deletes every whole_body node and
//      every orphan sensation (no real body-edge); the server now REJECTS (400) a
//      sensation logged without a body part instead of auto-anchoring it. (b) sticky
//      bubbles now actually touch & deform: high-stiffness direct-glue positioning
//      (rest = rA+rS−press, no gap, no overshoot on drag) + canvas clip against the
//      body sphere so the bubble's contact edge is squished against the body curve,
//      in BOTH main canvas and fullscreen draw loops)
// v17: cache-bust for PR#105 (NeuroMap sticky bubbles — REAL fix. (a) every
//      sensation↔body-part bond is now arrow-free in BOTH the main canvas AND the
//      fullscreen draw loop (fsTick was the un-patched path that still drew arrows);
//      a sensation felt on several parts glues to its strongest body part, the rest
//      are silent cohesion pulls — no more arrow-lines to non-anchor parts. (b) a
//      sensation logged with no body part is anchored to «всё тело» (backend default
//      + migration 037) so it can't float free)
// v16: cache-bust for PR#104 (NeuroMap — default «Всё» period so historical
//      sensations show; split overloaded 'area' into body→layer 1 / life-sphere→
//      layer 3 "Образы"; sticky sensation bubbles draw glued, no arrow line;
//      mobile «Заполнить эмоцию» live-graph restored as a floating 👁 inset)
// v15: cache-bust for PR#103 (NeuroMap mobile fixes — custom-painted layer
//      checkboxes, body-part anchors folded into layer 1, layer toggles stay
//      visible when all layers are off, hub mini-calendar keeps its 7-col grid)
// v31: PR#117 follow-up — tintRegions now loads its target-organ LAYERS before
//      isolating (a diet's green/red overlay was empty when the atlas opened on
//      skin only); body-atlas.js?v=31→v32.
// v30: cache-bust for PR#117 (Internal Field rename of «Anatomy» + new Diet
//      sub-tab: 15 diet patterns, green/red 3D organ overlay, daily diet-event
//      log onto the Personal Path). v28/v29 reserved for parallel PR#115/#116.
// v11-v14: cache-bust for PR#102 (standalone NeuroMap — enable the «Ощущения»
//      layer-1 toggle + sticky sensation bubbles glued to body-location nodes)
// v10: cache-bust for PR#101 (global arc-radius clamp — kills the pre-existing
//      "IndexSizeError: arc radius is negative" console error; purge stale account.html)
// v9: cache-bust for PR#99 dual-layout fix (stacked spines)
// v8: cache-bust for PR#99 (Phase 2B — dual-timeline Personal Path + tool-side
//     "For: Me / [child]" target selector) — runtime behaviour unchanged; only the
//     CACHE_NAME bump, to purge any stale account.html.
// v7: cache-bust for PR#98 (Phase 3.6 — removed standalone Sensation Map & Diary
//     sub-tabs; both now live in the NeuroMap hub) — runtime behaviour unchanged;
//     only the CACHE_NAME bump, to purge any stale account.html.
// v6: cache-bust for PR#97 (NeuroMap live mini-graph inset, Phase 3.5) — runtime
//     behaviour unchanged; only the CACHE_NAME bump, to purge any stale account.html.
// v5: cache-bust for PR#96 (NeuroMap cross-link chains, Phase 3.2-3.4) — runtime
//     behaviour unchanged; only the CACHE_NAME bump, to purge any stale account.html.
// v4: cache-bust for PR#95 (NeuroMap hub right-panel) — runtime behaviour
//     unchanged from v3; only the CACHE_NAME bump, to purge any stale account.html.
// v33: PR#119 — diagnoses moved into Tools → Internal Field → "Диагнозы и состояния"
//      (standalone Diagnoses tab removed; #diagnoses redirects), claim on every card +
//      "Мои диагнозы" folder + combined 3D atlas view + Profile "Мои документы";
//      Medications green/red 3D overlay via tintRegions (Issue#2); Diet detail mobile
//      stack (Issue#3); mobile bottom-nav scoped to .dash-nav-primary (Issue#6).
// v32: PR#118 — restore NeuroMap chain links (v3/graph unions nm_links so legacy/
//      un-backfilled nodes stop flying loose) + delete→Path propagation + migration
//      047. Runtime behaviour unchanged; CACHE_NAME bump purges any stale account.html
//      so Nick's mobile Chrome stops serving a pre-PR#114 build with no chain links.
// v3: same safe runtime behaviour as v2 — the only change is the CACHE_NAME bump.
//     The OLD v1 SW wrapped EVERY GET (incl. cross-origin) in
//     respondWith(fetch(req).catch(()=>caches.match(req))). For users still controlled
//     by v1, that mangled the cross-origin DRACO decoder (gstatic wasm/worker) and the
//     jsDelivr GLB streams, so the 3D atlas layers never finished decoding → the
//     layer-loaded event never fired → infinite spinner. Bumping the version (plus
//     register({updateViaCache:'none'}) + reg.update() + a one-time controllerchange
//     reload in account.html) forces those stale v1 clients to install THIS worker,
//     which skipWaiting()s, claim()s the page, and purges every old cache.
// v39: R2 dual-bucket migration — public assets served off R2, medical documents
//      in a private bucket read via signed URLs. Backend-only; CACHE_NAME bump
//      purges any stale account.html.
// v42: PR#129 — (A) skip a survey step keeps the rest of the emotion chain;
//      (B) a diary EVENT is one Path event at its chosen date (single /v2/append,
//      no duplicate /api/diary/save insight); (5) body-atlas.js?v=36 drops the
//      procedural manikin fallback so a GLB miss shows an empty stage, never a
//      segmented outline body. Purges any stale account.html + body-atlas.js.
// v43: PR#129 follow-up (Bug 5, take 2) — the leftover translucent T-pose "мешок"
//      was the SKIN layer (body-male.glb x-ray fill), force-shown by tintRegions when
//      a med/diet targets 'skin' and un-hideable by any master toggle. The skin layer
//      is now pinned permanently invisible in toggleLayer(); body-atlas.js?v=36→v37.
// v44: External Field history — past-date + date-range views (external-field.js?v=8,
//      mycelium.css?v=17). New /api/external/history + external_field_cache (mig055).
// v45: Sports sub-section inside the Functions tab (Internal Field) — 16 sports with
//      green/red BodyAtlas tint overlay (reuses the medications path); backend
//      migration 056 (sports + diagnosis_sports) + /api/sports endpoints.
// v46: Scheduling (Part B) — schedule a function / sport / medication (frequency +
//      times + dose + dates); on-the-fly occurrences render on the Personal Path via
//      3 new layer toggles (Functions/Sports/Medications, default OFF) with distinct
//      dashed "planned" / faded "missed" markers. Migration 057 (user_schedules) +
//      /api/me/schedules CRUD + /api/me/schedule/events. evolution-path.js?v=30.
// v47: Extension requests — floating "Request addition" button on the Human-Atlas
//      tabs + modal, My-requests profile card, admin Extension queue (migration 059).
// v48: PR Library — new «Library» sub-tab in Tools (terms · articles · theories ·
//      research · functions · methods), migration 058 + api/library-seed.js, Course
//      Builder library picker, and an Anatomy-atlas function → Library cross-link.
//      Purges any stale account.html.
// v49: External Field history follow-up — fix the async race where a slower
//      earlier fetch (mode-switch → today) overwrote a newer date fetch, so the
//      Sun/etc. panel showed the wrong day. renderActive() now stamps a request
//      token (S._seq) and every async painter bails if it is stale.
//      external-field.js?v=8→v9.
// v53: Anatomical Atlas search bar (search any body region → focus) + hide-region
//      now fully invisible at opacity 0 (was a ~5% x-ray ghost). Sports precision:
//      16 sports re-tissued to per-organ groups (quadriceps/hamstrings/motor-cortex…)
//      + common_injuries — each sport links to its characteristic injuries as real
//      human_conditions, with a reverse "related sports" link on the diagnosis card.
//      Migrations 060 (tissue precision) + 061 (sport_injuries + injury conditions).
//      body-atlas.js?v=37→v38. Purges any stale account.html + body-atlas.js.
// v54: Library content pass (Feat 2) — full A4-min articles, freely-licensed
//      Wikimedia figures, bilingual EN/RU content (content.ru), a realtime
//      cross-kind search bar (/api/library/search), and +15 evidence-based
//      methods (CBT/DBT/ACT/IFS/EMDR/SE/MBSR/Vipassana/Wim Hof/TMS/
//      neurofeedback/ketamine/psilocybin/MDMA/somatic-trauma). Re-run
//      /api/run-migrations to refresh migration 058 seed. Purges stale account.html.
// v64: exercises ready-gate + Corsi cubes + EF sun horizontal timeline + NAIcons + Nastya monad map.
// v65: HA/EF/Path chrome → NAIcons; boot seed sync for exercises+Nastya.
// v72: Monad LK — every turn gets a reply; stop poll deleting follow-ups
// v71: Monad LK — collapse duplicate Persona bubbles; hide per-message tech
// v70: Monad LK — same-turn Persona reply from site runtime
// v69: Monad LK — Persona routing, hide all channel acks, no delivery bubbles
// v68: Monad chat UX — hide seed/handoff tech, human delivery status
// v67: Sketch full + Tahir handoff page
// v66: Monad multi-chat + attachments; Sketch brief from Nick handoff.
// v75: Vertical 49-cell matrix + horizontal contours-from-people; rhythm L1–L7
// v74: Vertical 7×7 uses Monad canon (Physics…Knowledge…Supersystem), live placements
// v73: LK chat answers + delete/rename; Sketch 3D atlas; Monad viz; full-width tools
// v89: Google Fonts stylesheet stays media=print until it loads, so a stalled
//      fonts.googleapis.com request cannot leave the login form unparsed.
//      System font stacks are the fallback. v88 sign-in deadline unchanged.
// v88: account entry — login form does not wait on optional viz CDNs; sign-in
//      shows immediate progress, times out at 15s, and ignores a duplicate submit.
// v86: Monad focus cross, human fn, semantic search, office scroll, sketch orbit
// v85: Monad online office + live API + SVG branches
// DOM homepage identity: mark and hero copy retained; new wordmark and eyebrow.
// Retractable DOM identity cover on the homepage (RU editorial pass).
// DOM cover: Krona One display title and simplified header/disclosure labels.
// DOM release: original cover font restored; pointer cursor capture/fallback fix.
// v94: center the localized DOM cover tab and shorten its countdown to 2.5s.
// v95: approved institute-question cover and compact facts continuation.
// v96: approved attention insight, phone composition and thin purpose tab.
var CACHE_NAME = 'na-practices-platform-1';

self.addEventListener('install', function(e) {
  self.skipWaiting();
});

self.addEventListener('activate', function(e) {
  // Drop any older cache versions
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.map(function(k){
        if (k !== CACHE_NAME) return caches.delete(k);
      }));
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(e) {
  var req = e.request;

  // 1. Only handle GET — never intercept POST/PUT/DELETE/PATCH multipart, JSON, etc.
  if (req.method !== 'GET') return;

  // 2. Only same-origin URLs. Cross-origin (Railway API, GitHub, Stripe,
  //    Google Fonts, etc.) should hit the network without our involvement.
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || req.headers.has('Authorization')) return;

  // 3. Audio files under /practices/ — cache-first for offline playback.
  if (/\.(mp3|wav|ogg|m4a|mp4)(\?|$)/i.test(url.pathname) && url.pathname.indexOf('practices') !== -1) {
    e.respondWith(
      caches.open(CACHE_NAME).then(function(cache) {
        return cache.match(req).then(function(cached) {
          if (cached) return cached;
          return fetch(req).then(function(response) {
            if (response && response.ok) {
              cache.put(req, response.clone());
            }
            return response;
          });
        });
      })
    );
    return;
  }

  // 4. Anything else (HTML, JS, CSS, images, JSON) — DO NOT call respondWith.
  //    Letting the event run without respondWith means the browser handles it
  //    natively; we never risk returning null.
});

// Pre-cache via postMessage from the page
self.addEventListener('message', function(e) {
  if (e.data && e.data.type === 'CACHE_PRACTICES') {
    var urls = Array.isArray(e.data.urls) ? e.data.urls.slice(0,100) : [];
    caches.open(CACHE_NAME).then(function(cache) {
      urls.forEach(function(url) {
        var target; try { target = new URL(url, self.location.origin); } catch { return; }
        if (target.origin !== self.location.origin || !/(^|\/)practices\//.test(target.pathname) || !/\.(mp3|wav|ogg|m4a|mp4)$/i.test(target.pathname)) return;
        cache.match(url).then(function(cached) {
          if (!cached) {
            fetch(url).then(function(resp) {
              if (resp && resp.ok) cache.put(url, resp);
            }).catch(function(){});
          }
        });
      });
    });
  }
});
