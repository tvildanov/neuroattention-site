const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { neon } = require('@neondatabase/serverless');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET;
const BCRYPT_ROUNDS = 10;
const TOKEN_EXPIRY = '12h'; // bounded, revocable bearer session; refresh-cookie migration remains separate
const SUPERADMIN_EMAILS = (process.env.SUPERADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
const SUPERADMIN_LIMIT = 2;

// ── MONAD read-only service token (GET-only) ──
const MONAD_READONLY_TOKEN = process.env.MONAD_READONLY_TOKEN || '';
const EMAIL_FROM = process.env.EMAIL_FROM || 'NeuroAttention Lab <info@neuroattention.org>';
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://dom.institute';

// ─── Nodemailer SMTP (Namecheap Private Email) ───
const nodemailer = require('nodemailer');
const SMTP_HOST = process.env.SMTP_HOST || 'mail.privateemail.com';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '465');
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
let mailTransport = null;
if (SMTP_USER && SMTP_PASS) {
  mailTransport = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS }
  });
  mailTransport.verify().then(() => console.log('SMTP connected:', SMTP_HOST)).catch(e => console.error('SMTP verify error:', e.message));
} else {
  console.warn('SMTP not configured — emails will be logged to console (dev mode)');
}

// Stripe config (optional — endpoints gracefully degrade if keys missing)
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const STRIPE_PUBLISHABLE_KEY = process.env.STRIPE_PUBLISHABLE_KEY || '';
let stripe = null;
if (STRIPE_SECRET_KEY) {
  try { stripe = require('stripe')(STRIPE_SECRET_KEY); } catch(e) { console.warn('stripe package not installed:', e.message); }
}

// ─── Send email helper (nodemailer SMTP) ───
async function sendEmail(to, subject, html) {
  if (!mailTransport) {
    console.log('══ DEV MODE: Email ══');
    console.log(`To: ${to} | Subject: ${subject}`);
    console.log('═════════════════════');
    return { dev: true };
  }
  try {
    const info = await mailTransport.sendMail({ from: EMAIL_FROM, to, subject, html });
    console.log(`Email sent to ${to} (messageId: ${info.messageId})`);
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    console.error('sendEmail error:', err.message);
    return { error: err.message };
  }
}

async function sendConfirmationEmail(email, product, sessionId) {
  if (!email) return;
  const productNames = { lab: 'NeuroAttention Lab Program', guided: 'NeuroAttention Lab — Guided Program', rehab: 'Rehabilitation Program' };
  const productName = productNames[product] || product;

  // Generate magic-link token for guest users (valid 7 days)
  let magicLinkHtml = '';
  try {
    const sql2 = neon(process.env.DATABASE_URL);
    const users = await sql2`SELECT id FROM users WHERE email = ${email.toLowerCase()} LIMIT 1`;
    if (users.length > 0) {
      const magicToken = crypto.randomBytes(32).toString('hex');
      await sql`INSERT INTO dom_auth_sessions(id,user_id,expires_at,purpose,credential_hash) VALUES (${crypto.randomUUID()},${users[0].id},now()+interval '15 minutes','magic',${crypto.createHash('sha256').update(magicToken).digest('hex')})`;
      const magicUrl = `${FRONTEND_URL}/account.html?magic=${magicToken}`;
      magicLinkHtml = `
        <div style="background:#0a1a18;border:1px solid #00e5ff44;border-radius:12px;padding:20px;margin:20px 0;text-align:center;">
          <p style="margin:0 0 12px;font-size:15px;color:#e8eaed;font-weight:600;">Войти в личный кабинет</p>
          <a href="${magicUrl}" style="display:inline-block;padding:12px 32px;background:#00e5ff;color:#0a0a0a;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px;">Открыть кабинет</a>
          <p style="margin:12px 0 0;font-size:12px;color:#999;">Ссылка одноразовая и действует 15 минут. Для постоянного доступа установите пароль в кабинете.</p>
        </div>`;
    }
  } catch (e) {
    console.error('Magic link generation error:', e.message);
  }

  const purchasedAt = new Date();
  const activationDate = new Date(purchasedAt.getTime() + 14 * 24 * 60 * 60 * 1000);
  const dateOpts = { day: 'numeric', month: 'long', year: 'numeric' };
  const purchaseStr = purchasedAt.toLocaleDateString('ru-RU', dateOpts);
  const activationStr = activationDate.toLocaleDateString('ru-RU', dateOpts);
  return sendEmail(email, `Подтверждение оплаты — ${productName}`, `
    <div style="font-family:-apple-system,sans-serif;max-width:600px;margin:0 auto;background:#fff;">
      <div style="background:#0a0a0a;padding:24px;text-align:center;">
        <h1 style="color:#00e5ff;font-size:22px;margin:0;">NeuroAttention</h1>
      </div>
      <div style="padding:32px 24px;">
        <h2 style="font-size:20px;margin-bottom:8px;color:#333;">Спасибо за покупку!</h2>
        <p style="color:#555;font-size:15px;line-height:1.6;">Ваш заказ на <strong>${productName}</strong> успешно оплачен. Вся актуальная информация по программе ниже.</p>
        <div style="background:#f0fffe;border:1px solid #00e5ff33;border-radius:12px;padding:16px;margin:20px 0;">
          <p style="margin:0;font-size:14px;color:#333;"><strong>Программа:</strong> ${productName}</p>
          <p style="margin:8px 0 0;font-size:14px;color:#333;"><strong>Дата оплаты:</strong> ${purchaseStr}</p>
          <p style="margin:8px 0 0;font-size:14px;color:#333;"><strong>Активация программы:</strong> до ${activationStr} (в течение 14 дней)</p>
          <p style="margin:8px 0 0;font-size:13px;color:#666;"><strong>ID сессии:</strong> <span style="font-family:monospace;font-size:11px;">${sessionId}</span></p>
        </div>
        <div style="background:#fff8e6;border:1px solid #ffd60044;border-radius:12px;padding:16px;margin:20px 0;">
          <p style="margin:0 0 8px;font-size:14px;color:#333;"><strong>Что будет дальше:</strong></p>
          <ol style="margin:0;padding-left:20px;color:#555;font-size:13px;line-height:1.8;">
            <li>В течение 1–3 рабочих дней с вами свяжется куратор для приветственной диагностики и обсуждения вашего запроса.</li>
            <li>До <strong>${activationStr}</strong> программа будет полностью активирована: откроется доступ к практикам, материалам и инструментам в вашем личном кабинете.</li>
            <li>Если есть срочные вопросы или необходимо изменить контактные данные — ответьте на это письмо.</li>
          </ol>
        </div>
        ${magicLinkHtml}
        <p style="color:#555;font-size:14px;line-height:1.6;">В вашем <a href="${FRONTEND_URL}/account.html" style="color:#00e5ff;">личном кабинете</a> уже виден статус приобретённой программы и таймер до активации. Дополнительные инструменты будут открываться по мере прохождения онбординга.</p>
        <p style="color:#999;font-size:13px;margin-top:24px;line-height:1.5;">NeuroAttention — не медицинский сервис. Программы носят образовательный, исследовательский и тренировочный характер. Подробнее: <a href="${FRONTEND_URL}/terms-of-service.html" style="color:#999;">Terms of Service</a> · <a href="${FRONTEND_URL}/privacy-policy.html" style="color:#999;">Privacy Policy</a>.</p>
      </div>
      <div style="background:#f8f8f8;padding:16px 24px;text-align:center;font-size:12px;color:#999;">NeuroAttention Lab LLC · <a href="${FRONTEND_URL}" style="color:#00e5ff;">dom.institute</a></div>
    </div>
  `);
}

// DB connection
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL not set');
  process.exit(1);
}
if (!JWT_SECRET) {
  console.error('JWT_SECRET not set');
  process.exit(1);
}
const sql = neon(process.env.DATABASE_URL);

// Wearable OAuth integration (Oura + WHOOP). Self-contained service; gated behind
// WEARABLES_ENABLED (default OFF). Syncs HRV/sleep/recovery into health_metrics and
// surfaces them on the Personal Path + NeuroMap. See WEARABLES-OAUTH-REPORT.md.
const wearablesSvc = require('./services/wearables');
wearablesSvc.init({ sql });

// Monad MCP client (site → Monad). Key stays server-side (MONAD_API_KEY).
const monadSvc = require('./services/monad');
const monadChat = require('./services/monad-chat');

// Load vocabulary aliases for node normalization
let vocabAliases = {};
try {
  const vocabPath = path.join(__dirname, 'neuromap-vocabulary.json');
  const vocab = JSON.parse(fs.readFileSync(vocabPath, 'utf8'));
  vocabAliases = vocab.aliases || {};
  console.log(`Loaded ${Object.keys(vocabAliases).length} vocabulary aliases`);
} catch (e) {
  console.warn('Could not load vocabulary aliases:', e.message);
}

// Normalize label: lowercase, trim, resolve aliases
function normalizeLabel(label) {
  const norm = (label || '').toLowerCase().trim();
  return vocabAliases[norm] || norm;
}

app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'private, no-store'});
  next();
});

app.use(cors({
  origin: [
    'https://neuroattention.org',
    'https://www.neuroattention.org',
    'https://dom.institute',
    'https://www.dom.institute',
    ...(process.env.NODE_ENV==='development'?['http://localhost:8080','http://127.0.0.1:8080']:[])
  ],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
// Stripe webhook needs raw body — must be BEFORE express.json()
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!stripe || !STRIPE_WEBHOOK_SECRET) {
    console.log('Stripe webhook called but keys not configured — ignoring');
    return res.json({ received: true, stub: true });
  }

  let event;
  try {
    const sig = req.headers['stripe-signature'];
    event = stripe.webhooks.constructEvent(req.body, sig, STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Stripe webhook signature verification failed:', err.message);
    return res.status(400).json({ error: 'Webhook signature verification failed' });
  }

  // Pack 21 round 3: handle refunds
  if (event.type === 'charge.refunded' || event.type === 'refund.created' || event.type === 'refund.updated') {
    try {
      const obj = event.data.object;
      const paymentIntentId = obj.payment_intent || obj.charge?.payment_intent;
      const chargeId = obj.id || obj.charge?.id;
      if (paymentIntentId) {
        await sql`UPDATE consent_log SET payment_status = 'refunded', refunded_at = now()
                  WHERE stripe_payment_intent_id = ${paymentIntentId}
                    OR stripe_charge_id = ${chargeId}`;
        console.log('Stripe webhook: marked refunded — pi:', paymentIntentId, 'charge:', chargeId);
      }
    } catch (err) {
      console.error('Stripe webhook refund DB error:', err.message);
    }
    return res.json({ received: true });
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    try {
      const meta = session.metadata || {};

      // ── Donations branch (Pack 25/26) ──
      // Distinguished by absence of a `product` metadata field AND presence of
      // a `donation_message` (which is set when the donate checkout is created).
      if (!meta.product && (meta.donation_message !== undefined || meta.donation === 'true')) {
        const donorUserId = meta.user_id || null;
        const paymentIntent = session.payment_intent || null;
        await sql`INSERT INTO donations (donor_user_id, amount_cents, currency, stripe_session_id, stripe_payment_intent_id, message)
                  VALUES (${donorUserId}, ${session.amount_total || 0}, ${session.currency || 'usd'},
                          ${session.id}, ${paymentIntent}, ${meta.donation_message || ''})`;
        if (donorUserId) {
          // Award first_donation achievement; tryAwardAchievement is defined later in the file
          // and handles the idempotency + notification fan-out.
          try { await tryAwardAchievement(donorUserId, 'first_donation', []); }
          catch (e) { console.warn('first_donation award:', e.message); }
        }
        console.log('Stripe webhook: donation recorded for session', session.id, 'user_id:', donorUserId);
        return res.json({ received: true, kind: 'donation' });
      }

      const customerEmail = session.customer_details?.email || meta.email;
      // If consent_log row missing user_id, try to backfill from email
      let userIdForLog = null;
      if (customerEmail) {
        const u = await sql`SELECT id FROM users WHERE email = ${customerEmail}`;
        if (u.length) userIdForLog = u[0].id;
      }
      // Pack 21 round 3: capture payment_intent + amount + discount details
      const paymentIntent = session.payment_intent || null;
      const discountAmount = session.total_details?.amount_discount || 0;
      const promoCode = (session.discounts && session.discounts[0]?.promotion_code) || null;
      // Update existing consent_log row payment_status
      await sql`UPDATE consent_log SET
        stripe_session_id = ${session.id},
        stripe_customer_id = ${session.customer || null},
        stripe_payment_intent_id = ${paymentIntent},
        payment_status = ${session.payment_status || 'paid'},
        amount_total = COALESCE(${session.amount_total || null}, amount_total),
        discount_amount = ${discountAmount},
        promotion_code = ${promoCode},
        user_id = COALESCE(user_id, ${userIdForLog})
        WHERE product = ${meta.product} AND email = ${customerEmail}
        AND payment_status = 'pending'
      `;
      console.log('Stripe webhook: consent_log updated for session', session.id, 'user_id:', userIdForLog);

      // Send confirmation email
      if (session.payment_status === 'paid') {
        sendConfirmationEmail(customerEmail, meta.product, session.id);
      }
    } catch (err) {
      console.error('Stripe webhook DB error:', err.message);
    }
  }

  res.json({ received: true });
});

app.use(express.json({ limit: '25mb' }));

// Multer for multipart/form-data uploads (audio practices). Uses memory storage
// because we forward the buffer straight to GitHub Contents API — no disk needed.
const multer = require('multer');
const uploadAudio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024 } // 60 MB hard cap (matches client 50 MB + headroom)
});
// Bigger uploader for stream recordings (up to ~500 MB / 30 min @ 2 Mbps)
const uploadRecording = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 500 * 1024 * 1024 }
});
// Medical documents (PR#115): PDF/JPG/PNG up to 10 MB.
const uploadMedical = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});
// Library article/research PDFs (PR Library): PDF up to 20 MB, public bucket.
const uploadLibrary = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }
});
// Monad LK chat attachments (images / PDF / small docs) — public R2 under monad-chat/
const uploadMonadChat = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 }
});

// Health check
app.get('/health', (req, res) => {
  let monadConfigured = false;
  let lkLlm = false;
  try {
    const monad = require('./services/monad');
    monadConfigured = !!(monad && typeof monad.configured === 'function' && monad.configured());
    // LLM face is hosted on monad-server, not this API. lk_llm follows Monad key.
    lkLlm = monadConfigured;
  } catch (_) { monadConfigured = !!process.env.MONAD_API_KEY; }
  res.json({ ok: true, monad_configured: monadConfigured, lk_live_reply: true, lk_llm: lkLlm, profile_config_ready: Object.keys(profileStatsConfig.profiles || {}).length > 0, profile_count: Object.keys(profileStatsConfig.profiles || {}).length });
});

// ── ONE-TIME MIGRATION ENDPOINT (remove after use) ──
app.post('/api/run-migrations', requireAuth, async (req, res) => {
  try {
    const [actor]=await sql`SELECT role FROM users WHERE id=${req.user.id}`;
    if(!actor||!['superadmin','founder'].includes(actor.role))return res.status(403).json({error:'Administrator access required'});
    // ⚠️ Critical schema columns FIRST — the course-block constructor (tool_task)
    // breaks hard without these. Kept at the very top of the pipeline so they
    // always apply even if a later (non-critical) migration statement throws and
    // aborts the rest of the run. Fully idempotent.
    await sql`ALTER TABLE course_blocks ADD COLUMN IF NOT EXISTS tool_kind TEXT`;
    await sql`ALTER TABLE course_blocks ADD COLUMN IF NOT EXISTS tool_config JSONB DEFAULT '{}'::jsonb`;
    // PR#109 (#3): session_id ties one fill-flow's events into a single path chain.
    await sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS session_id TEXT`;
    await sql`CREATE INDEX IF NOT EXISTS idx_journey_events_session ON journey_events(user_id, session_id)`;

    // ── Migration 019: fix medically-wrong anatomy seed regions (mirrors
    //    migrations/019_fix_anatomy_seed_regions.sql). Run FIRST — a pre-existing
    //    tools rename further down throws a duplicate-key on re-run and aborts the
    //    rest of the pipeline, so these must apply before that point. Wrapped in
    //    try/catch: idempotent UPDATE…WHERE slug, no-op if the anatomy tables
    //    aren't seeded yet (fresh DB) — never aborts the run. Only the 11 listed
    //    rows; medically-correct rows (brain/cardio/neuro/psych/…) untouched.
    try {
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['stomach','medulla']::text[] WHERE slug = 'gastritis'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['oesophagus','stomach','medulla']::text[] WHERE slug = 'gerd'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['small-intestine','large-intestine']::text[] WHERE slug = 'crohns'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['large-intestine','medulla']::text[] WHERE slug = 'ibs'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['pancreas','hypothalamus','liver']::text[] WHERE slug = 'type1-diabetes'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['pancreas','hypothalamus','liver','kidneys']::text[] WHERE slug = 'type2-diabetes'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['thyroid-gland']::text[] WHERE slug = 'hyperthyroidism'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['thyroid-gland']::text[] WHERE slug = 'hypothyroidism'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['nose']::text[] WHERE slug = 'allergic-rhinitis'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['hip']::text[] WHERE slug = 'hip-osteoarthritis'`;
      await sql`UPDATE anatomy_functions SET region_ids = ARRAY['stomach','small-intestine','large-intestine','medulla','hypothalamus','liver']::text[] WHERE slug = 'digestion'`;
    } catch (e) { console.error('migration 019 (anatomy seed fix):', e.message); }

    // ── Migration 020: strip stray central/brain regions from NON-neuro
    //    conditions (mirrors migrations/020_strip_brain_from_nonbrain.sql). The
    //    affected_region_ids should be the locally affected organs only — medulla/
    //    hypothalamus are autonomic regulators, not the lesion. Run BEFORE the
    //    tools rename (which throws on re-run). Idempotent; only these 8 rows.
    //    Neuro/psych conditions keep their brain regions (untouched).
    try {
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['stomach']::text[] WHERE slug = 'gastritis'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['oesophagus','stomach']::text[] WHERE slug = 'gerd'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['large-intestine']::text[] WHERE slug = 'ibs'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['lungs']::text[] WHERE slug = 'asthma'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['lungs']::text[] WHERE slug = 'copd'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['pancreas','liver']::text[] WHERE slug = 'type1-diabetes'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['pancreas','liver','kidneys']::text[] WHERE slug = 'type2-diabetes'`;
      await sql`UPDATE human_conditions SET affected_region_ids = ARRAY['heart','kidneys']::text[] WHERE slug = 'hypertension'`;
    } catch (e) { console.error('migration 020 (strip brain from non-neuro):', e.message); }

    // ── External Field tool (objective environmental signals) ──
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS location_lat DOUBLE PRECISION`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS location_lon DOUBLE PRECISION`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS location_city TEXT`;
    // PR4 (4.4): country captured at registration alongside city/lat/lon.
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS location_country TEXT`;
    // soft-delete: superadmin marks a user deleted; a cron hard-deletes after 1h.
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`;
    await sql`CREATE TABLE IF NOT EXISTS audit_log (
      id BIGSERIAL PRIMARY KEY, actor_user_id UUID, action TEXT NOT NULL,
      target_user_id UUID, detail JSONB DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS external_signal_events (
      id BIGSERIAL PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      layer TEXT NOT NULL CHECK (layer IN ('sun','moon','earth','weather','cosmos','social','experimental')),
      source TEXT NOT NULL,
      source_url TEXT,
      event_type TEXT,
      title TEXT,
      description TEXT,
      timestamp TIMESTAMPTZ NOT NULL,
      start_time TIMESTAMPTZ,
      end_time TIMESTAMPTZ,
      severity TEXT,
      location_scope TEXT CHECK (location_scope IN ('global','local','regional')),
      latitude DOUBLE PRECISION,
      longitude DOUBLE PRECISION,
      dedup_key TEXT,
      raw_payload JSONB,
      created_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_ese_user_time ON external_signal_events (user_id, timestamp DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_ese_layer_time ON external_signal_events (layer, timestamp DESC)`;
    // dedup_key makes the poller idempotent (same external event never doubles)
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_ese_dedup ON external_signal_events (dedup_key) WHERE dedup_key IS NOT NULL`;
    // Nick P6-final: the Cosmos (LIGO/Virgo GW) layer is RETIRED. Purge every
    // historical cosmos row (was: only the GraceDB MDC/Test replays). No new
    // cosmos events are ingested (gracedb source + poller entry removed). The
    // layer value stays in the CHECK constraint — harmless, and dropping a CHECK
    // value would need a table rewrite for zero benefit once the rows are gone.
    try { await sql`DELETE FROM external_signal_events WHERE layer = 'cosmos'`; } catch (e) {}
    await sql`CREATE TABLE IF NOT EXISTS external_field_subscriptions (
      user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      config JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS external_field_notifications (
      id BIGSERIAL PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      event_id BIGINT REFERENCES external_signal_events(id) ON DELETE CASCADE,
      layer TEXT NOT NULL,
      title TEXT,
      body TEXT,
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_efn_user ON external_field_notifications (user_id, created_at DESC)`;

    // Migration 003: Add role column
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user'`;
    await sql`CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)`;

    // Migration 004: Password resets table
    await sql`CREATE TABLE IF NOT EXISTS password_resets (
      token TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      used BOOLEAN DEFAULT false,
      created_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id)`;

    // Also add last_login_at if missing
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`;

    // Migration 005: NeuroMap entries table
    await sql`CREATE TABLE IF NOT EXISTS neuro_map_entries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date_key TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_neuromap_user ON neuro_map_entries(user_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_neuromap_user_date ON neuro_map_entries(user_id, date_key)`;

    // Migration 006: Diary, Calendar Events, Course Progress tables
    await sql`CREATE TABLE IF NOT EXISTS neuro_resource_diary (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date_key TEXT NOT NULL,
      text TEXT NOT NULL,
      comment TEXT DEFAULT '',
      plus_count INT DEFAULT 0,
      minus_count INT DEFAULT 0,
      time TEXT DEFAULT '',
      created_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_diary_user ON neuro_resource_diary(user_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_diary_user_date ON neuro_resource_diary(user_id, date_key)`;

    await sql`CREATE TABLE IF NOT EXISTS calendar_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date_key TEXT NOT NULL,
      time TEXT DEFAULT '',
      title TEXT NOT NULL,
      event_type TEXT DEFAULT '',
      duration TEXT DEFAULT '',
      done BOOLEAN DEFAULT false,
      done_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_cal_events_user ON calendar_events(user_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_cal_events_user_date ON calendar_events(user_id, date_key)`;

    await sql`CREATE TABLE IF NOT EXISTS course_progress (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      status TEXT DEFAULT 'locked',
      progress_pct INT DEFAULT 0,
      completed_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE(user_id, item_type, item_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_progress_user ON course_progress(user_id)`;

    // Migration 007: NeuroMap graph tables — nm_nodes + nm_links
    await sql`CREATE TABLE IF NOT EXISTS nm_nodes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      label TEXT NOT NULL,
      normalized_label TEXT NOT NULL,
      valence TEXT NOT NULL DEFAULT 'neutral',
      count INT NOT NULL DEFAULT 1,
      last_seen_at TIMESTAMPTZ DEFAULT now(),
      metadata JSONB DEFAULT '{}',
      created_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE(user_id, type, normalized_label, valence)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_nm_nodes_user ON nm_nodes(user_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_nm_nodes_user_type ON nm_nodes(user_id, type)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_nm_nodes_last_seen ON nm_nodes(user_id, last_seen_at DESC)`;

    await sql`CREATE TABLE IF NOT EXISTS nm_links (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_node_id UUID NOT NULL REFERENCES nm_nodes(id) ON DELETE CASCADE,
      to_node_id UUID NOT NULL REFERENCES nm_nodes(id) ON DELETE CASCADE,
      count INT NOT NULL DEFAULT 1,
      last_seen_at TIMESTAMPTZ DEFAULT now(),
      created_at TIMESTAMPTZ DEFAULT now(),
      UNIQUE(user_id, from_node_id, to_node_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_nm_links_user ON nm_links(user_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_nm_links_from ON nm_links(from_node_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_nm_links_to ON nm_links(to_node_id)`;

    // Migration 035 (PR#96 Phase 3.2-3.4): cross-link sessions. Tracks which
    // nm_nodes participated in a single cross-link flow (one Sensation/Diary/
    // Emotion chain that the user explicitly chained together). When a later
    // append/sensation save carries the same session_id, the new nodes get linked
    // to every node already registered under that session — so a diary event,
    // its emotion walkthrough chain, and any sensations all end up one connected
    // component on the NeuroMap. Nodes are deduplicated/upserted (shared across
    // sessions), so session membership lives here, NOT on nm_nodes.
    await sql`CREATE TABLE IF NOT EXISTS nm_session_nodes (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      node_id UUID NOT NULL REFERENCES nm_nodes(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT now(),
      PRIMARY KEY (user_id, session_id, node_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_nm_session_nodes_lookup ON nm_session_nodes(user_id, session_id)`;

    // Migration 010: test_results
    await sql`CREATE TABLE IF NOT EXISTS test_results (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      profile TEXT NOT NULL,
      answers JSONB NOT NULL,
      scores JSONB NOT NULL,
      completed_at TIMESTAMPTZ DEFAULT NOW()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_test_user ON test_results(user_id, completed_at DESC)`;

    // Migration 011: user_stats for RPG dashboard
    await sql`CREATE TABLE IF NOT EXISTS user_stats (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE UNIQUE,
      stats JSONB NOT NULL DEFAULT '{}'::jsonb,
      world_model_coherence SMALLINT NOT NULL DEFAULT 1,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_user_stats_user ON user_stats(user_id)`;

    // Migration 012: avatar_url column on users
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT`;

    // Migration 013: rehab columns on test_results
    await sql`ALTER TABLE test_results ADD COLUMN IF NOT EXISTS rehab_flag BOOLEAN DEFAULT false`;
    await sql`ALTER TABLE test_results ADD COLUMN IF NOT EXISTS rehab_conditions TEXT[] DEFAULT '{}'`;
    await sql`ALTER TABLE test_results ADD COLUMN IF NOT EXISTS rehab_other_description TEXT DEFAULT ''`;

    // Migration 014: rehab_applications table
    await sql`CREATE TABLE IF NOT EXISTS rehab_applications (
      id SERIAL PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      city TEXT NOT NULL,
      phone TEXT NOT NULL,
      age INTEGER NOT NULL CHECK (age > 0 AND age < 120),
      description TEXT NOT NULL,
      rehab_conditions TEXT[] DEFAULT '{}',
      rehab_other_description TEXT DEFAULT '',
      status TEXT DEFAULT 'new',
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_rehab_app_status ON rehab_applications(status)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_rehab_app_created ON rehab_applications(created_at DESC)`;

    // Migration 015: consent_log table
    await sql`CREATE TABLE IF NOT EXISTS consent_log (
      id SERIAL PRIMARY KEY,
      stripe_session_id TEXT,
      stripe_customer_id TEXT,
      product TEXT NOT NULL,
      email TEXT,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      consent_tos BOOLEAN DEFAULT false,
      consent_privacy BOOLEAN DEFAULT false,
      consent_digital BOOLEAN DEFAULT false,
      consent_rehab BOOLEAN,
      amount_total INTEGER DEFAULT 0,
      currency TEXT DEFAULT 'usd',
      payment_status TEXT DEFAULT 'pending',
      consent_timestamp TIMESTAMP,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_consent_log_product ON consent_log(product)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_consent_log_email ON consent_log(email)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_consent_log_created ON consent_log(created_at DESC)`;
    // Pack 21 round 3: add columns for payment_intent / charge / refund metadata
    await sql`ALTER TABLE consent_log ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT`;
    await sql`ALTER TABLE consent_log ADD COLUMN IF NOT EXISTS stripe_charge_id TEXT`;
    await sql`ALTER TABLE consent_log ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMP`;
    await sql`ALTER TABLE consent_log ADD COLUMN IF NOT EXISTS discount_amount INTEGER DEFAULT 0`;
    await sql`ALTER TABLE consent_log ADD COLUMN IF NOT EXISTS promotion_code TEXT`;
    await sql`CREATE INDEX IF NOT EXISTS idx_consent_log_pi ON consent_log(stripe_payment_intent_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_consent_log_session ON consent_log(stripe_session_id)`;
    // Dedupe consent_log rows that share the same stripe_session_id (keep newest)
    await sql`DELETE FROM consent_log
              WHERE id NOT IN (
                SELECT MAX(id) FROM consent_log
                WHERE stripe_session_id IS NOT NULL AND stripe_session_id <> ''
                GROUP BY stripe_session_id
              )
              AND stripe_session_id IS NOT NULL AND stripe_session_id <> ''`;
    // Unique constraint to prevent future duplicates per session
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_consent_log_session ON consent_log(stripe_session_id) WHERE stripe_session_id IS NOT NULL AND stripe_session_id <> ''`;

    // Migration 016: practices table
    await sql`CREATE TABLE IF NOT EXISTS practices (
      id SERIAL PRIMARY KEY,
      slug TEXT NOT NULL,
      block_id TEXT NOT NULL,
      lang TEXT NOT NULL DEFAULT 'ru',
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      audio_url TEXT NOT NULL,
      duration_seconds INTEGER DEFAULT 0,
      order_idx INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_practices_block_lang ON practices(block_id, lang)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_practices_slug ON practices(slug)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_practices_order ON practices(block_id, lang, order_idx)`;

    // Migration 017: practice_blocks — composable parts of a practice (audio_part / text / image / video / link / sensation_entry / comment_prompt / question_choice)
    await sql`CREATE TABLE IF NOT EXISTS practice_blocks (
      id SERIAL PRIMARY KEY,
      practice_id INTEGER REFERENCES practices(id) ON DELETE CASCADE,
      order_idx INTEGER NOT NULL DEFAULT 0,
      type TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      xp_reward INTEGER DEFAULT 50,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_practice_blocks_practice ON practice_blocks(practice_id, order_idx)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_practice_blocks_type ON practice_blocks(type)`;

    // Migration 018: practice_block_completion — per-user progress tracking
    await sql`CREATE TABLE IF NOT EXISTS practice_block_completion (
      id SERIAL PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      block_id INTEGER REFERENCES practice_blocks(id) ON DELETE CASCADE,
      practice_id INTEGER REFERENCES practices(id) ON DELETE CASCADE,
      completed_at TIMESTAMP DEFAULT now(),
      duration_seconds INTEGER,
      payload_response JSONB
    )`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_pbc_unique ON practice_block_completion(user_id, block_id)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_pbc_user ON practice_block_completion(user_id, completed_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_pbc_practice ON practice_block_completion(user_id, practice_id)`;

    // Migration 019: vocab_terms — unified vocabulary for sensations / body locations / emotions / etc., editable via admin
    await sql`CREATE TABLE IF NOT EXISTS vocab_terms (
      id SERIAL PRIMARY KEY,
      category TEXT NOT NULL,
      slug TEXT NOT NULL,
      label_ru TEXT NOT NULL,
      label_en TEXT NOT NULL,
      label_es TEXT NOT NULL,
      polarity_strength NUMERIC(4,2),
      order_idx INTEGER DEFAULT 0,
      is_active BOOLEAN DEFAULT true,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_vocab_cat_slug ON vocab_terms(category, slug)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_vocab_active ON vocab_terms(category, is_active, order_idx)`;
    // PR4 (4.1/4.2): icon key (resolved client-side) + who added a user-created term.
    await sql`ALTER TABLE vocab_terms ADD COLUMN IF NOT EXISTS icon TEXT`;
    await sql`ALTER TABLE vocab_terms ADD COLUMN IF NOT EXISTS created_by UUID`;

    // Seed sensations (28 terms)
    const sensSeed = [
      ['heat','жар','heat','calor'],
      ['warmth','тепло','warmth','calidez'],
      ['coolness','прохлада','coolness','frescor'],
      ['cold','холод','cold','frío'],
      ['pressure','давление','pressure','presión'],
      ['heaviness','тяжесть','heaviness','pesadez'],
      ['lightness','лёгкость','lightness','ligereza'],
      ['pulsation','пульсация','pulsation','pulsación'],
      ['vibration','вибрация','vibration','vibración'],
      ['pain','боль','pain','dolor'],
      ['swelling','набухание','swelling','hinchazón'],
      ['tickling','щекотка','tickling','cosquilleo'],
      ['electric_like','электроподобные ощущения','electric-like sensations','sensaciones eléctricas'],
      ['tingling','покалывания','tingling','hormigueo'],
      ['weight','вес','weight','peso'],
      ['flowing','стекание','flowing','fluir'],
      ['deepening','углубление','deepening','profundización'],
      ['softness','мягкость','softness','suavidad'],
      ['hardness','твердость','hardness','dureza'],
      ['density','плотность','density','densidad'],
      ['seeping','просачивание','seeping','filtración'],
      ['expanding','увеличение','expanding','aumento'],
      ['shrinking','уменьшение','shrinking','disminución'],
      ['broadening','расширение','broadening','ensanchamiento'],
      ['narrowing','сужение','narrowing','estrechamiento'],
      ['permeability','проницаемость','permeability','permeabilidad'],
      ['moisture','влажность','moisture','humedad'],
      ['dryness','сухость','dryness','sequedad']
    ];
    for (let i = 0; i < sensSeed.length; i++) {
      const [slug, ru, en, es] = sensSeed[i];
      await sql`INSERT INTO vocab_terms (category, slug, label_ru, label_en, label_es, order_idx)
                VALUES ('sensation', ${slug}, ${ru}, ${en}, ${es}, ${i})
                ON CONFLICT (category, slug) DO NOTHING`;
    }

    // Seed body locations (44 terms)
    const bodySeed = [
      ['body','тело','body','cuerpo'],
      ['head','голова','head','cabeza'],
      ['right_leg','правая нога','right leg','pierna derecha'],
      ['left_leg','левая нога','left leg','pierna izquierda'],
      ['right_arm','правая рука','right arm','brazo derecho'],
      ['left_arm','левая рука','left arm','brazo izquierdo'],
      ['belly','живот','belly','vientre'],
      ['neck','шея','neck','cuello'],
      ['chest','грудь','chest','pecho'],
      ['back','спина','back','espalda'],
      ['right_palm','правая ладонь','right palm','palma derecha'],
      ['left_palm','левая ладонь','left palm','palma izquierda'],
      ['right_hand_fingers','пальцы правой руки','right hand fingers','dedos de la mano derecha'],
      ['left_hand_fingers','пальцы левой руки','left hand fingers','dedos de la mano izquierda'],
      ['right_foot_toes','пальцы правой ноги','right foot toes','dedos del pie derecho'],
      ['left_foot_toes','пальцы левой ноги','left foot toes','dedos del pie izquierdo'],
      ['heart','сердце','heart','corazón'],
      ['brain','мозг','brain','cerebro'],
      ['mid_brain','середина мозга','mid-brain','centro del cerebro'],
      ['brain_surface','поверхность мозга','brain surface','superficie cerebral'],
      ['lungs','лёгкие','lungs','pulmones'],
      ['stomach','желудок','stomach','estómago'],
      ['perineum','промежность','perineum','perineo'],
      ['pelvis','таз','pelvis','pelvis'],
      ['thighs','бёдра','thighs','muslos'],
      ['shins','голени','shins','espinillas'],
      ['knees','колени','knees','rodillas'],
      ['crown','макушка','crown of head','coronilla'],
      ['face','лицо','face','rostro'],
      ['eyes','глаза','eyes','ojos'],
      ['ears','уши','ears','oídos'],
      ['whole_body','всё тело','whole body','todo el cuerpo'],
      ['mouth','рот','mouth','boca'],
      ['teeth','зубы','teeth','dientes'],
      ['chin','подбородок','chin','mentón'],
      ['behind_back','за спиной','behind the back','detrás de la espalda'],
      ['front_body','перед телом','in front of body','frente al cuerpo'],
      ['above_head','над головой','above the head','sobre la cabeza'],
      ['under_feet','под стопами','under the feet','bajo los pies'],
      ['hand_fingertips','кончики пальцев рук','hand fingertips','puntas de los dedos de las manos'],
      ['foot_fingertips','кончики пальцев ног','foot fingertips','puntas de los dedos de los pies'],
      ['spine','позвоночник','spine','columna vertebral'],
      ['sacrum','крестец','sacrum','sacro'],
      ['coccyx','копчик','coccyx','cóccix']
    ];
    for (let i = 0; i < bodySeed.length; i++) {
      const [slug, ru, en, es] = bodySeed[i];
      await sql`INSERT INTO vocab_terms (category, slug, label_ru, label_en, label_es, order_idx)
                VALUES ('body_location', ${slug}, ${ru}, ${en}, ${es}, ${i})
                ON CONFLICT (category, slug) DO NOTHING`;
    }

    // Migration 020: XP system
    await sql`CREATE TABLE IF NOT EXISTS xp_events (
      id SERIAL PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL,
      source TEXT NOT NULL,
      source_ref_id INTEGER,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_xp_events_user ON xp_events(user_id, created_at DESC)`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS total_xp INTEGER DEFAULT 0`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS current_level INTEGER DEFAULT 1`;

    // ── PACK 23: Diagnostic form templates ──
    // Templates: a default (owner_user_id NULL) plus per-specialist clones.
    await sql`CREATE TABLE IF NOT EXISTS diagnostic_templates (
      id SERIAL PRIMARY KEY,
      owner_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT 'Базовая диагностика',
      is_default BOOLEAN DEFAULT false,
      cloned_from INTEGER REFERENCES diagnostic_templates(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_diag_tpl_owner ON diagnostic_templates(owner_user_id)`;

    await sql`CREATE TABLE IF NOT EXISTS diagnostic_items (
      id SERIAL PRIMARY KEY,
      template_id INTEGER REFERENCES diagnostic_templates(id) ON DELETE CASCADE,
      order_idx INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT 'question',
      response_type TEXT NOT NULL DEFAULT 'text',
      label_ru TEXT NOT NULL DEFAULT '',
      label_en TEXT NOT NULL DEFAULT '',
      label_es TEXT NOT NULL DEFAULT '',
      hint_ru TEXT DEFAULT '',
      hint_en TEXT DEFAULT '',
      hint_es TEXT DEFAULT '',
      options JSONB,
      is_required BOOLEAN DEFAULT false,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_diag_items_tpl ON diagnostic_items(template_id, order_idx)`;

    await sql`CREATE TABLE IF NOT EXISTS diagnostic_sessions (
      id SERIAL PRIMARY KEY,
      template_id INTEGER REFERENCES diagnostic_templates(id) ON DELETE SET NULL,
      specialist_id UUID REFERENCES users(id) ON DELETE SET NULL,
      client_id UUID REFERENCES users(id) ON DELETE SET NULL,
      client_email TEXT,
      client_name TEXT,
      started_at TIMESTAMP DEFAULT now(),
      completed_at TIMESTAMP,
      responses JSONB,
      notes TEXT
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_diag_sess_specialist ON diagnostic_sessions(specialist_id, started_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_diag_sess_client ON diagnostic_sessions(client_id)`;

    // Seed default template once (only if no defaults exist yet)
    const [hasDefault] = await sql`SELECT id FROM diagnostic_templates WHERE is_default = true LIMIT 1`;
    if (!hasDefault) {
      const [defTpl] = await sql`INSERT INTO diagnostic_templates (owner_user_id, name, is_default)
                                  VALUES (NULL, 'Базовая диагностика', true) RETURNING id`;
      const tplId = defTpl.id;
      // Tahir's 24 questions
      const questions = [
        { ru: 'Имя', en: 'Name', es: 'Nombre', type: 'text' },
        { ru: 'Возраст', en: 'Age', es: 'Edad', type: 'number' },
        { ru: 'Живёте в городе или ближе к природе?', en: 'Live in a city or closer to nature?', es: '¿Vives en la ciudad o más cerca de la naturaleza?', type: 'choice', options: [{ru:'Город',en:'City',es:'Ciudad'},{ru:'Природа',en:'Nature',es:'Naturaleza'},{ru:'Смешанно',en:'Mixed',es:'Mixto'}] },
        { ru: 'Род деятельности', en: 'Occupation', es: 'Ocupación', type: 'text' },
        { ru: 'Оцени по 10-балльной шкале удовлетворённость в настоящем моменте: Работа, Семья, Здоровье, Отдых (не саморазвитие), Друзья, Хобби, Саморазвитие, Духовность (Контакт с собой)', en: 'Rate present-moment satisfaction on a 10-point scale across: Work, Family, Health, Rest (not self-development), Friends, Hobby, Self-development, Spirituality (contact with self)', es: 'Califica del 1 al 10 tu satisfacción actual en: Trabajo, Familia, Salud, Descanso (no autodesarrollo), Amigos, Hobbies, Autodesarrollo, Espiritualidad (contacto contigo mismo)', type: 'scale_grid', options: { rows: [
          {ru:'Работа',en:'Work',es:'Trabajo'},{ru:'Семья',en:'Family',es:'Familia'},{ru:'Здоровье',en:'Health',es:'Salud'},{ru:'Отдых',en:'Rest',es:'Descanso'},{ru:'Друзья',en:'Friends',es:'Amigos'},{ru:'Хобби',en:'Hobby',es:'Hobby'},{ru:'Саморазвитие',en:'Self-development',es:'Autodesarrollo'},{ru:'Духовность',en:'Spirituality',es:'Espiritualidad'}
        ], min: 1, max: 10 } },
        { ru: 'Есть ли хронические заболевания / перенесённые тяжёлые травмы или болезни?', en: 'Any chronic conditions or serious past injuries / illnesses?', es: '¿Enfermedades crónicas o traumas/enfermedades graves pasadas?', type: 'multiline' },
        { ru: 'Есть ли зависимости?', en: 'Any addictions?', es: '¿Tienes adicciones?', type: 'multiline' },
        { ru: 'Есть ли что-то, что вас беспокоит по вашему здоровью / физическому или ментальному состоянию?', en: 'Anything bothering you about your health, physical or mental state?', es: '¿Algo que te preocupe sobre tu salud, estado físico o mental?', type: 'multiline' },
        { ru: 'Как вы считаете, вы пессимист, реалист или оптимист?', en: 'Do you consider yourself a pessimist, realist or optimist?', es: '¿Te consideras pesimista, realista u optimista?', type: 'choice', options: [{ru:'Пессимист',en:'Pessimist',es:'Pesimista'},{ru:'Реалист',en:'Realist',es:'Realista'},{ru:'Оптимист',en:'Optimist',es:'Optimista'}] },
        { ru: 'Сталкивались ли вы с ухудшением когнитивных способностей? Внимание, память, рассеянность, забывчивость', en: 'Have you experienced cognitive decline? Attention, memory, distractibility, forgetfulness', es: '¿Has experimentado deterioro cognitivo? Atención, memoria, distracción, olvidos', type: 'multiline' },
        { ru: 'Много ли стресса в вашей жизни?', en: 'Is there a lot of stress in your life?', es: '¿Hay mucho estrés en tu vida?', type: 'multiline' },
        { ru: 'Считаете себя стрессоустойчивым? Оценка по 10 баллам', en: 'Do you consider yourself stress-resilient? Rate 1–10', es: '¿Te consideras resiliente al estrés? Califica 1-10', type: 'scale', options: { min: 1, max: 10 } },
        { ru: 'Считаете своё повседневное состояние стабильным? (Если нет — что именно нестабильно?)', en: 'Do you consider your daily state stable? (If not — what specifically is unstable?)', es: '¿Consideras tu estado diario estable? (Si no, ¿qué es inestable?)', type: 'multiline' },
        { ru: 'Занимаетесь физической активностью?', en: 'Do you do physical activity?', es: '¿Haces actividad física?', type: 'multiline' },
        { ru: 'Активность ума по 10-балльной шкале', en: 'Mental activity on a 10-point scale', es: 'Actividad mental en una escala de 10', type: 'scale', options: { min: 1, max: 10 } },
        { ru: 'Бывает ли у вас, что вы проснулись уже уставшим?', en: 'Do you ever wake up already tired?', es: '¿Te despiertas ya cansado a veces?', type: 'multiline' },
        { ru: 'Часто ли вы испытываете ощущение тревоги / волнения / беспокойства?', en: 'Do you often feel anxiety / worry / unease?', es: '¿Sientes a menudo ansiedad / preocupación / inquietud?', type: 'multiline' },
        { ru: 'Ваша работа — это то, что вы любите?', en: 'Is your work something you love?', es: '¿Es tu trabajo algo que amas?', type: 'multiline' },
        { ru: 'Вы любите себя?', en: 'Do you love yourself?', es: '¿Te amas a ti mismo?', type: 'multiline' },
        { ru: 'Как вы считаете, вы управляете своей жизнью?', en: 'Do you feel you are in charge of your own life?', es: '¿Sientes que controlas tu vida?', type: 'multiline' },
        { ru: 'Удовлетворены ли своей жизнью?', en: 'Are you satisfied with your life?', es: '¿Estás satisfecho con tu vida?', type: 'multiline' },
        { ru: 'Вы счастливы?', en: 'Are you happy?', es: '¿Eres feliz?', type: 'multiline' },
        { ru: 'Что для вас счастье?', en: 'What does happiness mean to you?', es: '¿Qué es la felicidad para ti?', type: 'multiline' },
        { ru: 'Есть ли у вас мечта?', en: 'Do you have a dream?', es: '¿Tienes un sueño?', type: 'multiline' }
      ];
      // Tahir's 13 tasks
      const tasks = [
        { ru: 'Тест естественного дыхания на минуту (загибайте палец на каждом вдохе и каждом выдохе)', en: 'One-minute natural breathing test (bend a finger on each inhale and each exhale)', es: 'Prueba de respiración natural de un minuto (dobla un dedo en cada inhalación y exhalación)' },
        { ru: 'Дыхание 360 — следим, как расширяются рёбра во все стороны (куда меньше всего расширяются?)', en: '360° breathing — observe how the ribs expand in all directions (where do they expand least?)', es: 'Respiración 360° — observa cómo se expanden las costillas en todas direcciones (¿dónde menos?)' },
        { ru: 'Задержка дыхания на выдохе', en: 'Breath hold after exhale', es: 'Retención de la respiración tras exhalar' },
        { ru: 'Сядьте прямо, вниманием пробегитесь по телу и скажите, где ощущаете основное напряжение / тяжесть / усталость? (Плечи, глаза, затылок, живот, спина и т.д.)', en: 'Sit upright, scan the body with attention and report where you feel the main tension / heaviness / fatigue (Shoulders, eyes, back of head, belly, back, etc.)', es: 'Siéntate erguido, recorre el cuerpo con la atención e indica dónde sientes la tensión / pesadez / fatiga principal (Hombros, ojos, nuca, abdomen, espalda, etc.)' },
        { ru: 'Движение глаз по горизонтали (медленно) — влево, вправо', en: 'Slow horizontal eye movements — left, right', es: 'Movimientos oculares horizontales lentos — izquierda, derecha' },
        { ru: 'Фиксация глаз на одной точке 30 секунд', en: 'Fix eyes on a single point for 30 seconds', es: 'Fija la mirada en un punto durante 30 segundos' },
        { ru: 'Нарисуйте спираль (правой и левой рукой)', en: 'Draw a spiral (with right and left hand)', es: 'Dibuja una espiral (con la mano derecha y la izquierda)' },
        { ru: 'Поворот головы по 8 направлениям (глаза зафиксированы на одной точке)', en: 'Head turns in 8 directions (eyes fixed on one point)', es: 'Giros de cabeza en 8 direcciones (ojos fijos en un punto)' },
        { ru: 'Стоя на одной ноге, носок второй ноги опущен — поворот головы по 8 направлениям', en: 'Standing on one leg with the other toe pointed down — head turns in 8 directions', es: 'De pie sobre una pierna, con la punta del otro pie hacia abajo — gira la cabeza en 8 direcciones' },
        { ru: 'Стоим на одной ноге 30 сек (голову плавно поворачиваем влево-вправо), меняем ногу', en: 'Stand on one leg 30s (smoothly turning the head left–right), switch legs', es: 'De pie sobre una pierna 30 s (girando suavemente la cabeza izquierda-derecha), cambia de pierna' },
        { ru: 'Медленный наклон, округляя позвонок за позвонком, и такой же медленный подъём', en: 'Slow forward bend rolling vertebra by vertebra, and equally slow rise', es: 'Inclinación lenta hacia delante vértebra por vértebra, y subida igualmente lenta' },
        { ru: 'Шаг на месте с закрытыми глазами — 50 шагов', en: 'March in place with eyes closed — 50 steps', es: 'Marcha en el lugar con ojos cerrados — 50 pasos' },
        { ru: 'Дополнительное наблюдение специалиста', en: 'Additional specialist observation', es: 'Observación adicional del especialista' }
      ];
      let idx = 0;
      for (const q of questions) {
        await sql`INSERT INTO diagnostic_items (template_id, order_idx, kind, response_type, label_ru, label_en, label_es, options)
                  VALUES (${tplId}, ${idx}, 'question', ${q.type}, ${q.ru}, ${q.en}, ${q.es}, ${q.options ? JSON.stringify(q.options) : null})`;
        idx++;
      }
      for (const t of tasks) {
        await sql`INSERT INTO diagnostic_items (template_id, order_idx, kind, response_type, label_ru, label_en, label_es)
                  VALUES (${tplId}, ${idx}, 'task', 'multiline', ${t.ru}, ${t.en}, ${t.es})`;
        idx++;
      }
      console.log('Seeded default diagnostic template id=' + tplId + ' with ' + idx + ' items');
    }

    // ── PACK 24: Course Constructor ──
    await sql`CREATE TABLE IF NOT EXISTS courses (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name_ru TEXT NOT NULL DEFAULT '',
      name_en TEXT NOT NULL DEFAULT '',
      name_es TEXT NOT NULL DEFAULT '',
      description_ru TEXT DEFAULT '',
      description_en TEXT DEFAULT '',
      description_es TEXT DEFAULT '',
      cover_url TEXT DEFAULT '',
      program_access TEXT[] DEFAULT '{}',
      is_published BOOLEAN DEFAULT FALSE,
      order_idx INTEGER DEFAULT 0,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_courses_published ON courses(is_published, order_idx)`;

    // ── Tool access (017): tools catalogue + per-course grants ──
    await sql`CREATE TABLE IF NOT EXISTS tools (
      id SERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name_ru TEXT, name_en TEXT, name_es TEXT,
      description_ru TEXT, description_en TEXT, description_es TEXT,
      icon_url TEXT,
      is_free_default BOOLEAN DEFAULT FALSE,
      order_idx INTEGER DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS course_tools (
      course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      tool_id INTEGER REFERENCES tools(id) ON DELETE CASCADE,
      PRIMARY KEY (course_id, tool_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_course_tools_tool ON course_tools(tool_id)`;
    // Seed catalogue — existing tools free (no behaviour change); anatomy gated.
    await sql`INSERT INTO tools (code, name_ru, name_en, name_es, description_ru, description_en, description_es, is_free_default, order_idx) VALUES
      ('neuromap','NeuroMap','NeuroMap','NeuroMap','Граф ваших состояний и связей.','Graph of your states and links.','Grafo de tus estados y enlaces.',TRUE,1),
      ('sensation-map','Карта ощущений','Sensation Map','Mapa de sensaciones','Где и что вы чувствуете в теле.','Where and what you feel in the body.','Dónde y qué sientes en el cuerpo.',TRUE,2),
      ('diary','Дневник','Diary','Diario','Дневник нейроресурса.','Neuro-resource diary.','Diario de neurorrecurso.',TRUE,3),
      ('point-ab','Точка А → B','Point A → B','Punto A → B','Карта перехода из точки А в точку B.','Map your shift from point A to B.','Mapa de tu cambio de A a B.',TRUE,4),
      ('external-field','External Field','External Field','External Field','Объективные сигналы внешней среды.','Objective environmental signals.','Señales objetivas del entorno.',TRUE,5),
      ('evolution-path','Путь развития','Evolution Path','Camino de evolución','Ваш персональный путь развития.','Your personal evolution path.','Tu camino de evolución personal.',TRUE,6)
      ON CONFLICT (code) DO NOTHING`;
    // NOTE: legacy 'anatomy-atlas' is intentionally NOT seeded here — it is renamed
    // to 'human-atlas' below (id/grants preserved) and the canonical 'human-atlas'
    // row is inserted right after. Re-seeding it made the runner non-idempotent:
    // on re-run it re-created 'anatomy-atlas', then the rename below collided with
    // the existing 'human-atlas' (duplicate key) and aborted every later migration.
    // PACK F: consolidate into ONE tool "Human Atlas" with 3 in-app tabs
    // (Anatomy / Human Functions / Conditions). Rename the existing anatomy-atlas
    // in place (id preserved → course grants survive); never a separate tool.
    await sql`UPDATE tools SET code = 'human-atlas',
      name_ru = 'Атлас человека', name_en = 'Human Atlas', name_es = 'Atlas humano',
      description_ru = 'Единый 3D-атлас: анатомия, функции человека и состояния.',
      description_en = 'Unified 3D atlas: anatomy, human functions and conditions.',
      description_es = 'Atlas 3D unificado: anatomia, funciones humanas y estados.'
      WHERE code = 'anatomy-atlas' AND NOT EXISTS (SELECT 1 FROM tools WHERE code = 'human-atlas')`;
    await sql`INSERT INTO tools (code, name_ru, name_en, name_es, description_ru, description_en, description_es, is_free_default, order_idx) VALUES
      ('human-atlas','Атлас человека','Human Atlas','Atlas humano','Единый 3D-атлас: анатомия, функции человека и состояния.','Unified 3D atlas: anatomy, human functions and conditions.','Atlas 3D unificado: anatomia, funciones humanas y estados.',FALSE,7)
      ON CONFLICT (code) DO NOTHING`;
    // Clean up any stray 'anatomy-atlas' a previous non-idempotent run may have
    // re-inserted (it carries no course grants — those live on the renamed
    // 'human-atlas' row). Only ever runs when 'human-atlas' already exists.
    await sql`DELETE FROM tools WHERE code = 'anatomy-atlas' AND EXISTS (SELECT 1 FROM tools WHERE code = 'human-atlas')`;

    // PACK F1 / B9: Body-Functions library + region relations + named circuits.
    // Tables created on boot; the rich seed lives in migrations/018 (run via the
    // migration runner). Mirrors how anatomy-atlas was introduced.
    await sql`CREATE TABLE IF NOT EXISTS anatomy_circuits (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name_en TEXT NOT NULL, name_ru TEXT, name_es TEXT,
      description_en TEXT, description_ru TEXT, description_es TEXT,
      region_ids TEXT[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS anatomy_region_relations (
      id SERIAL PRIMARY KEY,
      region_a TEXT NOT NULL, region_b TEXT NOT NULL,
      relation_type TEXT NOT NULL DEFAULT 'functional',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (region_a, region_b, relation_type)
    )`;
    await sql`CREATE TABLE IF NOT EXISTS anatomy_functions (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name_en TEXT NOT NULL, name_ru TEXT, name_es TEXT,
      description_en TEXT NOT NULL, description_ru TEXT, description_es TEXT,
      category TEXT,
      region_ids TEXT[] NOT NULL DEFAULT '{}',
      circuit_ids INTEGER[] DEFAULT '{}',
      tags TEXT[] DEFAULT '{}',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_anatomy_functions_slug ON anatomy_functions(slug)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_anatomy_functions_tags ON anatomy_functions USING GIN(tags)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_anatomy_functions_cat ON anatomy_functions(category)`;

    // ── Migration 021: Pregnancy as an anatomy_function (Phase 1, reproductive) ──
    //    Mirrors migrations/021_pregnancy_function.sql. region_ids use real SEED ids so
    //    focusRegions highlights the meshes (female_reproductive + placenta + endocrine).
    //    Idempotent: insert-if-missing, then refresh region_ids/category on re-run.
    try {
      await sql`INSERT INTO anatomy_functions (slug, name_en, name_ru, name_es, description_en, description_ru, description_es, category, region_ids, tags)
        VALUES ('pregnancy', 'Pregnancy', 'Беременность', 'Embarazo',
          'The physiological process of fetal development in the womb, accompanied by changes across the reproductive, endocrine and metabolic systems.',
          'Физиологический процесс развития плода в материнской утробе, сопровождается изменениями репродуктивной, эндокринной и метаболической систем.',
          'El proceso fisiologico de desarrollo del feto en el utero, acompanado de cambios en los sistemas reproductivo, endocrino y metabolico.',
          'reproductive',
          ARRAY['uterus','placenta','ovaries','breasts','hypothalamus','pituitary','thyroid-gland','cervix']::text[],
          ARRAY['pregnancy','gestation','beremennost','embarazo']::text[])
        ON CONFLICT (slug) DO NOTHING`;
      await sql`UPDATE anatomy_functions SET region_ids = ARRAY['uterus','placenta','ovaries','breasts','hypothalamus','pituitary','thyroid-gland','cervix']::text[], category = 'reproductive' WHERE slug = 'pregnancy'`;
    } catch (e) { console.error('migration 021 (pregnancy function):', e.message); }

    // ── Migration 022: Family & Team (Phase 2A) ── mirrors
    //    migrations/022_family_dependents.sql. Families/teams already live in the
    //    `teams` table (kind='family'/'team'); here we add only the new pieces:
    //    dependent_profiles (non-user children), team_invites (join-by-link tokens),
    //    and journey_events.dependent_id (so events can be attributed to a dependent).
    //    Idempotent. Wrapped so a fresh DB without `teams` yet never aborts the run.
    try {
      await sql`CREATE TABLE IF NOT EXISTS dependent_profiles (
        id BIGSERIAL PRIMARY KEY,
        owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        family_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        sex TEXT,
        birth_date DATE,
        expected_due_date DATE,
        track_from DATE,
        relation TEXT,
        diagnoses_ids INTEGER[] DEFAULT '{}',
        created_at TIMESTAMPTZ DEFAULT now(),
        updated_at TIMESTAMPTZ DEFAULT now(),
        deleted_at TIMESTAMPTZ,
        CONSTRAINT dependent_has_date CHECK (birth_date IS NOT NULL OR expected_due_date IS NOT NULL)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_dependents_owner ON dependent_profiles(owner_user_id) WHERE deleted_at IS NULL`;
      await sql`CREATE INDEX IF NOT EXISTS idx_dependents_family ON dependent_profiles(family_id)`;
      await sql`CREATE TABLE IF NOT EXISTS team_invites (
        token TEXT PRIMARY KEY,
        team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        role TEXT DEFAULT 'member',
        max_uses INTEGER,
        use_count INTEGER NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_team_invites_team ON team_invites(team_id)`;
      await sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS dependent_id BIGINT`;
      await sql`CREATE INDEX IF NOT EXISTS idx_journey_events_dependent ON journey_events(dependent_id) WHERE dependent_id IS NOT NULL`;
    } catch (e) { console.error('migration 022 (family/dependents):', e.message); }

    // Conditions / states (internal field) — tab 3 of Human Atlas.
    await sql`CREATE TABLE IF NOT EXISTS human_conditions (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name_en TEXT NOT NULL, name_ru TEXT, name_es TEXT,
      category TEXT,
      description_en TEXT, description_ru TEXT, description_es TEXT,
      affected_region_ids TEXT[] NOT NULL DEFAULT '{}',
      affected_function_ids INTEGER[] DEFAULT '{}',
      impact_summary_en TEXT, impact_summary_ru TEXT, impact_summary_es TEXT,
      recommendations_en TEXT, recommendations_ru TEXT, recommendations_es TEXT,
      is_neurodevelopmental BOOLEAN DEFAULT FALSE,
      severity_default TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_human_conditions_slug ON human_conditions(slug)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_human_conditions_cat ON human_conditions(category)`;

    // ── Migration 023: Gynecological / pregnancy / lactation conditions (PR #100) ──
    //    Mirrors migrations/023_gynecological_conditions.sql. Female-anatomy medical
    //    conditions for the Human Atlas → Conditions tab. Uses ONLY region slugs that
    //    already exist in SEED_REGION_INFO (Phase 0 female anatomy + endocrine/GI):
    //    uterus, ovaries, fallopian-tubes, cervix, vagina, breasts, placenta,
    //    pancreas, stomach, kidneys, hypothalamus, pituitary, medulla. New category
    //    'gynecological' (i18n label in account.html CAT map). Idempotent: insert-if-
    //    missing, then refresh affected_region_ids/category on re-run. Placed AFTER the
    //    human_conditions CREATE so the table is guaranteed to exist.
    try {
      const GYN_CONDS = [
        { slug:'endometriosis', name_en:'Endometriosis', name_ru:'Эндометриоз', name_es:'Endometriosis',
          desc_en:'A condition where endometrial-like tissue grows outside the uterus, causing pain and menstrual disruption.', desc_ru:'Заболевание, при котором эндометрий растёт за пределами полости матки, вызывая боль и нарушения цикла.', desc_es:'Una afección en la que tejido similar al endometrio crece fuera del útero, causando dolor y alteraciones del ciclo.',
          regions:['uterus','ovaries','fallopian-tubes'],
          imp_en:'Pain, inflammation and cycle changes affect wellbeing and fertility.', imp_ru:'Боль, воспаление и нарушения цикла влияют на самочувствие и фертильность.', imp_es:'El dolor, la inflamación y los cambios del ciclo afectan el bienestar y la fertilidad.',
          rec_en:'Gynecological care, pain management and hormonal therapy when indicated.', rec_ru:'Наблюдение гинеколога, обезболивание и гормональная терапия по показаниям.', rec_es:'Atención ginecológica, manejo del dolor y terapia hormonal cuando esté indicada.', sev:'moderate' },
        { slug:'pcos', name_en:'Polycystic ovary syndrome', name_ru:'СПКЯ (синдром поликистозных яичников)', name_es:'Síndrome de ovario poliquístico',
          desc_en:'An endocrine disorder with multiple ovarian cysts, hormonal imbalance and irregular cycles.', desc_ru:'Эндокринное расстройство, характеризующееся множественными кистами в яичниках, гормональным дисбалансом и нарушением цикла.', desc_es:'Un trastorno endocrino con múltiples quistes ováricos, desequilibrio hormonal y ciclos irregulares.',
          regions:['ovaries','hypothalamus','pituitary'],
          imp_en:'Hormonal balance, cycle, metabolism and fertility are affected.', imp_ru:'Затронуты гормональный баланс, цикл, обмен веществ и фертильность.', imp_es:'Se afectan el equilibrio hormonal, el ciclo, el metabolismo y la fertilidad.',
          rec_en:'Nutrition, movement, weight management and endocrine care.', rec_ru:'Питание, движение, контроль веса и эндокринологическое ведение.', rec_es:'Nutrición, movimiento, control del peso y atención endocrina.', sev:'moderate' },
        { slug:'uterine-fibroids', name_en:'Uterine fibroids', name_ru:'Миома матки', name_es:'Miomas uterinos',
          desc_en:'Benign muscular tumours (fibroids) growing in the uterus.', desc_ru:'Доброкачественные опухоли (миомы) в матке.', desc_es:'Tumores musculares benignos (miomas) que crecen en el útero.',
          regions:['uterus'],
          imp_en:'May cause heavy periods, pelvic pressure and discomfort.', imp_ru:'Возможны обильные менструации, давление в тазу и дискомфорт.', imp_es:'Pueden causar menstruaciones abundantes, presión pélvica y molestias.',
          rec_en:'Monitoring, symptom control and treatment when indicated.', rec_ru:'Наблюдение, контроль симптомов и лечение по показаниям.', rec_es:'Seguimiento, control de síntomas y tratamiento cuando esté indicado.', sev:'mild' },
        { slug:'cervical-dysplasia', name_en:'Cervical dysplasia', name_ru:'Дисплазия шейки матки', name_es:'Displasia cervical',
          desc_en:'Abnormal development of cervical cells, a precancerous change.', desc_ru:'Аномальное развитие клеток шейки матки, предраковое состояние.', desc_es:'Desarrollo anormal de las células del cuello uterino, una condición precancerosa.',
          regions:['cervix'],
          imp_en:'Early detection and follow-up reduce the risk of progression.', imp_ru:'Раннее выявление и наблюдение снижают риск прогрессирования.', imp_es:'La detección temprana y el seguimiento reducen el riesgo de progresión.',
          rec_en:'Regular screening (Pap test), follow-up and treatment when indicated.', rec_ru:'Регулярный скрининг (Пап-тест), наблюдение и лечение по показаниям.', rec_es:'Cribado regular (Papanicolaou), seguimiento y tratamiento cuando esté indicado.', sev:'moderate' },
        { slug:'vaginitis', name_en:'Vaginitis', name_ru:'Вагинит', name_es:'Vaginitis',
          desc_en:'Inflammation of the vaginal lining, often from infection or irritation.', desc_ru:'Воспаление слизистой влагалища.', desc_es:'Inflamación de la mucosa vaginal, a menudo por infección o irritación.',
          regions:['vagina'],
          imp_en:'Discomfort, itching and discharge affect wellbeing.', imp_ru:'Дискомфорт, зуд и выделения влияют на самочувствие.', imp_es:'Las molestias, el picor y el flujo afectan el bienestar.',
          rec_en:'Hygiene, identifying the cause and treatment as prescribed.', rec_ru:'Гигиена, выявление причины и лечение по назначению врача.', rec_es:'Higiene, identificación de la causa y tratamiento según indicación.', sev:'mild' },
        { slug:'gestational-diabetes', name_en:'Gestational diabetes', name_ru:'Гестационный диабет', name_es:'Diabetes gestacional',
          desc_en:'Diabetes that develops during pregnancy from altered glucose regulation.', desc_ru:'Диабет, развивающийся во время беременности.', desc_es:'Diabetes que se desarrolla durante el embarazo por una regulación alterada de la glucosa.',
          regions:['pancreas','uterus','placenta'],
          imp_en:'Glucose levels affect the pregnancy and fetal health.', imp_ru:'Уровень глюкозы влияет на течение беременности и здоровье плода.', imp_es:'Los niveles de glucosa afectan el embarazo y la salud fetal.',
          rec_en:'Glucose monitoring, nutrition, movement and obstetric care.', rec_ru:'Контроль глюкозы, питание, движение и наблюдение акушера.', rec_es:'Monitoreo de glucosa, nutrición, movimiento y atención obstétrica.', sev:'moderate' },
        { slug:'preeclampsia', name_en:'Preeclampsia', name_ru:'Преэклампсия', name_es:'Preeclampsia',
          desc_en:'A pregnancy complication with high blood pressure and organ stress.', desc_ru:'Осложнение беременности, характеризующееся высоким давлением и повреждением органов.', desc_es:'Una complicación del embarazo con presión arterial alta y daño orgánico.',
          regions:['placenta','kidneys','medulla','hypothalamus'],
          imp_en:'High blood pressure strains the kidneys, brain and placenta and needs monitoring.', imp_ru:'Высокое давление нагружает почки, мозг и плаценту — требует наблюдения.', imp_es:'La presión alta sobrecarga los riñones, el cerebro y la placenta y requiere vigilancia.',
          rec_en:'Close monitoring, blood pressure control and timely medical care.', rec_ru:'Тщательное наблюдение, контроль давления и своевременная медицинская помощь.', rec_es:'Vigilancia estrecha, control de la presión y atención médica oportuna.', sev:'severe' },
        { slug:'hyperemesis-gravidarum', name_en:'Hyperemesis gravidarum', name_ru:'Гиперемезис беременных', name_es:'Hiperémesis gravídica',
          desc_en:'A severe form of pregnancy nausea with persistent vomiting.', desc_ru:'Тяжёлая форма раннего токсикоза с многократной рвотой.', desc_es:'Una forma grave de náusea del embarazo con vómitos persistentes.',
          regions:['stomach','medulla','hypothalamus'],
          imp_en:'Persistent vomiting disrupts nutrition, hydration and wellbeing.', imp_ru:'Многократная рвота нарушает питание, гидратацию и самочувствие.', imp_es:'Los vómitos persistentes alteran la nutrición, la hidratación y el bienestar.',
          rec_en:'Hydration, small frequent meals and medical support.', rec_ru:'Гидратация, дробное питание и медицинская поддержка.', rec_es:'Hidratación, comidas pequeñas y frecuentes y apoyo médico.', sev:'moderate' },
        { slug:'placenta-previa', name_en:'Placenta previa', name_ru:'Предлежание плаценты', name_es:'Placenta previa',
          desc_en:'An abnormal placental position covering or near the cervix.', desc_ru:'Аномальное расположение плаценты, перекрывающее или прилегающее к шейке матки.', desc_es:'Una posición anormal de la placenta que cubre o está cerca del cuello uterino.',
          regions:['placenta','uterus','cervix'],
          imp_en:'The placental position raises bleeding risk and needs monitoring.', imp_ru:'Положение плаценты повышает риск кровотечения и требует наблюдения.', imp_es:'La posición de la placenta aumenta el riesgo de sangrado y requiere vigilancia.',
          rec_en:'Obstetric monitoring, activity limits and a delivery plan.', rec_ru:'Наблюдение акушера, ограничение нагрузок и план родоразрешения.', rec_es:'Vigilancia obstétrica, límites de actividad y un plan de parto.', sev:'severe' },
        { slug:'mastitis', name_en:'Mastitis', name_ru:'Мастит', name_es:'Mastitis',
          desc_en:'Inflammation of breast tissue, often during breastfeeding.', desc_ru:'Воспаление молочной железы.', desc_es:'Inflamación del tejido mamario, a menudo durante la lactancia.',
          regions:['breasts'],
          imp_en:'Pain, swelling and fever affect feeding and wellbeing.', imp_ru:'Боль, отёк и температура влияют на кормление и самочувствие.', imp_es:'El dolor, la hinchazón y la fiebre afectan la lactancia y el bienestar.',
          rec_en:'Continued feeding or pumping, rest and medical care if needed.', rec_ru:'Продолжение кормления/сцеживания, отдых и медицинская помощь при необходимости.', rec_es:'Continuar la lactancia o extracción, descanso y atención médica si es necesario.', sev:'mild' },
        { slug:'breast-engorgement', name_en:'Breast engorgement', name_ru:'Лактостаз', name_es:'Congestión mamaria',
          desc_en:'A build-up of milk causing breast fullness and discomfort.', desc_ru:'Застой молока в груди.', desc_es:'Una acumulación de leche que causa plenitud y molestias en las mamas.',
          regions:['breasts'],
          imp_en:'Fullness and discomfort make feeding harder.', imp_ru:'Переполнение и дискомфорт затрудняют кормление.', imp_es:'La plenitud y las molestias dificultan la lactancia.',
          rec_en:'Regular feeding or pumping, warm/cold compresses and gentle massage.', rec_ru:'Регулярное кормление/сцеживание, тепло/холод и мягкий массаж.', rec_es:'Lactancia o extracción regular, compresas frío/calor y masaje suave.', sev:'mild' }
      ];
      for (const c of GYN_CONDS) {
        await sql`INSERT INTO human_conditions
          (slug, name_en, name_ru, name_es, category, description_en, description_ru, description_es, affected_region_ids, impact_summary_en, impact_summary_ru, impact_summary_es, recommendations_en, recommendations_ru, recommendations_es, is_neurodevelopmental, severity_default)
          VALUES (${c.slug}, ${c.name_en}, ${c.name_ru}, ${c.name_es}, 'gynecological', ${c.desc_en}, ${c.desc_ru}, ${c.desc_es}, ${c.regions}::text[], ${c.imp_en}, ${c.imp_ru}, ${c.imp_es}, ${c.rec_en}, ${c.rec_ru}, ${c.rec_es}, FALSE, ${c.sev})
          ON CONFLICT (slug) DO NOTHING`;
        // Idempotent refresh — corrects regions/category if the row pre-existed stale.
        await sql`UPDATE human_conditions SET affected_region_ids = ${c.regions}::text[], category = 'gynecological' WHERE slug = ${c.slug}`;
      }
    } catch (e) { console.error('migration 023 (gynecological conditions):', e.message); }

    // (Migration 019 anatomy-seed fixes moved to the TOP of this runner — a
    //  pre-existing tools rename below throws a duplicate-key on re-run and aborts
    //  everything after it, so the fixes must run before that point.)

    await sql`CREATE TABLE IF NOT EXISTS course_blocks (
      id SERIAL PRIMARY KEY,
      course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      order_idx INTEGER NOT NULL DEFAULT 0,
      block_type TEXT NOT NULL,
      title_ru TEXT DEFAULT '',
      title_en TEXT DEFAULT '',
      title_es TEXT DEFAULT '',
      payload JSONB DEFAULT '{}'::jsonb,
      points INTEGER DEFAULT 0,
      unlock_condition JSONB,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_course_blocks_course ON course_blocks(course_id, order_idx)`;

    await sql`CREATE TABLE IF NOT EXISTS course_branches (
      id SERIAL PRIMARY KEY,
      block_id INTEGER REFERENCES course_blocks(id) ON DELETE CASCADE,
      answer_key TEXT NOT NULL,
      next_block_id INTEGER REFERENCES course_blocks(id) ON DELETE SET NULL,
      label_ru TEXT DEFAULT '',
      label_en TEXT DEFAULT '',
      label_es TEXT DEFAULT ''
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_course_branches_block ON course_branches(block_id)`;

    await sql`CREATE TABLE IF NOT EXISTS course_assets (
      id SERIAL PRIMARY KEY,
      course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      asset_type TEXT NOT NULL,
      github_url TEXT NOT NULL,
      size_bytes INTEGER DEFAULT 0,
      uploaded_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_course_assets_course ON course_assets(course_id)`;

    // Per-block completion progress for Pack 24 (distinct from legacy course_progress
    // which is keyed by item_type/item_id). Renamed to avoid colliding with the
    // older course_progress schema in migration 006.
    await sql`CREATE TABLE IF NOT EXISTS course_block_progress (
      id SERIAL PRIMARY KEY,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      course_id INTEGER REFERENCES courses(id) ON DELETE CASCADE,
      block_id INTEGER REFERENCES course_blocks(id) ON DELETE CASCADE,
      response JSONB,
      points_earned INTEGER DEFAULT 0,
      completed_at TIMESTAMP DEFAULT now(),
      UNIQUE(user_id, block_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_course_block_progress_user_course ON course_block_progress(user_id, course_id)`;

    // ── PACK 25: DOMunity (community layer) ──
    // Profile privacy + notification preferences
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_public BOOLEAN DEFAULT true`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS notifications_enabled BOOLEAN DEFAULT true`;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT ''`;

    // 1:1 direct message threads
    await sql`CREATE TABLE IF NOT EXISTS dm_threads (
      id SERIAL PRIMARY KEY,
      user_a UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_b UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_message_at TIMESTAMP DEFAULT now(),
      created_at TIMESTAMP DEFAULT now(),
      UNIQUE(user_a, user_b)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_dm_threads_users ON dm_threads(user_a, user_b)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_dm_threads_b ON dm_threads(user_b)`;

    await sql`CREATE TABLE IF NOT EXISTS dm_messages (
      id SERIAL PRIMARY KEY,
      thread_id INTEGER NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
      sender_id UUID NOT NULL REFERENCES users(id) ON DELETE SET NULL,
      body TEXT NOT NULL DEFAULT '',
      attachments JSONB DEFAULT '[]'::jsonb,
      read_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_dm_messages_thread ON dm_messages(thread_id, created_at)`;

    // Group chat rooms (created by admins; can be tied to a course cohort)
    await sql`CREATE TABLE IF NOT EXISTS chat_rooms (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
      cover_url TEXT DEFAULT '',
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_chat_rooms_course ON chat_rooms(course_id)`;

    await sql`CREATE TABLE IF NOT EXISTS chat_room_members (
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT DEFAULT 'member',
      joined_at TIMESTAMP DEFAULT now(),
      PRIMARY KEY(room_id, user_id)
    )`;

    await sql`CREATE TABLE IF NOT EXISTS chat_room_messages (
      id SERIAL PRIMARY KEY,
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      sender_id UUID REFERENCES users(id) ON DELETE SET NULL,
      body TEXT NOT NULL DEFAULT '',
      attachments JSONB DEFAULT '[]'::jsonb,
      is_announcement BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_chat_room_messages_room ON chat_room_messages(room_id, created_at)`;
    await applyDomReviewSchema();

    // News feed (admin posts visible to all logged-in users)
    await sql`CREATE TABLE IF NOT EXISTS feed_posts (
      id SERIAL PRIMARY KEY,
      author_id UUID REFERENCES users(id) ON DELETE SET NULL,
      title TEXT DEFAULT '',
      body TEXT NOT NULL,
      cover_url TEXT DEFAULT '',
      attachments JSONB DEFAULT '[]'::jsonb,
      is_pinned BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_feed_posts_created ON feed_posts(created_at DESC)`;

    await sql`CREATE TABLE IF NOT EXISTS feed_reactions (
      id SERIAL PRIMARY KEY,
      target_type TEXT NOT NULL,
      target_id INTEGER NOT NULL,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL DEFAULT '❤',
      created_at TIMESTAMP DEFAULT now(),
      UNIQUE(target_type, target_id, user_id, emoji)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_feed_reactions_target ON feed_reactions(target_type, target_id)`;

    await sql`CREATE TABLE IF NOT EXISTS feed_comments (
      id SERIAL PRIMARY KEY,
      post_id INTEGER NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES feed_comments(id) ON DELETE CASCADE,
      author_id UUID REFERENCES users(id) ON DELETE SET NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_feed_comments_post ON feed_comments(post_id, created_at)`;

    // Notifications inbox
    await sql`CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      payload JSONB DEFAULT '{}'::jsonb,
      seen_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_notifications_user_unseen ON notifications(user_id, seen_at, created_at DESC)`;

    // Joint practice invites
    await sql`CREATE TABLE IF NOT EXISTS joint_practice_sessions (
      id SERIAL PRIMARY KEY,
      host_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      practice_id INTEGER,
      course_block_id INTEGER REFERENCES course_blocks(id) ON DELETE SET NULL,
      scheduled_at TIMESTAMP,
      status TEXT DEFAULT 'planned',
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS joint_practice_participants (
      session_id INTEGER REFERENCES joint_practice_sessions(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE CASCADE,
      joined_at TIMESTAMP DEFAULT now(),
      PRIMARY KEY(session_id, user_id)
    )`;

    // Donations
    await sql`CREATE TABLE IF NOT EXISTS donations (
      id SERIAL PRIMARY KEY,
      donor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT DEFAULT 'usd',
      stripe_session_id TEXT,
      stripe_payment_intent_id TEXT,
      message TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT now()
    )`;

    // ── PACK 26: Achievements / XP badges ──
    await sql`CREATE TABLE IF NOT EXISTS achievements (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      title_ru TEXT NOT NULL DEFAULT '',
      title_en TEXT NOT NULL DEFAULT '',
      title_es TEXT NOT NULL DEFAULT '',
      description_ru TEXT DEFAULT '',
      description_en TEXT DEFAULT '',
      description_es TEXT DEFAULT '',
      badge_emoji TEXT DEFAULT '🏅',
      xp_reward INTEGER DEFAULT 0,
      condition_kind TEXT DEFAULT 'manual',
      condition_value JSONB,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE TABLE IF NOT EXISTS user_achievements (
      id SERIAL PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      achievement_id INTEGER NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
      earned_at TIMESTAMP DEFAULT now(),
      UNIQUE(user_id, achievement_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_user_achievements_user ON user_achievements(user_id, earned_at DESC)`;
    await sql`INSERT INTO achievements (slug, title_ru, title_en, title_es, description_ru, description_en, description_es, badge_emoji, xp_reward, condition_kind)
      VALUES
        ('first_steps', 'Первые шаги', 'First Steps', 'Primeros pasos', 'Завершите первый блок любого курса.', 'Complete your first block of any course.', 'Completa tu primer bloque.', '🌱', 50, 'first_block'),
        ('course_done', 'Курс пройден', 'Course Completed', 'Curso completado', 'Завершите курс целиком.', 'Finish a course in full.', 'Finaliza un curso completo.', '🎓', 250, 'course_done'),
        ('focused_streak', 'Поток внимания', 'Focus Streak', 'Racha de enfoque', 'Завершите 7 блоков подряд за неделю.', 'Complete 7 blocks within a week.', 'Completa 7 bloques en una semana.', '⚡', 150, 'weekly_streak'),
        ('first_donation', 'Поддержавший', 'Supporter', 'Quien apoya', 'Сделайте первое пожертвование лаборатории.', 'Make your first donation to the lab.', 'Realiza tu primera donación.', '💛', 100, 'first_donation')
      ON CONFLICT (slug) DO NOTHING`;

    await sql`CREATE TABLE IF NOT EXISTS joint_practice_messages (
      id SERIAL PRIMARY KEY,
      session_id INTEGER NOT NULL REFERENCES joint_practice_sessions(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      kind TEXT DEFAULT 'text',
      body TEXT DEFAULT '',
      emoji TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_jpm_session ON joint_practice_messages(session_id, created_at)`;

    // Pack 25 phase 3: live-stream toggle on group rooms, join/leave timestamps for joint practice
    await sql`ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS is_live BOOLEAN DEFAULT FALSE`;
    await sql`ALTER TABLE chat_rooms ADD COLUMN IF NOT EXISTS live_started_at TIMESTAMP`;
    await sql`ALTER TABLE joint_practice_participants ADD COLUMN IF NOT EXISTS left_at TIMESTAMP`;
    await sql`ALTER TABLE joint_practice_participants ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMP DEFAULT now()`;

    // Pack 28: per-kind notification mute + admin-author flag on achievements + LIVE room signaling table
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS notif_mute TEXT[] DEFAULT '{}'`;
    await sql`ALTER TABLE achievements ADD COLUMN IF NOT EXISTS author_id UUID REFERENCES users(id) ON DELETE SET NULL`;
    // Simple WebRTC signaling table — peers POST offers/answers/ice candidates; viewers GET pending ones for them
    await sql`CREATE TABLE IF NOT EXISTS rtc_signals (
      id SERIAL PRIMARY KEY,
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      from_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      to_id UUID REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_rtc_signals_to ON rtc_signals(room_id, to_id, created_at DESC)`;

    // Pack 27.1: stream recordings
    await sql`CREATE TABLE IF NOT EXISTS room_recordings (
      id SERIAL PRIMARY KEY,
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      recorder_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      url TEXT NOT NULL,
      filename TEXT NOT NULL DEFAULT 'recording.webm',
      mime_type TEXT DEFAULT 'video/webm',
      size_bytes BIGINT DEFAULT 0,
      duration_seconds INTEGER DEFAULT 0,
      has_overlay BOOLEAN DEFAULT FALSE,
      has_video BOOLEAN DEFAULT TRUE,
      started_at TIMESTAMP,
      ended_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_room_recordings_room ON room_recordings(room_id, created_at DESC)`;

    // Pack 24 follow-up: per-language gating on courses
    // Empty array (default) = available in all languages of the site.
    // Specific values like ['ru'] = only shown when site lang is RU.
    await sql`ALTER TABLE courses ADD COLUMN IF NOT EXISTS languages TEXT[] DEFAULT '{}'`;

    // Pack 24 v2: two-level structure (section → child items)
    // parent_block_id IS NULL → top-level section or stand-alone item
    // parent_block_id INTEGER → child item inside that section
    // block_type='section' is just a container with a multilingual title.
    await sql`ALTER TABLE course_blocks ADD COLUMN IF NOT EXISTS parent_block_id INTEGER REFERENCES course_blocks(id) ON DELETE CASCADE`;
    await sql`CREATE INDEX IF NOT EXISTS idx_course_blocks_parent ON course_blocks(parent_block_id)`;

    // 🅱 tool_task blocks: a course step that embeds one of the instruments
    // (sensation map / point A→B / diary / neuromap-emotion|event|thought).
    // tool_kind selects the instrument; tool_config carries per-task parameters.
    await sql`ALTER TABLE course_blocks ADD COLUMN IF NOT EXISTS tool_kind TEXT`;
    await sql`ALTER TABLE course_blocks ADD COLUMN IF NOT EXISTS tool_config JSONB DEFAULT '{}'::jsonb`;
    // Migrate legacy sensation-request blocks (feeling_request / sensation_prompt)
    // into the unified tool_task model. Idempotent — only touches untouched rows.
    await sql`UPDATE course_blocks
      SET block_type = 'tool_task', tool_kind = 'sensation_map'
      WHERE block_type IN ('feeling_request', 'sensation_prompt') AND tool_kind IS NULL`;

    // Pack 30: Teams (small groups within the community, owner-configurable broadcasts)
    await sql`CREATE TABLE IF NOT EXISTS teams (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      broadcast_kinds TEXT[] DEFAULT '{block_done,course_done,achievement_earned}',
      is_public BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_teams_owner ON teams(owner_user_id)`;
    await sql`CREATE TABLE IF NOT EXISTS team_members (
      team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT DEFAULT 'member',
      joined_at TIMESTAMP DEFAULT now(),
      PRIMARY KEY (team_id, user_id)
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id)`;
    // PR7: team kind — 'team' (default) or 'family' (members carry a kin role).
    await sql`ALTER TABLE teams ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'team'`;

    // PR7: simple key/value system settings (e.g. collective_path_published).
    await sql`CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMP DEFAULT now()
    )`;

    // Pack 31: «Мицелий сознания» foundation tables — universal journey
    // events log + links + global cycles. UI layers consume these in
    // future iterations; for now they exist so we don't have to refactor
    // when the visualization expands.
    await sql`CREATE TABLE IF NOT EXISTS journey_events (
      id BIGSERIAL PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,                -- block_done, achievement, emotion_note, sensation_note,
                                         -- life_event, neuromap_node, macro_anchor, etc.
      layer TEXT NOT NULL DEFAULT 'practice',
      payload JSONB DEFAULT '{}'::jsonb,
      occurred_at TIMESTAMP DEFAULT now(),
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_journey_events_user_time ON journey_events(user_id, occurred_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_journey_events_kind ON journey_events(kind, occurred_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_journey_events_layer ON journey_events(layer, occurred_at DESC)`;

    await sql`CREATE TABLE IF NOT EXISTS journey_links (
      id BIGSERIAL PRIMARY KEY,
      event_a BIGINT NOT NULL REFERENCES journey_events(id) ON DELETE CASCADE,
      event_b BIGINT NOT NULL REFERENCES journey_events(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,                -- sequence, correlation, cross_user, macro_anchor
      weight REAL DEFAULT 1.0,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_journey_links_a ON journey_links(event_a)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_journey_links_b ON journey_links(event_b)`;

    await sql`CREATE TABLE IF NOT EXISTS cycles (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      kind TEXT NOT NULL,                -- astro, lunar, holiday, geomag, economic
      name TEXT NOT NULL,
      occurred_at TIMESTAMP NOT NULL,
      payload JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMP DEFAULT now()
    )`;
    await sql`CREATE INDEX IF NOT EXISTS idx_cycles_time ON cycles(occurred_at)`;

    // ── Migration 034 (PR94 #10): backfill type='sensation' nm_nodes from existing
    //    sensation journey_events. Before PR94 only body-location 'area' nodes were
    //    created, so the standalone NeuroMap "Ощущения" layer (1) was empty for ALL
    //    historical data — this populates it. Idempotent (ON CONFLICT, no count++ on
    //    re-run). Links each sensation to the body-location 'area' nodes recorded in
    //    the SAME event (matched by normalized label). try/catch — never aborts.
    try {
      const sensEvents = await sql`
        SELECT user_id, occurred_at, payload FROM journey_events
        WHERE kind = 'sensation' AND payload ? 'sensation_labels'`;
      let made = 0;
      for (const ev of sensEvents) {
        const p = ev.payload || {};
        const labels = Array.isArray(p.sensation_labels) ? p.sensation_labels.filter(Boolean) : [];
        const locs = Array.isArray(p.body_locations) ? p.body_locations.filter(Boolean) : [];
        if (!labels.length) continue;
        const when = ev.occurred_at ? new Date(ev.occurred_at) : new Date();
        const sensIds = [];
        for (const lbl of labels) {
          const norm = normalizeLabel(lbl);
          const r = await sql`
            INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
            VALUES (${ev.user_id}, 'sensation', ${lbl}, ${norm}, 'neutral', 1, ${when.toISOString()},
                    ${JSON.stringify({ source: 'sensation', backfill: true })}::jsonb)
            ON CONFLICT (user_id, type, normalized_label, valence)
            DO UPDATE SET last_seen_at = nm_nodes.last_seen_at
            RETURNING id`;
          if (r[0]) { sensIds.push(r[0].id); made++; }
        }
        if (sensIds.length && locs.length) {
          const locNorms = locs.map(l => normalizeLabel(l));
          const areaRows = await sql`
            SELECT id FROM nm_nodes WHERE user_id = ${ev.user_id} AND type = 'area'
              AND normalized_label = ANY(${locNorms}::text[])`;
          for (const sid of sensIds) for (const a of areaRows) {
            await sql`INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
                      VALUES (${ev.user_id}, ${sid}, ${a.id}, 1, ${when.toISOString()})
                      ON CONFLICT (user_id, from_node_id, to_node_id) DO NOTHING`;
          }
        }
      }
      console.log('migration 034 (sensation node backfill): processed', sensEvents.length, 'events,', made, 'sensation nodes');
    } catch (e) { console.error('migration 034 (sensation node backfill):', e.message); }

    // ── Migration 036 (PR#104 #2): classify the overloaded 'area' node type into
    //    area_kind = 'body' (Sensation-Map body locations → layer 1) vs 'sphere'
    //    (emotion-walkthrough life domains семья/работа/будущее → layer 3 "Образы").
    //    PR#103 had folded ALL area nodes into layer 1, polluting "Ощущения" with
    //    life spheres. Heuristic: metadata.source='sensation' came from the Sensation
    //    Map (the ONLY producer of body-location areas) → body; everything else
    //    (legacy/emotion-walkthrough) → sphere. Idempotent; only stamps rows missing
    //    area_kind. try/catch — never aborts the migration run.
    try {
      const body = await sql`
        UPDATE nm_nodes SET metadata = jsonb_set(COALESCE(metadata,'{}'::jsonb), '{area_kind}', '"body"')
        WHERE type = 'area' AND metadata->>'source' = 'sensation'
          AND (metadata->>'area_kind') IS DISTINCT FROM 'body'`;
      const sphere = await sql`
        UPDATE nm_nodes SET metadata = jsonb_set(COALESCE(metadata,'{}'::jsonb), '{area_kind}', '"sphere"')
        WHERE type = 'area' AND COALESCE(metadata->>'source','') <> 'sensation'
          AND (metadata->>'area_kind') IS NULL`;
      console.log('migration 036 (area_kind classify): body+=', body.length ?? 0, 'sphere+=', sphere.length ?? 0);
    } catch (e) { console.error('migration 036 (area_kind classify):', e.message); }

    // ── Migration 038 (PR#106): clean slate. Tahir wants the «всё тело» fallback gone
    //    and every floating sensation removed — "я начну почти заново, главное чтобы
    //    дальше такого не повторялось". This REVERSES PR#105's migration 037 (the
    //    whole_body auto-anchor). Two deletions, ordered so step (a) creates the orphans
    //    step (b) cleans up:
    //      (a) delete every whole_body fallback area node (metadata.slug='whole_body')
    //          and all its links — these are the synthetic anchors 037 / the endpoint
    //          fallback created.
    //      (b) delete every sensation node that has NO link to a REAL body-area node
    //          (type='area', area_kind='body', not whole_body) — true orphans, plus the
    //          ones that were only attached to the whole_body node just deleted.
    //    Links are removed first so no row dangles. Idempotent: a second run finds
    //    nothing left to delete. try/catch — never aborts the migration chain.
    try {
      // (a) whole_body fallback nodes
      const wb = await sql`SELECT id FROM nm_nodes
        WHERE type = 'area' AND metadata->>'slug' = 'whole_body'`;
      const wbIds = wb.map(r => r.id);
      if (wbIds.length) {
        await sql`DELETE FROM nm_links WHERE from_node_id = ANY(${wbIds}::bigint[]) OR to_node_id = ANY(${wbIds}::bigint[])`;
        await sql`DELETE FROM nm_nodes WHERE id = ANY(${wbIds}::bigint[])`;
      }
      // (b) orphan sensation nodes (no link to a real body-area node)
      const orphans = await sql`
        SELECT n.id FROM nm_nodes n
        WHERE n.type = 'sensation' AND NOT EXISTS (
          SELECT 1 FROM nm_links l
          JOIN nm_nodes a ON a.id = (CASE WHEN l.from_node_id = n.id THEN l.to_node_id ELSE l.from_node_id END)
          WHERE (l.from_node_id = n.id OR l.to_node_id = n.id)
            AND a.type = 'area'
            AND COALESCE(a.metadata->>'slug','') <> 'whole_body'
            AND COALESCE(a.metadata->>'area_kind',
                         CASE WHEN a.metadata->>'source' = 'sensation' THEN 'body' ELSE 'sphere' END) = 'body'
        )`;
      const orphanIds = orphans.map(r => r.id);
      if (orphanIds.length) {
        await sql`DELETE FROM nm_links WHERE from_node_id = ANY(${orphanIds}::bigint[]) OR to_node_id = ANY(${orphanIds}::bigint[])`;
        await sql`DELETE FROM nm_nodes WHERE id = ANY(${orphanIds}::bigint[])`;
      }
      console.log('migration 038 (clean slate): whole_body nodes deleted', wbIds.length, 'orphan sensations deleted', orphanIds.length);
    } catch (e) { console.error('migration 038 (clean slate):', e.message); }

    // ── Migration 039 (PR#107): «всё тело» STILL on Tahir's map after 038. 038 only
    //    matched metadata.slug='whole_body'; any «всё тело» area node whose metadata
    //    lost/never carried that slug (older rows, hand-picked whole_body body part,
    //    re-upserts) survived. This is the authoritative LABEL-based sweep: delete
    //    every area node whose label reads "whole body" in ru/en/es regardless of
    //    metadata, then re-run the orphan cleanup so the sensations that were only
    //    hanging off it disappear too. Idempotent; try/catch — never aborts the chain.
    //    NB: written as PURE SUBQUERY deletes (no JS-array round-trip). The PR#106
    //    `= ANY(${ids}::bigint[])` form silently THREW under @neondatabase/serverless
    //    here — which is precisely why «всё тело» survived every prior run and Tahir
    //    still saw it. Subquery form has no array param to mis-encode.
    let mig039 = { whole_body_deleted: 0, orphans_deleted: 0 };
    try {
      // (a) every link touching an «всё тело» area node
      await sql`DELETE FROM nm_links WHERE
        from_node_id IN (SELECT id FROM nm_nodes WHERE type='area' AND (
          label ILIKE '%всё тело%' OR label ILIKE '%все тело%' OR
          label ILIKE '%whole body%' OR label ILIKE '%todo el cuerpo%' OR
          metadata->>'slug'='whole_body'))
        OR to_node_id IN (SELECT id FROM nm_nodes WHERE type='area' AND (
          label ILIKE '%всё тело%' OR label ILIKE '%все тело%' OR
          label ILIKE '%whole body%' OR label ILIKE '%todo el cuerpo%' OR
          metadata->>'slug'='whole_body'))`;
      const delWb = await sql`DELETE FROM nm_nodes WHERE type='area' AND (
          label ILIKE '%всё тело%' OR label ILIKE '%все тело%' OR
          label ILIKE '%whole body%' OR label ILIKE '%todo el cuerpo%' OR
          metadata->>'slug'='whole_body') RETURNING id`;
      mig039.whole_body_deleted = delWb.length;
      // (b) orphan sensations — no link to a REAL body-area node. Drop their links then
      //     the nodes (subquery is deterministic & re-evaluated identically each time).
      await sql`DELETE FROM nm_links WHERE
        from_node_id IN (SELECT n.id FROM nm_nodes n WHERE n.type='sensation' AND NOT EXISTS (
          SELECT 1 FROM nm_links l JOIN nm_nodes a ON a.id=(CASE WHEN l.from_node_id=n.id THEN l.to_node_id ELSE l.from_node_id END)
          WHERE (l.from_node_id=n.id OR l.to_node_id=n.id) AND a.type='area'
            AND COALESCE(a.metadata->>'slug','')<>'whole_body'
            AND COALESCE(a.metadata->>'area_kind', CASE WHEN a.metadata->>'source'='sensation' THEN 'body' ELSE 'sphere' END)='body'))
        OR to_node_id IN (SELECT n.id FROM nm_nodes n WHERE n.type='sensation' AND NOT EXISTS (
          SELECT 1 FROM nm_links l JOIN nm_nodes a ON a.id=(CASE WHEN l.from_node_id=n.id THEN l.to_node_id ELSE l.from_node_id END)
          WHERE (l.from_node_id=n.id OR l.to_node_id=n.id) AND a.type='area'
            AND COALESCE(a.metadata->>'slug','')<>'whole_body'
            AND COALESCE(a.metadata->>'area_kind', CASE WHEN a.metadata->>'source'='sensation' THEN 'body' ELSE 'sphere' END)='body'))`;
      const delOrph = await sql`DELETE FROM nm_nodes WHERE type='sensation' AND NOT EXISTS (
          SELECT 1 FROM nm_links l JOIN nm_nodes a ON a.id=(CASE WHEN l.from_node_id=nm_nodes.id THEN l.to_node_id ELSE l.from_node_id END)
          WHERE (l.from_node_id=nm_nodes.id OR l.to_node_id=nm_nodes.id) AND a.type='area'
            AND COALESCE(a.metadata->>'slug','')<>'whole_body'
            AND COALESCE(a.metadata->>'area_kind', CASE WHEN a.metadata->>'source'='sensation' THEN 'body' ELSE 'sphere' END)='body'
        ) RETURNING id`;
      mig039.orphans_deleted = delOrph.length;
      console.log('migration 039 (label sweep): whole_body nodes deleted', mig039.whole_body_deleted, 'orphan sensations deleted', mig039.orphans_deleted);
    } catch (e) { mig039.error = e.message; console.error('migration 039 (label sweep):', e.message); }

    // ── Migration 040 (PR#109 #3): retroactively merge scattered Evolution-Path
    // events into one session chain + sweep exact duplicates. Idempotent.
    //   (a) backfill journey_events.session_id from the NeuroMap session bridge so the
    //       path can group a single fill-flow (sensation + emotion chain) as ONE chain;
    //   (b) delete exact-duplicate neuromap events (same user/kind/label/instant) that
    //       earlier double-writes left behind (the repeated «жар» circles Tahir saw).
    // Pure subqueries only (no JS-array ::cast — neon silently throws, see mig039).
    let mig040 = { sess_single: 0, sess_array: 0, dupes_deleted: 0 };
    try {
      // (a1) events carrying a single nm_node_id → take that node's session
      const s1 = await sql`UPDATE journey_events je SET session_id = sn.session_id
        FROM nm_session_nodes sn
        WHERE je.session_id IS NULL
          AND je.payload->>'nm_node_id' IS NOT NULL
          AND je.payload->>'nm_node_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND sn.user_id = je.user_id
          AND sn.node_id = (je.payload->>'nm_node_id')::uuid
        RETURNING je.id`;
      mig040.sess_single = s1.length;
      // (a2) sensation events carry an nm_node_ids ARRAY → take the first node's session
      const s2 = await sql`UPDATE journey_events je SET session_id = sn.session_id
        FROM nm_session_nodes sn
        WHERE je.session_id IS NULL
          AND je.payload->'nm_node_ids'->>0 IS NOT NULL
          AND je.payload->'nm_node_ids'->>0 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND sn.user_id = je.user_id
          AND sn.node_id = (je.payload->'nm_node_ids'->>0)::uuid
        RETURNING je.id`;
      mig040.sess_array = s2.length;
      // (b) exact-duplicate neuromap/sensation events at the same instant → keep min id
      const dd = await sql`DELETE FROM journey_events WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY user_id, kind, occurred_at,
              COALESCE(payload->>'label', payload->>'nm_node_id', payload->'nm_node_ids'->>0, '')
            ORDER BY id) AS rn
          FROM journey_events
          WHERE COALESCE(payload->>'source','') IN ('neuromap','sensation')
            AND COALESCE(payload->>'label', payload->>'nm_node_id', payload->'nm_node_ids'->>0, '') <> ''
        ) d WHERE d.rn > 1)
        RETURNING id`;
      mig040.dupes_deleted = dd.length;
      console.log('migration 040 (path session merge): session backfilled', mig040.sess_single + mig040.sess_array, 'dupes deleted', mig040.dupes_deleted);
    } catch (e) { mig040.error = e.message; console.error('migration 040 (path session merge):', e.message); }

    // ── Migration 041 (PR#111 #2): prune the greedy session-bridge artifacts that
    //   fused unrelated events. The old nmBridgeSession linked every prior session
    //   node to every new node, so a BODY-location node (metadata.area_kind='body',
    //   e.g. позвоночник) got wired directly to emotion/cause/thought nodes of the
    //   chain. A body part is only ever entered through /sensation, which links it to
    //   sensations — never to an emotion/cause/thought. So any body↔emotion/cause/
    //   thought link is provably a bridge artifact and is safe to delete. This stops
    //   phantom nodes from a past event sticking to a new chain. Pure subqueries (no
    //   array casts — PR#107: neon ANY/ALL inside the migration try/catch silently
    //   throws and the migration falsely reports success).
    let mig041 = { phantom_links_deleted: 0 };
    try {
      const pl = await sql`DELETE FROM nm_links l
        WHERE (
          EXISTS (SELECT 1 FROM nm_nodes a WHERE a.id = l.from_node_id
                    AND a.type = 'area' AND a.metadata->>'area_kind' = 'body')
          AND EXISTS (SELECT 1 FROM nm_nodes b WHERE b.id = l.to_node_id
                    AND b.type IN ('emotion','cause','thought'))
        ) OR (
          EXISTS (SELECT 1 FROM nm_nodes a WHERE a.id = l.to_node_id
                    AND a.type = 'area' AND a.metadata->>'area_kind' = 'body')
          AND EXISTS (SELECT 1 FROM nm_nodes b WHERE b.id = l.from_node_id
                    AND b.type IN ('emotion','cause','thought'))
        )
        RETURNING id`;
      mig041.phantom_links_deleted = pl.length;
      console.log('migration 041 (phantom bridge prune): deleted', mig041.phantom_links_deleted, 'body↔emotion/cause/thought links');
    } catch (e) { mig041.error = e.message; console.error('migration 041 (phantom bridge prune):', e.message); }

    // ── Migration 042 (PR#112 #4): kill the Personal-Path sensation DUPLICATE. The
    //   auto-backfill (/api/users/me/evolution/backfill, called on every account load)
    //   turned the "Sensation: … @ …" diary mirror — which /api/neuromap/sensation
    //   writes purely for the recent-list UI — into a real `insight` journey_event.
    //   That insight node then rendered ALONGSIDE the genuine sensation node (the
    //   "два жара / две мягкости" Tahir saw: one real cyan sensation + one phantom
    //   insight star). The render-time fallback skipped these, but a backfilled
    //   journey_event is a first-class row that bypasses the fallback. Delete every
    //   such mirror event for all users (idempotent — the backfill no longer creates
    //   them, see the skip below). Pure predicate, no array casts (PR#107 lesson).
    let mig042 = { sensation_mirror_insights_deleted: 0 };
    try {
      const dl = await sql`DELETE FROM journey_events
        WHERE kind = 'insight'
          AND payload->>'source' = 'backfill_diary'
          AND payload->>'text' ~* '^\s*sensation\s*:'
        RETURNING id`;
      mig042.sensation_mirror_insights_deleted = dl.length;
      console.log('migration 042 (sensation-mirror insight prune): deleted', mig042.sensation_mirror_insights_deleted, 'duplicate insight events');
    } catch (e) { mig042.error = e.message; console.error('migration 042 (sensation-mirror insight prune):', e.message); }

    // ── Migration 043 (PR#114): FIRST-CLASS CHAINS. Promote the implicit
    //   "session_id == one flow" convention into a real entity (nm_chains +
    //   nm_chain_nodes with explicit minute-accurate timestamps and node positions).
    //   This is the backing store for the hybrid NeuroMap (one shared node sized by
    //   usage, info-panel chain list) and the per-chain Personal Path branches. No
    //   data is destroyed — chains are DERIVED from the already-populated
    //   nm_session_nodes bridge, so every historical flow un-folds into a chain on
    //   first run. Idempotent: tables use IF NOT EXISTS, chains key on session_id
    //   (UNIQUE) with ON CONFLICT DO NOTHING. Pure predicates, no array-cast deletes
    //   (PR#107 lesson). node_id/user_id are UUID to match nm_nodes (the spec's BIGINT
    //   was illustrative — this codebase keys users + nm_nodes by uuid).
    let mig043 = { chains_created: 0, chain_nodes_created: 0 };
    try {
      await sql`CREATE TABLE IF NOT EXISTS nm_chains (
        id BIGSERIAL PRIMARY KEY,
        user_id UUID NOT NULL,
        session_id TEXT NOT NULL,
        started_at TIMESTAMPTZ NOT NULL,
        finished_at TIMESTAMPTZ NOT NULL,
        source TEXT,
        created_at TIMESTAMPTZ DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS nm_chains_user_started_idx ON nm_chains(user_id, started_at)`;
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS nm_chains_session_uidx ON nm_chains(session_id)`;
      await sql`CREATE TABLE IF NOT EXISTS nm_chain_nodes (
        chain_id BIGINT NOT NULL REFERENCES nm_chains(id) ON DELETE CASCADE,
        node_id UUID NOT NULL REFERENCES nm_nodes(id) ON DELETE CASCADE,
        position INT NOT NULL,
        PRIMARY KEY (chain_id, node_id, position)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS nm_chain_nodes_node_idx ON nm_chain_nodes(node_id)`;
      // Backfill: every distinct (user, session) in the bridge table becomes a chain.
      const sessGroups = await sql`
        SELECT user_id, session_id, MIN(created_at) AS started_at, MAX(created_at) AS finished_at
        FROM nm_session_nodes
        WHERE session_id IS NOT NULL
        GROUP BY user_id, session_id`;
      for (const g of sessGroups) {
       try {
        // Order this session's nodes: body-first (so a chain reads body→sensation→…),
        // then by created_at, for a stable position index.
        const nodes = await sql`
          SELECT sn.node_id, n.type,
            CASE WHEN n.type = 'area' AND n.metadata->>'area_kind' = 'body' THEN 0
                 WHEN n.type = 'sensation' THEN 1 ELSE 2 END AS body_rank
          FROM nm_session_nodes sn JOIN nm_nodes n ON n.id = sn.node_id
          WHERE sn.user_id = ${g.user_id} AND sn.session_id = ${g.session_id}
          ORDER BY sn.created_at ASC, body_rank ASC, sn.node_id ASC`;
        if (!nodes.length) continue;
        const src =
          (nodes.some(n => n.type === 'emotion') && 'emotion') ||
          (nodes.some(n => n.type === 'sensation' || n.type === 'area') && 'sensation') ||
          (nodes.some(n => n.type === 'thought' || n.type === 'concept') && 'thought') ||
          'diary';
        const ins = await sql`
          INSERT INTO nm_chains (user_id, session_id, started_at, finished_at, source)
          VALUES (${g.user_id}, ${g.session_id}, ${g.started_at}, ${g.finished_at}, ${src})
          ON CONFLICT (session_id) DO NOTHING
          RETURNING id`;
        if (!ins.length) continue;   // already backfilled on an earlier run
        const chainId = ins[0].id;
        mig043.chains_created++;
        let pos = 0;
        for (const nd of nodes) {
          await sql`INSERT INTO nm_chain_nodes (chain_id, node_id, position)
                    VALUES (${chainId}, ${nd.node_id}, ${pos})
                    ON CONFLICT DO NOTHING`;
          pos++; mig043.chain_nodes_created++;
        }
       } catch (ge) { mig043.skipped = (mig043.skipped || 0) + 1; }
      }
      mig043.backfilled_chains = mig043.chains_created;
      console.log('migration 043 (first-class chains): created', mig043.chains_created, 'chains,', mig043.chain_nodes_created, 'chain-node links');
    } catch (e) { mig043.error = e.message; console.error('migration 043 (first-class chains):', e.message); }

    // ── Migration 046 (PR#117): Diet / «Тип питания» ──────────────────────────
    // diets (15 reference patterns), diagnosis_diets (recommend/contra links to
    // human_conditions.slug), user_diet (one primary per user), diet_events (the
    // minimal once-a-day "how I ate" log; also mirrored onto the Personal Path as
    // journey_events). target_organs_* hold BodyAtlas seed-ids (brain/heart/liver/
    // kidneys/pancreas/lungs/endocrine/gi-tract) so the diet card tints the 3D body
    // green (positive) / red (negative) directly. Idempotent: CREATE IF NOT EXISTS,
    // seed INSERT … ON CONFLICT DO NOTHING + UPDATE refresh.
    let mig046 = { diets_seeded: 0, diagnosis_links: 0 };
    try {
      await sql`CREATE TABLE IF NOT EXISTS diets (
        id BIGSERIAL PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        name_ru TEXT, name_en TEXT, name_es TEXT,
        description_ru TEXT, description_en TEXT, description_es TEXT,
        pros_ru TEXT[], pros_en TEXT[], pros_es TEXT[],
        cons_ru TEXT[], cons_en TEXT[], cons_es TEXT[],
        target_organs_positive TEXT[], target_organs_negative TEXT[],
        sort_order INT DEFAULT 100
      )`;
      await sql`CREATE TABLE IF NOT EXISTS diagnosis_diets (
        diagnosis_slug TEXT NOT NULL,
        diet_id BIGINT NOT NULL REFERENCES diets(id) ON DELETE CASCADE,
        recommendation TEXT,
        notes TEXT,
        PRIMARY KEY (diagnosis_slug, diet_id)
      )`;
      await sql`CREATE TABLE IF NOT EXISTS user_diet (
        user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        primary_diet_slug TEXT,
        started_at DATE,
        updated_at TIMESTAMPTZ DEFAULT now()
      )`;
      await sql`CREATE TABLE IF NOT EXISTS diet_events (
        id BIGSERIAL PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        event_kind TEXT NOT NULL,
        notes TEXT,
        occurred_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS diet_events_user_time ON diet_events(user_id, occurred_at)`;

      const DIETS = [
        { slug:'western', sort:10,
          nr:'Западный (стандартный)', ne:'Western (Standard)', ns:'Occidental (estándar)',
          dr:'Преобладание фастфуда, сахара и ультрапереработанных продуктов; мало клетчатки и цельных продуктов.',
          de:'Heavy on fast food, sugar and ultra-processed products; low in fibre and whole foods.',
          ds:'Predominio de comida rápida, azúcar y ultraprocesados; poca fibra y alimentos integrales.',
          pr:['Доступность','Привычность'], pe:['Accessible','Familiar'], ps:['Accesible','Familiar'],
          cr:['Высокий сахар и трансжиры','Хроническое воспаление','Риск ожирения и диабета'],
          ce:['High sugar and trans fats','Chronic inflammation','Obesity and diabetes risk'],
          cs:['Mucho azúcar y grasas trans','Inflamación crónica','Riesgo de obesidad y diabetes'],
          pos:[], neg:['liver','heart','brain','gi-tract'] },
        { slug:'mediterranean', sort:20,
          nr:'Средиземноморская', ne:'Mediterranean', ns:'Mediterránea',
          dr:'Оливковое масло, рыба, овощи, бобовые, орехи и цельные зёрна; красное мясо ограничено.',
          de:'Olive oil, fish, vegetables, legumes, nuts and whole grains; red meat limited.',
          ds:'Aceite de oliva, pescado, verduras, legumbres, frutos secos y cereales integrales; carne roja limitada.',
          pr:['Здоровье сердца и сосудов','Поддержка когнитивных функций','Богата клетчаткой'],
          pe:['Heart and vessel health','Supports cognition','Rich in fibre'],
          ps:['Salud cardiovascular','Apoya la cognición','Rica en fibra'],
          cr:['Требует свежих продуктов'], ce:['Needs fresh produce'], cs:['Requiere productos frescos'],
          pos:['heart','brain','gi-tract'], neg:[] },
        { slug:'keto', sort:30,
          nr:'Кето / LCHF', ne:'Keto / LCHF', ns:'Keto / LCHF',
          dr:'Высокий жир, очень низкий углевод; организм переходит на кетоны как источник энергии.',
          de:'High fat, very low carb; the body shifts to ketones for fuel.',
          ds:'Alto en grasa, muy bajo en carbohidratos; el cuerpo usa cetonas como energía.',
          pr:['Стабильный уровень сахара','Снижение веса','Ясность мышления у части людей'],
          pe:['Stable blood sugar','Weight loss','Mental clarity for some'],
          ps:['Glucemia estable','Pérdida de peso','Claridad mental en algunos'],
          cr:['Нагрузка на печень и почки','Дефицит клетчатки','Тяжело придерживаться'],
          ce:['Load on liver and kidneys','Low fibre','Hard to sustain'],
          cs:['Carga hepática y renal','Poca fibra','Difícil de mantener'],
          pos:['brain'], neg:['liver','kidneys'] },
        { slug:'paleo', sort:40,
          nr:'Палео', ne:'Paleo', ns:'Paleo',
          dr:'Мясо, рыба, овощи, фрукты и орехи; без зерновых, молочных продуктов и сахара.',
          de:'Meat, fish, vegetables, fruit and nuts; no grains, dairy or sugar.',
          ds:'Carne, pescado, verduras, fruta y frutos secos; sin cereales, lácteos ni azúcar.',
          pr:['Минимум переработки','Стабильная энергия','Меньше сахара'],
          pe:['Minimally processed','Stable energy','Less sugar'],
          ps:['Mínimo procesamiento','Energía estable','Menos azúcar'],
          cr:['Дороговизна','Исключает цельные зёрна'], ce:['Can be costly','Excludes whole grains'],
          cs:['Puede ser costosa','Excluye cereales integrales'],
          pos:['gi-tract','pancreas'], neg:[] },
        { slug:'vegetarian', sort:50,
          nr:'Вегетарианство (ово-лакто)', ne:'Vegetarian (ovo-lacto)', ns:'Vegetariana (ovo-lacto)',
          dr:'Растительная пища плюс молочные продукты и яйца; без мяса и рыбы.',
          de:'Plant foods plus dairy and eggs; no meat or fish.',
          ds:'Alimentos vegetales más lácteos y huevos; sin carne ni pescado.',
          pr:['Богата клетчаткой','Польза для сердца','Поддержка микробиоты'],
          pe:['High fibre','Heart benefits','Supports microbiome'],
          ps:['Rica en fibra','Beneficios cardíacos','Apoya la microbiota'],
          cr:['Риск дефицита B12 и железа'], ce:['B12 and iron deficiency risk'],
          cs:['Riesgo de déficit de B12 y hierro'],
          pos:['heart','gi-tract'], neg:[] },
        { slug:'vegan', sort:60,
          nr:'Веганство', ne:'Vegan', ns:'Vegana',
          dr:'Только растительная пища; исключаются все продукты животного происхождения.',
          de:'Entirely plant-based; all animal products excluded.',
          ds:'Totalmente vegetal; se excluyen todos los productos animales.',
          pr:['Низкий насыщенный жир','Здоровье сосудов','Богата клетчаткой'],
          pe:['Low saturated fat','Vessel health','High fibre'],
          ps:['Poca grasa saturada','Salud vascular','Rica en fibra'],
          cr:['Требует добавок B12','Риск дефицита железа, омега-3, D'],
          ce:['Needs B12 supplements','Risk of iron, omega-3, D deficiency'],
          cs:['Requiere suplemento de B12','Riesgo de déficit de hierro, omega-3, D'],
          pos:['heart','gi-tract'], neg:[] },
        { slug:'dash', sort:70,
          nr:'DASH', ne:'DASH', ns:'DASH',
          dr:'Низкое содержание соли, много фруктов и овощей; разработана при гипертонии.',
          de:'Low sodium, rich in fruit and vegetables; designed for hypertension.',
          ds:'Baja en sodio, rica en frutas y verduras; diseñada para la hipertensión.',
          pr:['Снижает давление','Здоровье почек','Польза для сердца'],
          pe:['Lowers blood pressure','Kidney health','Heart benefits'],
          ps:['Reduce la presión','Salud renal','Beneficios cardíacos'],
          cr:['Требует контроля соли'], ce:['Needs sodium tracking'], cs:['Requiere controlar el sodio'],
          pos:['heart','kidneys'], neg:[] },
        { slug:'carnivore', sort:80,
          nr:'Карнивор', ne:'Carnivore', ns:'Carnívora',
          dr:'Только животная пища: мясо, рыба, яйца; полностью без растительных продуктов.',
          de:'Animal foods only: meat, fish, eggs; no plant foods at all.',
          ds:'Solo alimentos de origen animal: carne, pescado, huevos; sin vegetales.',
          pr:['Высокая сытость','Простота','Стабильный сахар'],
          pe:['High satiety','Simple','Stable blood sugar'],
          ps:['Mucha saciedad','Sencilla','Glucemia estable'],
          cr:['Нет клетчатки','Нагрузка на сосуды и почки','Бедность нутриентами'],
          ce:['No fibre','Load on vessels and kidneys','Nutrient-poor'],
          cs:['Sin fibra','Carga vascular y renal','Pobre en nutrientes'],
          pos:[], neg:['gi-tract','heart','kidneys'] },
        { slug:'intermittent_fasting', sort:90,
          nr:'Интервальное голодание', ne:'Intermittent Fasting', ns:'Ayuno intermitente',
          dr:'Ограничение времени приёма пищи (16:8, OMAD, 5:2); важен не состав, а окно питания.',
          de:'Time-restricted eating (16:8, OMAD, 5:2); the eating window matters more than content.',
          ds:'Alimentación con restricción horaria (16:8, OMAD, 5:2); importa la ventana, no el contenido.',
          pr:['Чувствительность к инсулину','Аутофагия','Простота режима'],
          pe:['Insulin sensitivity','Autophagy','Simple schedule'],
          ps:['Sensibilidad a la insulina','Autofagia','Horario sencillo'],
          cr:['Не подходит при некоторых состояниях','Риск переедания в окно'],
          ce:['Not for some conditions','Overeating risk in window'],
          cs:['No apto en ciertas condiciones','Riesgo de atracón en la ventana'],
          pos:['liver','pancreas','brain'], neg:[] },
        { slug:'wfpb', sort:100,
          nr:'Цельная растительная (WFPB)', ne:'Whole-food plant-based', ns:'Vegetal integral (WFPB)',
          dr:'Цельные растительные продукты с минимальной обработкой; масла и сахар сведены к минимуму.',
          de:'Whole, minimally processed plant foods; oils and sugar kept minimal.',
          ds:'Alimentos vegetales integrales y poco procesados; aceites y azúcar al mínimo.',
          pr:['Сильная польза для сердца','Здоровье сосудов и мозга','Богата клетчаткой'],
          pe:['Strong heart benefits','Vessel and brain health','High fibre'],
          ps:['Gran beneficio cardíaco','Salud vascular y cerebral','Rica en fibra'],
          cr:['Требует планирования','B12 из добавок'], ce:['Needs planning','B12 from supplements'],
          cs:['Requiere planificación','B12 de suplemento'],
          pos:['heart','gi-tract','brain'], neg:[] },
        { slug:'gluten_free', sort:110,
          nr:'Безглютеновая', ne:'Gluten-free', ns:'Sin gluten',
          dr:'Исключение глютена (пшеница, рожь, ячмень); необходима при целиакии и чувствительности.',
          de:'Excludes gluten (wheat, rye, barley); needed for celiac disease and sensitivity.',
          ds:'Excluye el gluten (trigo, centeno, cebada); necesaria en celiaquía y sensibilidad.',
          pr:['Снимает симптомы при целиакии','Здоровье кишечника'],
          pe:['Relieves celiac symptoms','Gut health'], ps:['Alivia síntomas celíacos','Salud intestinal'],
          cr:['Без необходимости не полезнее','Переработанные «GF» продукты'],
          ce:['No benefit without need','Processed "GF" products'],
          cs:['Sin necesidad no aporta más','Productos «GF» procesados'],
          pos:['gi-tract'], neg:[] },
        { slug:'low_fodmap', sort:120,
          nr:'Low-FODMAP', ne:'Low-FODMAP', ns:'Baja en FODMAP',
          dr:'Ограничение ферментируемых углеводов; протокол при синдроме раздражённого кишечника (СРК).',
          de:'Restricts fermentable carbs; a protocol for irritable bowel syndrome (IBS).',
          ds:'Restringe carbohidratos fermentables; protocolo para el síndrome de intestino irritable (SII).',
          pr:['Снижает вздутие и боль при СРК','Структурированный протокол'],
          pe:['Reduces IBS bloating and pain','Structured protocol'],
          ps:['Reduce hinchazón y dolor del SII','Protocolo estructurado'],
          cr:['Сложна','Не предназначена надолго','Лучше с диетологом'],
          ce:['Complex','Not for long term','Best with a dietitian'],
          cs:['Compleja','No para largo plazo','Mejor con nutricionista'],
          pos:['gi-tract'], neg:[] },
        { slug:'high_protein', sort:130,
          nr:'Высокобелковая (бодибилдинг)', ne:'High-protein (bodybuilding)', ns:'Alta en proteínas',
          dr:'Повышенный белок для роста и сохранения мышц; обычно с силовыми тренировками.',
          de:'Elevated protein for muscle growth and retention; usually paired with strength training.',
          ds:'Proteína elevada para crecer y conservar músculo; suele combinarse con fuerza.',
          pr:['Рост и сохранение мышц','Высокая сытость'],
          pe:['Muscle growth and retention','High satiety'],
          ps:['Crecimiento y retención muscular','Mucha saciedad'],
          cr:['Нагрузка на почки при их болезни','Часто мало клетчатки'],
          ce:['Kidney load if disease present','Often low fibre'],
          cs:['Carga renal si hay enfermedad','A menudo poca fibra'],
          pos:[], neg:['kidneys'] },
        { slug:'religious', sort:140,
          nr:'Религиозная (халяль / кошер)', ne:'Religious (halal / kosher)', ns:'Religiosa (halal / kosher)',
          dr:'Питание по религиозным правилам (халяль, кошер): дозволенные продукты и способы приготовления.',
          de:'Eating by religious rules (halal, kosher): permitted foods and preparation methods.',
          ds:'Alimentación según reglas religiosas (halal, kosher): alimentos y preparación permitidos.',
          pr:['Чёткие правила','Контроль качества продуктов','Культурная преемственность'],
          pe:['Clear rules','Food quality control','Cultural continuity'],
          ps:['Reglas claras','Control de calidad','Continuidad cultural'],
          cr:['Влияние зависит от конкретного рациона'], ce:['Effect depends on the actual diet'],
          cs:['El efecto depende de la dieta real'],
          pos:[], neg:[] },
        { slug:'russian_traditional', sort:150,
          nr:'Русская традиционная', ne:'Russian traditional', ns:'Rusa tradicional',
          dr:'Щи, каши, мясо, молочные продукты, соленья и хлеб; сытная и согревающая, но солёная и жирная.',
          de:'Cabbage soups, porridges, meat, dairy, pickles and bread; hearty and warming, but salty and fatty.',
          ds:'Sopas de col, gachas, carne, lácteos, encurtidos y pan; contundente, pero salada y grasa.',
          pr:['Цельные домашние продукты','Согревающая и сытная'],
          pe:['Whole home-cooked foods','Warming and filling'],
          ps:['Comida casera integral','Reconfortante y saciante'],
          cr:['Много соли и животного жира','Нагрузка на желудок и сосуды'],
          ce:['High salt and animal fat','Load on stomach and vessels'],
          cs:['Mucha sal y grasa animal','Carga gástrica y vascular'],
          pos:[], neg:['gi-tract','heart'] }
      ];
      for (const d of DIETS) {
        await sql`INSERT INTO diets
          (slug, name_ru, name_en, name_es, description_ru, description_en, description_es,
           pros_ru, pros_en, pros_es, cons_ru, cons_en, cons_es,
           target_organs_positive, target_organs_negative, sort_order)
          VALUES (${d.slug}, ${d.nr}, ${d.ne}, ${d.ns}, ${d.dr}, ${d.de}, ${d.ds},
           ${d.pr}::text[], ${d.pe}::text[], ${d.ps}::text[], ${d.cr}::text[], ${d.ce}::text[], ${d.cs}::text[],
           ${d.pos}::text[], ${d.neg}::text[], ${d.sort})
          ON CONFLICT (slug) DO NOTHING`;
        await sql`UPDATE diets SET
           name_ru=${d.nr}, name_en=${d.ne}, name_es=${d.ns},
           description_ru=${d.dr}, description_en=${d.de}, description_es=${d.ds},
           pros_ru=${d.pr}::text[], pros_en=${d.pe}::text[], pros_es=${d.ps}::text[],
           cons_ru=${d.cr}::text[], cons_en=${d.ce}::text[], cons_es=${d.cs}::text[],
           target_organs_positive=${d.pos}::text[], target_organs_negative=${d.neg}::text[],
           sort_order=${d.sort}
          WHERE slug=${d.slug}`;
        mig046.diets_seeded++;
      }

      // diagnosis_diets — link diets to EXISTING human_conditions slugs (recommend/contra).
      const DLINKS = [
        ['type2-diabetes','mediterranean','recommended'], ['type2-diabetes','dash','recommended'],
        ['type2-diabetes','wfpb','recommended'], ['type2-diabetes','keto','recommended'],
        ['type2-diabetes','western','contraindicated'],
        ['hypertension','dash','recommended'], ['hypertension','mediterranean','recommended'],
        ['hypertension','wfpb','recommended'], ['hypertension','western','contraindicated'],
        ['hypertension','russian_traditional','contraindicated'], ['hypertension','carnivore','contraindicated'],
        ['ibs','low_fodmap','recommended'], ['ibs','western','contraindicated'],
        ['gastritis','mediterranean','recommended'], ['gastritis','western','contraindicated'],
        ['gastritis','russian_traditional','contraindicated'], ['gastritis','carnivore','contraindicated'],
        ['gerd','mediterranean','recommended'], ['gerd','western','contraindicated'],
        ['gerd','keto','contraindicated'],
        ['crohns','low_fodmap','recommended'], ['crohns','western','contraindicated'],
        ['type1-diabetes','mediterranean','recommended'], ['type1-diabetes','western','contraindicated']
      ];
      for (const [cslug, dslug, rec] of DLINKS) {
        try {
          await sql`INSERT INTO diagnosis_diets (diagnosis_slug, diet_id, recommendation)
            SELECT ${cslug}, id, ${rec} FROM diets WHERE slug=${dslug}
            ON CONFLICT (diagnosis_slug, diet_id) DO UPDATE SET recommendation=EXCLUDED.recommendation`;
          mig046.diagnosis_links++;
        } catch (le) { /* skip a link if the diet row is missing */ }
      }
      console.log('migration 046 (diets): seeded', mig046.diets_seeded, 'diets,', mig046.diagnosis_links, 'diagnosis links');
    } catch (e) { mig046.error = e.message; console.error('migration 046 (diets):', e.message); }

    // ── Migration 044 (PR#115): "My diagnoses" + medical files ──
    // NOTE: the PR spec wrote user_id BIGINT, but users.id is UUID in this DB
    // (see migration 005). Using BIGINT would make the FK fail at create time,
    // so we mirror the real schema and use UUID.
    let mig044 = { ok: false };
    try {
      await sql`CREATE TABLE IF NOT EXISTS user_diagnoses (
        id BIGSERIAL PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        diagnosis_slug TEXT NOT NULL,
        diagnosed_at DATE,
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT now(),
        UNIQUE (user_id, diagnosis_slug)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS user_diagnoses_user_idx ON user_diagnoses(user_id)`;
      await sql`CREATE TABLE IF NOT EXISTS user_medical_files (
        id BIGSERIAL PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_diagnosis_id BIGINT REFERENCES user_diagnoses(id) ON DELETE SET NULL,
        filename TEXT NOT NULL,
        display_name TEXT NOT NULL,
        doc_type TEXT,
        doc_date DATE NOT NULL,
        description TEXT,
        storage_url TEXT NOT NULL,
        size_bytes INT NOT NULL,
        mime_type TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS user_medical_files_user_idx ON user_medical_files(user_id)`;
      await sql`CREATE INDEX IF NOT EXISTS user_medical_files_diag_idx ON user_medical_files(user_diagnosis_id)`;
      mig044.ok = true;
      console.log('migration 044 (user diagnoses + medical files): applied');
    } catch (e) { mig044.error = e.message; console.error('migration 044 (user diagnoses + medical files):', e.message); }

    // ── Migration 045 (PR#116): Medications & Substances. Creates `medications`
    //   (drugs + psychoactive substances) and the `diagnosis_medications` TEXT-slug
    //   join to human_conditions, then seeds 60+ rows from api/medications-seed.js
    //   (50 meds + 10 substances). Idempotent: CREATE … IF NOT EXISTS, ON CONFLICT
    //   (slug) DO UPDATE refreshes content so re-running picks up edited copy/organs.
    //   target_organs_* are BodyAtlas seed-ids (green=therapeutic, red=side-effect).
    //   (Migration 044 is reserved for the parallel Diagnoses PR#115.)
    let mig045 = { medications_seeded: 0, diagnosis_links: 0 };
    try {
      await sql`CREATE TABLE IF NOT EXISTS medications (
        id BIGSERIAL PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        kind TEXT NOT NULL DEFAULT 'medication',
        category TEXT,
        name_ru TEXT, name_en TEXT, name_es TEXT,
        brand_ru TEXT[] DEFAULT '{}', brand_us TEXT[] DEFAULT '{}',
        effect_positive_ru TEXT, effect_positive_en TEXT, effect_positive_es TEXT,
        effect_negative_ru TEXT, effect_negative_en TEXT, effect_negative_es TEXT,
        target_organs_positive TEXT[] DEFAULT '{}',
        target_organs_negative TEXT[] DEFAULT '{}',
        warning_ru TEXT, warning_en TEXT, warning_es TEXT,
        sort_order INT DEFAULT 100,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMPTZ DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_medications_kind ON medications(kind)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_medications_category ON medications(category)`;
      await sql`CREATE TABLE IF NOT EXISTS diagnosis_medications (
        diagnosis_slug TEXT NOT NULL,
        medication_id BIGINT NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
        is_primary BOOLEAN DEFAULT FALSE,
        notes TEXT,
        PRIMARY KEY (diagnosis_slug, medication_id)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_diagnosis_medications_med ON diagnosis_medications(medication_id)`;

      const { MEDICATIONS, DIAG_LINKS } = require('./medications-seed.js');
      for (const m of MEDICATIONS) {
        try {
          await sql`INSERT INTO medications
            (slug, kind, category, name_ru, name_en, name_es, brand_ru, brand_us,
             effect_positive_ru, effect_positive_en, effect_positive_es,
             effect_negative_ru, effect_negative_en, effect_negative_es,
             target_organs_positive, target_organs_negative,
             warning_ru, warning_en, warning_es, sort_order, is_active)
            VALUES (${m.slug}, ${m.kind}, ${m.category}, ${m.name_ru}, ${m.name_en}, ${m.name_es},
             ${m.brand_ru || []}::text[], ${m.brand_us || []}::text[],
             ${m.effect_positive_ru}, ${m.effect_positive_en}, ${m.effect_positive_es},
             ${m.effect_negative_ru}, ${m.effect_negative_en}, ${m.effect_negative_es},
             ${m.target_organs_positive || []}::text[], ${m.target_organs_negative || []}::text[],
             ${m.warning_ru}, ${m.warning_en}, ${m.warning_es}, ${m.sort_order || 100}, TRUE)
            ON CONFLICT (slug) DO UPDATE SET
             kind = EXCLUDED.kind, category = EXCLUDED.category,
             name_ru = EXCLUDED.name_ru, name_en = EXCLUDED.name_en, name_es = EXCLUDED.name_es,
             brand_ru = EXCLUDED.brand_ru, brand_us = EXCLUDED.brand_us,
             effect_positive_ru = EXCLUDED.effect_positive_ru, effect_positive_en = EXCLUDED.effect_positive_en, effect_positive_es = EXCLUDED.effect_positive_es,
             effect_negative_ru = EXCLUDED.effect_negative_ru, effect_negative_en = EXCLUDED.effect_negative_en, effect_negative_es = EXCLUDED.effect_negative_es,
             target_organs_positive = EXCLUDED.target_organs_positive, target_organs_negative = EXCLUDED.target_organs_negative,
             warning_ru = EXCLUDED.warning_ru, warning_en = EXCLUDED.warning_en, warning_es = EXCLUDED.warning_es,
             sort_order = EXCLUDED.sort_order, is_active = TRUE`;
          mig045.medications_seeded++;
        } catch (me) { mig045.skipped = (mig045.skipped || 0) + 1; }
      }
      // Links: resolve medication slug → id, then upsert the join rows.
      for (const diagSlug of Object.keys(DIAG_LINKS)) {
        for (const lk of DIAG_LINKS[diagSlug]) {
          try {
            const mrow = await sql`SELECT id FROM medications WHERE slug = ${lk.slug}`;
            if (!mrow.length) continue;
            await sql`INSERT INTO diagnosis_medications (diagnosis_slug, medication_id, is_primary)
              VALUES (${diagSlug}, ${mrow[0].id}, ${!!lk.is_primary})
              ON CONFLICT (diagnosis_slug, medication_id) DO UPDATE SET is_primary = EXCLUDED.is_primary`;
            mig045.diagnosis_links++;
          } catch (le) { mig045.skipped = (mig045.skipped || 0) + 1; }
        }
      }
      console.log('migration 045 (medications & substances): seeded', mig045.medications_seeded, 'meds,', mig045.diagnosis_links, 'diagnosis links');
    } catch (e) { mig045.error = e.message; console.error('migration 045 (medications & substances):', e.message); }

    // ── Migration 047 (PR#118) — ORPHAN journey_events cleanup ────────────────
    // Personal Path renders from journey_events. A NeuroMap node delete removes the
    // node + its journey_events (payload.nm_node_id match), but historical deletes —
    // and any delete that ran before this propagation existed — left journey_events
    // pointing at nm_nodes rows that no longer exist. Those ghosts still draw a branch
    // off the spine with the deleted concept (Nick's Issue #2). Sweep every event whose
    // payload.nm_node_id references a missing nm_nodes row, then drop journey_links that
    // dangle as a result. Idempotent (a clean DB deletes 0); pure subquery deletes (the
    // neon `= ANY(${jsArray}::bigint[])` cast SILENTLY THROWS — CLAUDE.md migration note).
    let mig047 = { orphan_events_deleted: 0, orphan_links_deleted: 0 };
    try {
      const oe = await sql`DELETE FROM journey_events
        WHERE payload ? 'nm_node_id'
          AND NULLIF(payload->>'nm_node_id','') IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM nm_nodes n WHERE n.id::text = journey_events.payload->>'nm_node_id'
          ) RETURNING id`;
      mig047.orphan_events_deleted = oe.length;
      if (oe.length) {
        const ol = await sql`DELETE FROM journey_links jl
          WHERE NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_a)
             OR NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_b) RETURNING event_a`;
        mig047.orphan_links_deleted = ol.length;
      }
      console.log('migration 047 (orphan journey_events): deleted', mig047.orphan_events_deleted, 'events,', mig047.orphan_links_deleted, 'dangling links');
    } catch (e) { mig047.error = e.message; console.error('migration 047 (orphan journey_events):', e.message); }

    // ── 048 (PR#121): per-organ effect descriptions for the Meds 3D tooltip. Adds the
    //    organ_effects jsonb column and backfills it, then RE-DERIVES target_organs so the
    //    green/red tint and the tooltip agree: organ_effects is authoritative on polarity
    //    (an organ moves to the list its effect names), brain sub-region keys REPLACE the
    //    generic 'brain'/'nervous' tint target (so e.g. cannabis splits amygdala vs
    //    hippocampus instead of glowing the whole brain), and organs NOT covered by
    //    organ_effects (e.g. prednisolone's joints/vessels/skin) are preserved. Idempotent.
    let mig048 = { organ_effects_set: 0, target_organs_updated: 0 };
    try {
      const { ORGAN_EFFECTS } = require('./medications-pr121-data.js');
      await sql`ALTER TABLE medications ADD COLUMN IF NOT EXISTS organ_effects jsonb DEFAULT '{}'::jsonb`;
      for (const [slug, effects] of Object.entries(ORGAN_EFFECTS)) {
        try {
          const cur = await sql`SELECT id, target_organs_positive, target_organs_negative FROM medications WHERE slug = ${slug}`;
          if (!cur.length) continue;
          const row = cur[0];
          const posKeys = Object.keys(effects).filter(k => effects[k].effect === 'positive');
          const negKeys = Object.keys(effects).filter(k => effects[k].effect === 'negative');
          const posSet = new Set(posKeys), negSet = new Set(negKeys);
          const hasBrainSub = Object.keys(effects).some(k => k.indexOf('brain_') === 0);
          const drop = new Set(hasBrainSub ? ['brain', 'nervous'] : []);
          const mergePos = Array.from(new Set([...(row.target_organs_positive || []).filter(x => !drop.has(x) && !negSet.has(x)), ...posKeys]));
          const mergeNeg = Array.from(new Set([...(row.target_organs_negative || []).filter(x => !drop.has(x) && !posSet.has(x)), ...negKeys]));
          await sql`UPDATE medications
            SET organ_effects = ${JSON.stringify(effects)}::jsonb,
                target_organs_positive = ${mergePos}::text[],
                target_organs_negative = ${mergeNeg}::text[]
            WHERE id = ${row.id}`;
          mig048.organ_effects_set++; mig048.target_organs_updated++;
        } catch (ie) { mig048.skipped = (mig048.skipped || 0) + 1; }
      }
      console.log('migration 048 (organ_effects):', mig048.organ_effects_set, 'meds tagged');
    } catch (e) { mig048.error = e.message; console.error('migration 048 (organ_effects):', e.message); }

    // ── 049 (PR#121): extra clinically-accurate diagnosis↔medication links (mig045 seeded
    //    only ~10-20%). Standard-of-care / FDA-indicated pairs only (see medications-pr121-data.js).
    //    diagnosis_slug TEXT join (no FK) so catalog slugs (gpa/breast_cancer/…) are fine.
    let mig049 = { diagnosis_links: 0 };
    try {
      const { DIAG_LINKS_EXT } = require('./medications-pr121-data.js');
      for (const diagSlug of Object.keys(DIAG_LINKS_EXT)) {
        for (const lk of DIAG_LINKS_EXT[diagSlug]) {
          try {
            const mrow = await sql`SELECT id FROM medications WHERE slug = ${lk.slug}`;
            if (!mrow.length) continue;
            await sql`INSERT INTO diagnosis_medications (diagnosis_slug, medication_id, is_primary, notes)
              VALUES (${diagSlug}, ${mrow[0].id}, ${!!lk.is_primary}, ${lk.notes || ''})
              ON CONFLICT (diagnosis_slug, medication_id) DO UPDATE SET is_primary = EXCLUDED.is_primary, notes = EXCLUDED.notes`;
            mig049.diagnosis_links++;
          } catch (le) { mig049.skipped = (mig049.skipped || 0) + 1; }
        }
      }
      console.log('migration 049 (dx-med links):', mig049.diagnosis_links, 'links upserted');
    } catch (e) { mig049.error = e.message; console.error('migration 049 (dx-med links):', e.message); }

    // ── Migration 051 (PR#123 D2) — full dangling-reference sweep ─────────────
    // The node-delete endpoint already propagates (nm_nodes + nm_links + nm_session_nodes
    // + nm_chain_nodes + journey_events by payload.nm_node_id). But deletes that ran before
    // that propagation existed (and any wipe that missed one table) left dangling refs to
    // now-missing nm_nodes, so a deleted concept keeps drawing a branch off the Path spine
    // (Nick's D2: "вчерашние удалённые узлы всё ещё на Пути"). This is a SUPERSET of mig047:
    // sweep every table that points at an nm_nodes id which no longer exists, then prune the
    // chains that empties and the journey_links that dangle. Pure subquery deletes (the neon
    // `= ANY(${jsArray})` cast silently throws — CLAUDE.md note). Idempotent (clean DB → 0).
    let mig051 = { orphan_events: 0, orphan_session_nodes: 0, orphan_chain_nodes: 0, chains_pruned: 0, orphan_links: 0 };
    try {
      const oe = await sql`DELETE FROM journey_events
        WHERE payload ? 'nm_node_id'
          AND NULLIF(payload->>'nm_node_id','') IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM nm_nodes n WHERE n.id::text = journey_events.payload->>'nm_node_id')
        RETURNING id`;
      mig051.orphan_events = oe.length;
      const osn = await sql`DELETE FROM nm_session_nodes
        WHERE NOT EXISTS (SELECT 1 FROM nm_nodes n WHERE n.id = nm_session_nodes.node_id) RETURNING node_id`;
      mig051.orphan_session_nodes = osn.length;
      const ocn = await sql`DELETE FROM nm_chain_nodes
        WHERE NOT EXISTS (SELECT 1 FROM nm_nodes n WHERE n.id = nm_chain_nodes.node_id) RETURNING chain_id`;
      mig051.orphan_chain_nodes = ocn.length;
      const cp = await sql`DELETE FROM nm_chains
        WHERE NOT EXISTS (SELECT 1 FROM nm_chain_nodes cn WHERE cn.chain_id = nm_chains.id) RETURNING id`;
      mig051.chains_pruned = cp.length;
      const ol = await sql`DELETE FROM journey_links jl
        WHERE NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_a)
           OR NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_b) RETURNING event_a`;
      mig051.orphan_links = ol.length;
      console.log('migration 051 (dangling refs):', JSON.stringify(mig051));
    } catch (e) { mig051.error = e.message; console.error('migration 051 (dangling refs):', e.message); }

    // ── Migration 052 (PR#125 Issue 2) — legacy `nm_node_ids` ARRAY Path ghosts ───────
    // mig047/051 and BOTH delete tools (node-delete + wipe-day) match ONLY the singular
    // payload.nm_node_id. But an older save shape stored a node ARRAY under
    // payload.nm_node_ids (still READ by the mig040 session-merge backfill, L1691, and by
    // the Path position resolver — never written by current code). When such a legacy
    // event's nodes were later deleted, nothing swept the event, so it kept drawing a
    // standalone branch off the Path spine (Nick's D2: mig051 reported orphan_events=0 yet
    // the ghosts stayed — they were array-shaped, invisible to the singular-key sweep).
    // Delete a journey_event ONLY when its whole nm_node_ids array references zero surviving
    // nm_nodes (a fully-deleted felt experience); keep it if ANY member still lives. Then
    // prune dangling links. Pure subquery, idempotent (clean DB → 0).
    let mig052 = { orphan_array_events: 0, orphan_links: 0 };
    try {
      const oae = await sql`DELETE FROM journey_events je
        WHERE je.payload ? 'nm_node_ids'
          AND jsonb_typeof(je.payload->'nm_node_ids') = 'array'
          AND jsonb_array_length(je.payload->'nm_node_ids') > 0
          AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(je.payload->'nm_node_ids') AS elem
            JOIN nm_nodes n ON n.id::text = elem
          )
        RETURNING id`;
      mig052.orphan_array_events = oae.length;
      const ol2 = await sql`DELETE FROM journey_links jl
        WHERE NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_a)
           OR NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_b) RETURNING event_a`;
      mig052.orphan_links = ol2.length;
      console.log('migration 052 (nm_node_ids array ghosts):', JSON.stringify(mig052));
    } catch (e) { mig052.error = e.message; console.error('migration 052 (array ghosts):', e.message); }

    // ── migration 053 (PR R2): asset migration audit log ──────────────────────
    // One row per source asset copied into R2. Drives idempotency of the
    // /api/admin/migrate-assets-to-r2 sweep and the mig054 URL rewrite.
    let mig053 = { ok: false };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS asset_migration_log (
          id BIGSERIAL PRIMARY KEY,
          source_path TEXT NOT NULL UNIQUE,
          r2_key TEXT NOT NULL,
          r2_url TEXT,
          bucket TEXT NOT NULL,
          size_bytes BIGINT,
          sha256 TEXT,
          migrated_at TIMESTAMPTZ DEFAULT now(),
          verified BOOLEAN DEFAULT false
        )`;
      mig053.ok = true;
    } catch (e) { mig053.error = e.message; console.error('migration 053 (asset_migration_log):', e.message); }

    // ── migration 054 (PR R2): rewrite DB asset URLs → R2 public URLs ─────────
    // After the asset sweep populates asset_migration_log, point practices.audio_url
    // at R2 for every VERIFIED asset. Idempotent (empty log → 0 rewrites); the repo
    // copies on neuroattention.org keep working, so this never breaks playback.
    let mig054 = { audio_urls_rewritten: 0 };
    try {
      const rows = await sql`
        UPDATE practices p
           SET audio_url = l.r2_url
          FROM asset_migration_log l
         WHERE l.verified = true
           AND l.r2_url IS NOT NULL
           AND p.audio_url = 'https://neuroattention.org/' || l.source_path
        RETURNING p.id`;
      mig054.audio_urls_rewritten = rows.length;
      console.log('migration 054 (asset url rewrite): rewrote', rows.length, 'audio_url rows');
    } catch (e) { mig054.error = e.message; console.error('migration 054 (asset url rewrite):', e.message); }

    // ── migration 058 (PR Library): the Library tool tables + seed ───────────
    // Six first-class content tables (terms/articles/theories/research/functions/
    // methods). `content` is JSONB keyed by language ({ en:{...} }) so ru/es
    // translations slot in later WITHOUT a schema change. Seeded from
    // api/library-seed.js with ON CONFLICT (slug) DO UPDATE so re-running refreshes
    // copy. English-only at launch. Per-row try/catch; idempotent.
    let mig058 = { terms: 0, articles: 0, theories: 0, research: 0, functions: 0, methods: 0 };
    try {
      await sql`CREATE TABLE IF NOT EXISTS library_terms (
        id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, content JSONB NOT NULL DEFAULT '{}',
        related_slugs TEXT[] DEFAULT '{}', sort_order INT DEFAULT 100, is_active BOOLEAN DEFAULT TRUE,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`;
      await sql`CREATE TABLE IF NOT EXISTS library_theories (
        id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, content JSONB NOT NULL DEFAULT '{}',
        status TEXT, sources TEXT[] DEFAULT '{}', sort_order INT DEFAULT 100, is_active BOOLEAN DEFAULT TRUE,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`;
      await sql`CREATE TABLE IF NOT EXISTS library_articles (
        id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, content JSONB NOT NULL DEFAULT '{}',
        format TEXT DEFAULT 'rich', pdf_url TEXT, pdf_filename TEXT, cover_url TEXT,
        authors TEXT[] DEFAULT '{}', source_url TEXT, sort_order INT DEFAULT 100, is_active BOOLEAN DEFAULT TRUE,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`;
      await sql`CREATE TABLE IF NOT EXISTS library_research (
        id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, content JSONB NOT NULL DEFAULT '{}',
        topic TEXT, source_url TEXT, authors TEXT[] DEFAULT '{}', format TEXT DEFAULT 'rich',
        pdf_url TEXT, pdf_filename TEXT, sort_order INT DEFAULT 100, is_active BOOLEAN DEFAULT TRUE,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`;
      await sql`CREATE TABLE IF NOT EXISTS library_functions (
        id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, content JSONB NOT NULL DEFAULT '{}',
        body_regions TEXT[] DEFAULT '{}', sort_order INT DEFAULT 100, is_active BOOLEAN DEFAULT TRUE,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`;
      await sql`CREATE TABLE IF NOT EXISTS library_methods (
        id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, content JSONB NOT NULL DEFAULT '{}',
        category TEXT, sort_order INT DEFAULT 100, is_active BOOLEAN DEFAULT TRUE,
        created_by UUID, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now())`;

      const LIB = require('./library-seed.js');
      for (const r of (LIB.TERMS || [])) {
        try {
          await sql`INSERT INTO library_terms (slug, content, related_slugs, sort_order)
            VALUES (${r.slug}, ${JSON.stringify(r.content)}::jsonb, ${r.related_slugs || []}::text[], ${r.sort_order || 100})
            ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, related_slugs = EXCLUDED.related_slugs,
              sort_order = EXCLUDED.sort_order, updated_at = now()`;
          mig058.terms++;
        } catch (e) { mig058.skipped = (mig058.skipped || 0) + 1; }
      }
      for (const r of (LIB.THEORIES || [])) {
        try {
          await sql`INSERT INTO library_theories (slug, content, status, sources, sort_order)
            VALUES (${r.slug}, ${JSON.stringify(r.content)}::jsonb, ${r.status || null}, ${r.sources || []}::text[], ${r.sort_order || 100})
            ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, status = EXCLUDED.status,
              sources = EXCLUDED.sources, sort_order = EXCLUDED.sort_order, updated_at = now()`;
          mig058.theories++;
        } catch (e) { mig058.skipped = (mig058.skipped || 0) + 1; }
      }
      for (const r of (LIB.ARTICLES || [])) {
        try {
          await sql`INSERT INTO library_articles (slug, content, format, cover_url, authors, source_url, sort_order)
            VALUES (${r.slug}, ${JSON.stringify(r.content)}::jsonb, ${r.format || 'rich'}, ${r.cover_url || null},
              ${r.authors || []}::text[], ${r.source_url || null}, ${r.sort_order || 100})
            ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, format = EXCLUDED.format,
              cover_url = EXCLUDED.cover_url, authors = EXCLUDED.authors, source_url = EXCLUDED.source_url,
              sort_order = EXCLUDED.sort_order, updated_at = now()`;
          mig058.articles++;
        } catch (e) { mig058.skipped = (mig058.skipped || 0) + 1; }
      }
      for (const r of (LIB.RESEARCH || [])) {
        try {
          await sql`INSERT INTO library_research (slug, content, topic, source_url, authors, format, sort_order)
            VALUES (${r.slug}, ${JSON.stringify(r.content)}::jsonb, ${r.topic || null}, ${r.source_url || null},
              ${r.authors || []}::text[], ${r.format || 'rich'}, ${r.sort_order || 100})
            ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, topic = EXCLUDED.topic,
              source_url = EXCLUDED.source_url, authors = EXCLUDED.authors, format = EXCLUDED.format,
              sort_order = EXCLUDED.sort_order, updated_at = now()`;
          mig058.research++;
        } catch (e) { mig058.skipped = (mig058.skipped || 0) + 1; }
      }
      for (const r of (LIB.FUNCTIONS || [])) {
        try {
          await sql`INSERT INTO library_functions (slug, content, body_regions, sort_order)
            VALUES (${r.slug}, ${JSON.stringify(r.content)}::jsonb, ${r.body_regions || []}::text[], ${r.sort_order || 100})
            ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, body_regions = EXCLUDED.body_regions,
              sort_order = EXCLUDED.sort_order, updated_at = now()`;
          mig058.functions++;
        } catch (e) { mig058.skipped = (mig058.skipped || 0) + 1; }
      }
      for (const r of (LIB.METHODS || [])) {
        try {
          await sql`INSERT INTO library_methods (slug, content, category, sort_order)
            VALUES (${r.slug}, ${JSON.stringify(r.content)}::jsonb, ${r.category || null}, ${r.sort_order || 100})
            ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, category = EXCLUDED.category,
              sort_order = EXCLUDED.sort_order, updated_at = now()`;
          mig058.methods++;
        } catch (e) { mig058.skipped = (mig058.skipped || 0) + 1; }
      }
      console.log('migration 058 (library):', JSON.stringify(mig058));
    } catch (e) { mig058.error = e.message; console.error('migration 058 (library):', e.message); }

    // ── migration 055 (PR EF-history): External Field historical day cache ────
    // Backs the past-date / date-range views in External Field. One row per
    // (source, date) holding that UTC day's normalized events as JSON. The
    // history endpoint reads this first and only fetches a public API when a
    // (source, date) is missing, then writes it back — so repeated browsing of
    // the same past day never re-hits the upstream API. Empty days are cached as
    // '[]' so a genuinely quiet day is not re-fetched forever. Idempotent.
    let mig055 = { ok: false };
    try {
      await sql`CREATE TABLE IF NOT EXISTS external_field_cache (
        source TEXT NOT NULL,
        day DATE NOT NULL,
        layer TEXT,
        events JSONB NOT NULL DEFAULT '[]'::jsonb,
        fetched_at TIMESTAMPTZ DEFAULT now(),
        PRIMARY KEY (source, day)
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_efc_day ON external_field_cache (day)`;
      mig055.ok = true;
    } catch (e) { mig055.error = e.message; console.error('migration 055 (external_field_cache):', e.message); }

    // ── migration 056 (Sports sub-section of Functions) ──────────────────────
    // FIRST-CLASS sports catalog. `sports` mirrors the medications pattern:
    // green target_tissues_positive / red target_tissues_negative use the SAME
    // BodyAtlas seed-id vocabulary (see SPORT_SEED / MED_SEED in account.html), so
    // the Functions→Sports detail view reuses BodyAtlas.tintRegions. Seeded from
    // api/sports-seed.js. `diagnosis_sports` is a TEXT-slug advisory join (no FK on
    // the diagnosis side, unknown slugs harmless). Idempotent (ON CONFLICT).
    let mig056 = { sports_seeded: 0, diagnosis_links: 0 };
    try {
      await sql`CREATE TABLE IF NOT EXISTS sports (
        id BIGSERIAL PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        category TEXT,
        name_ru TEXT, name_en TEXT, name_es TEXT,
        description_ru TEXT, description_en TEXT, description_es TEXT,
        target_tissues_positive TEXT[] DEFAULT '{}',
        target_tissues_negative TEXT[] DEFAULT '{}',
        warning_ru TEXT, warning_en TEXT, warning_es TEXT,
        sort_order INT DEFAULT 0,
        is_active BOOLEAN DEFAULT true
      )`;
      await sql`CREATE TABLE IF NOT EXISTS diagnosis_sports (
        diagnosis_slug TEXT NOT NULL,
        sport_id BIGINT NOT NULL REFERENCES sports(id) ON DELETE CASCADE,
        is_primary BOOLEAN DEFAULT false,
        PRIMARY KEY (diagnosis_slug, sport_id)
      )`;
      const { SPORTS, SPORT_DIAG_LINKS } = require('./sports-seed.js');
      for (const s of SPORTS) {
        try {
          await sql`INSERT INTO sports (slug, category, name_ru, name_en, name_es,
              description_ru, description_en, description_es,
              target_tissues_positive, target_tissues_negative,
              warning_ru, warning_en, warning_es, sort_order, is_active)
            VALUES (${s.slug}, ${s.category || null}, ${s.name_ru || null}, ${s.name_en || null}, ${s.name_es || null},
              ${s.description_ru || null}, ${s.description_en || null}, ${s.description_es || null},
              ${s.target_tissues_positive || []}::text[], ${s.target_tissues_negative || []}::text[],
              ${s.warning_ru || null}, ${s.warning_en || null}, ${s.warning_es || null}, ${s.sort_order || 0}, true)
            ON CONFLICT (slug) DO UPDATE SET
              category = EXCLUDED.category, name_ru = EXCLUDED.name_ru, name_en = EXCLUDED.name_en, name_es = EXCLUDED.name_es,
              description_ru = EXCLUDED.description_ru, description_en = EXCLUDED.description_en, description_es = EXCLUDED.description_es,
              target_tissues_positive = EXCLUDED.target_tissues_positive, target_tissues_negative = EXCLUDED.target_tissues_negative,
              warning_ru = EXCLUDED.warning_ru, warning_en = EXCLUDED.warning_en, warning_es = EXCLUDED.warning_es,
              sort_order = EXCLUDED.sort_order, is_active = true`;
          mig056.sports_seeded++;
        } catch (se) { mig056.skipped = (mig056.skipped || 0) + 1; }
      }
      for (const diagSlug of Object.keys(SPORT_DIAG_LINKS || {})) {
        for (const lk of SPORT_DIAG_LINKS[diagSlug]) {
          try {
            const srow = await sql`SELECT id FROM sports WHERE slug = ${lk.slug}`;
            if (!srow.length) continue;
            await sql`INSERT INTO diagnosis_sports (diagnosis_slug, sport_id, is_primary)
              VALUES (${diagSlug}, ${srow[0].id}, ${!!lk.is_primary})
              ON CONFLICT (diagnosis_slug, sport_id) DO UPDATE SET is_primary = EXCLUDED.is_primary`;
            mig056.diagnosis_links++;
          } catch (le) { mig056.skipped = (mig056.skipped || 0) + 1; }
        }
      }
      console.log('migration 056 (sports): seeded', mig056.sports_seeded, 'links', mig056.diagnosis_links);
    } catch (e) { mig056.error = e.message; console.error('migration 056 (sports):', e.message); }

    // ── migration 057 (Scheduling of functions / sports / medications) ───────
    // A user picks a function, sport or medication and schedules it (frequency +
    // times + dose + date window). Occurrences are expanded ON THE FLY by
    // GET /api/me/schedule/events and rendered as Path events client-side — they
    // are DELIBERATELY NOT written to journey_events (a plan is not a felt event;
    // it changes when the schedule changes). New table only, no backfill.
    let mig057 = { ok: false };
    try {
      await sql`CREATE TABLE IF NOT EXISTS user_schedules (
        id BIGSERIAL PRIMARY KEY,
        user_id UUID REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT CHECK (kind IN ('function','sport','medication')),
        ref_slug TEXT NOT NULL,
        title TEXT,
        frequency_type TEXT DEFAULT 'daily',
        frequency_value INT DEFAULT 1,
        weekdays INT[] DEFAULT '{}',
        times TIME[] DEFAULT '{}',
        dose TEXT,
        start_date DATE NOT NULL,
        end_date DATE,
        enabled BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT now()
      )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_user_schedules_user ON user_schedules (user_id)`;
      mig057.ok = true;
    } catch (e) { mig057.error = e.message; console.error('migration 057 (user_schedules):', e.message); }

    // ── migration 059 (Extension requests): user-submitted catalog additions ──
    // One table for "please add X" requests across every Human-Atlas catalog
    // (functions / medications / substances / diagnoses / diets / body regions /
    // cognitive functions / sports). Users submit + track their own; superadmin
    // works a queue. Number 059 (not the next-free 055): 055 is taken by an
    // in-flight branch and 056-058 are reserved for other parallel worktrees.
    let mig059 = { ok: false };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS extension_requests (
          id BIGSERIAL PRIMARY KEY,
          user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          kind TEXT NOT NULL,
          name TEXT NOT NULL,
          notes TEXT,
          status TEXT DEFAULT 'pending' CHECK (status IN ('pending','in_progress','added','declined')),
          admin_notes TEXT,
          created_at TIMESTAMPTZ DEFAULT now(),
          resolved_at TIMESTAMPTZ
        )`;
      await sql`CREATE INDEX IF NOT EXISTS extension_requests_status_kind_idx ON extension_requests(status, kind)`;
      await sql`CREATE INDEX IF NOT EXISTS extension_requests_user_idx ON extension_requests(user_id)`;
      mig059.ok = true;
      console.log('migration 059 (extension_requests): table ready');
    } catch (e) { mig059.error = e.message; console.error('migration 059 (extension_requests):', e.message); }

    // ── migration 060 (Sports tissue precision) ─────────────────────────────
    // Re-assert per-organ target tissues for the 16 sports. mig056 already re-seeds
    // from sports-seed.js on every run (ON CONFLICT DO UPDATE), but this explicit,
    // idempotent pass GUARANTEES the precise arrays land even on a rolling deploy
    // where an older container seeded coarse tissues first. Source of truth =
    // sports-seed.js SPORTS.
    let mig060 = { tissues_updated: 0 };
    try {
      const { SPORTS: SP060 } = require('./sports-seed.js');
      for (const s of SP060) {
        try {
          await sql`UPDATE sports SET
              target_tissues_positive = ${s.target_tissues_positive || []}::text[],
              target_tissues_negative = ${s.target_tissues_negative || []}::text[]
            WHERE slug = ${s.slug}`;
          mig060.tissues_updated++;
        } catch (se) { mig060.skipped = (mig060.skipped || 0) + 1; }
      }
      console.log('migration 060 (sport tissue precision): updated', mig060.tissues_updated);
    } catch (e) { mig060.error = e.message; console.error('migration 060 (sport tissues):', e.message); }

    // ── migration 061 (Sports common_injuries) ──────────────────────────────
    // Adds the common_injuries denorm column + sport_injuries link table, seeds
    // new sports-injury rows into human_conditions (concussion, ACL tear, …) and
    // wires each sport to its characteristic injuries. Injury conditions are real
    // human_conditions rows so they render in the Conditions list, are claimable,
    // and back-link from the diagnosis card. Idempotent (ON CONFLICT upserts).
    let mig061 = { injuries_seeded: 0, sport_injury_links: 0 };
    try {
      await sql`ALTER TABLE sports ADD COLUMN IF NOT EXISTS common_injuries TEXT[] DEFAULT '{}'`;
      await sql`CREATE TABLE IF NOT EXISTS sport_injuries (
        sport_slug TEXT NOT NULL,
        diagnosis_slug TEXT NOT NULL,
        PRIMARY KEY (sport_slug, diagnosis_slug)
      )`;
      const { INJURY_CONDITIONS, SPORT_INJURIES } = require('./sports-seed.js');
      for (const c of (INJURY_CONDITIONS || [])) {
        try {
          await sql`INSERT INTO human_conditions
              (slug, name_en, name_ru, name_es, category, description_en, description_ru, description_es,
               affected_region_ids, impact_summary_en, impact_summary_ru, impact_summary_es,
               recommendations_en, recommendations_ru, recommendations_es, is_neurodevelopmental, severity_default)
            VALUES (${c.slug}, ${c.name_en}, ${c.name_ru}, ${c.name_es}, ${c.category},
               ${c.desc_en}, ${c.desc_ru}, ${c.desc_es}, ${c.regions || []}::text[],
               ${c.imp_en}, ${c.imp_ru}, ${c.imp_es}, ${c.rec_en}, ${c.rec_ru}, ${c.rec_es}, FALSE, ${c.severity || 'moderate'})
            ON CONFLICT (slug) DO UPDATE SET
               name_en = EXCLUDED.name_en, name_ru = EXCLUDED.name_ru, name_es = EXCLUDED.name_es,
               category = EXCLUDED.category, description_en = EXCLUDED.description_en,
               description_ru = EXCLUDED.description_ru, description_es = EXCLUDED.description_es,
               affected_region_ids = EXCLUDED.affected_region_ids,
               impact_summary_en = EXCLUDED.impact_summary_en, impact_summary_ru = EXCLUDED.impact_summary_ru,
               impact_summary_es = EXCLUDED.impact_summary_es, recommendations_en = EXCLUDED.recommendations_en,
               recommendations_ru = EXCLUDED.recommendations_ru, recommendations_es = EXCLUDED.recommendations_es,
               severity_default = EXCLUDED.severity_default`;
          mig061.injuries_seeded++;
        } catch (ie) { mig061.skipped = (mig061.skipped || 0) + 1; }
      }
      for (const sportSlug of Object.keys(SPORT_INJURIES || {})) {
        const injuries = SPORT_INJURIES[sportSlug] || [];
        try {
          await sql`UPDATE sports SET common_injuries = ${injuries}::text[] WHERE slug = ${sportSlug}`;
        } catch (ue) { /* sport row may be missing pre-056 */ }
        for (const diagSlug of injuries) {
          try {
            await sql`INSERT INTO sport_injuries (sport_slug, diagnosis_slug)
              VALUES (${sportSlug}, ${diagSlug}) ON CONFLICT DO NOTHING`;
            mig061.sport_injury_links++;
          } catch (le) { mig061.skipped = (mig061.skipped || 0) + 1; }
        }
      }
      console.log('migration 061 (common_injuries): injuries', mig061.injuries_seeded, 'links', mig061.sport_injury_links);
    } catch (e) { mig061.error = e.message; console.error('migration 061 (common_injuries):', e.message); }

    // ── migration 062 (P8a Library — Personal Notes) ────────────────────────
    // Per-user notes attached to any Library item (term/theory/research/function/
    // method). One row per note; a note optionally records the selected passage it
    // was made against + the journey_events id it mirrored onto the Personal Path.
    // (kind, item_slug) together identify the target — slugs are unique only WITHIN
    // a kind, so both are needed. New feature: no backfill.
    let mig062 = { ok: false };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS library_user_notes (
          id BIGSERIAL PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          item_slug TEXT NOT NULL,
          item_title TEXT,
          selected_text TEXT,
          note TEXT NOT NULL,
          emotion TEXT,
          journey_event_id BIGINT,
          created_at TIMESTAMPTZ DEFAULT now()
        )`;
      await sql`CREATE INDEX IF NOT EXISTS library_user_notes_user_idx ON library_user_notes(user_id, created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS library_user_notes_item_idx ON library_user_notes(user_id, kind, item_slug)`;
      mig062.ok = true;
      console.log('migration 062 (library_user_notes): table ready');
    } catch (e) { mig062.error = e.message; console.error('migration 062 (library_user_notes):', e.message); }

    // ── migration 063 (P8b Atlas — Compare snapshots) ───────────────────────
    // Point-in-time snapshots of a user's Anatomical-Atlas state (the set of tinted
    // regions + their polarity), so Compare mode can render "Раньше vs Сейчас". One
    // row per snapshot; `state` is JSONB { positive:[seedIds], negative:[seedIds],
    // source } . A monthly auto-snapshot is taken client-side when the user has
    // claimed diagnoses. New feature: no backfill.
    let mig063 = { ok: false };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS atlas_snapshots (
          id BIGSERIAL PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          taken_at TIMESTAMPTZ DEFAULT now(),
          label TEXT,
          state JSONB NOT NULL DEFAULT '{}'::jsonb
        )`;
      await sql`CREATE INDEX IF NOT EXISTS atlas_snapshots_user_idx ON atlas_snapshots(user_id, taken_at DESC)`;
      mig063.ok = true;
      console.log('migration 063 (atlas_snapshots): table ready');
    } catch (e) { mig063.error = e.message; console.error('migration 063 (atlas_snapshots):', e.message); }

    // ── Migration 065 (Wearable OAuth: Oura + WHOOP) ───────────────────────────
    // 062-063 taken by P8 (library notes / atlas snapshots); 064 reserved for the
    // parallel unified-events (P6). This block is additive + idempotent: it CREATEs
    // the shared `oauth_tokens` table IF NOT EXISTS (identical schema to the parallel
    // external-calendar feature — whichever lands first wins, the other is a no-op)
    // plus its own `health_metrics` + `wearable_sync_log` tables. Gated feature is
    // inert until WEARABLES_ENABLED=true. See WEARABLES-OAUTH-REPORT.md.
    let mig065 = { tables: 0, indexes: 0 };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS oauth_tokens (
          id BIGSERIAL PRIMARY KEY,
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          provider TEXT NOT NULL,
          access_token TEXT,
          refresh_token TEXT,
          token_expires_at TIMESTAMPTZ,
          scope TEXT,
          account_email TEXT,
          extra JSONB,
          needs_reauth BOOLEAN DEFAULT false,
          created_at TIMESTAMPTZ DEFAULT now(),
          last_sync_at TIMESTAMPTZ,
          UNIQUE(user_id, provider, account_email)
        )`; mig065.tables++;
      await sql`
        CREATE TABLE IF NOT EXISTS health_metrics (
          id BIGSERIAL PRIMARY KEY,
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          provider TEXT NOT NULL,
          metric_kind TEXT NOT NULL,
          value DOUBLE PRECISION,
          measured_at TIMESTAMPTZ NOT NULL,
          synced_at TIMESTAMPTZ DEFAULT now(),
          external_id TEXT,
          raw_data JSONB,
          UNIQUE(user_id, provider, metric_kind, measured_at, external_id)
        )`; mig065.tables++;
      await sql`
        CREATE TABLE IF NOT EXISTS wearable_sync_log (
          id BIGSERIAL PRIMARY KEY,
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          provider TEXT,
          ran_at TIMESTAMPTZ DEFAULT now(),
          metrics_added INT,
          metrics_updated INT,
          duration_ms INT,
          error TEXT
        )`; mig065.tables++;
      const wIdx = [
        sql`CREATE INDEX IF NOT EXISTS oauth_tokens_user_idx ON oauth_tokens(user_id)`,
        sql`CREATE INDEX IF NOT EXISTS health_metrics_user_time_idx ON health_metrics(user_id, measured_at DESC)`,
        sql`CREATE INDEX IF NOT EXISTS health_metrics_user_kind_time_idx ON health_metrics(user_id, metric_kind, measured_at DESC)`,
        sql`CREATE INDEX IF NOT EXISTS wearable_sync_log_user_idx ON wearable_sync_log(user_id, ran_at DESC)`,
      ];
      for (const i of wIdx) { try { await i; mig065.indexes++; } catch (ie) { mig065.skipped = (mig065.skipped || 0) + 1; console.error('mig065 idx:', ie.message); } }
      console.log('migration 065 (wearables): tables', mig065.tables, 'idx', mig065.indexes);
    } catch (e) { mig065.error = e.message; console.error('migration 065 (wearables):', e.message); }

    // ── migration 066 (Exercises & Tests): 10 evidence-based cognitive tasks ──
    // exercise_definitions is the catalog (seeded from exercises-seed.js);
    // exercise_results stores per-attempt scores for the progress + personal-best.
    // (060 taken by sports tissues, 061 injuries, 062 library notes, 063 atlas
    // snapshots, 065 wearables — this feature renumbered to 066 on rebase.)
    let mig066 = { definitions: 0, skipped: 0 };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS exercise_definitions (
          id BIGSERIAL PRIMARY KEY,
          slug TEXT UNIQUE NOT NULL,
          name_en TEXT NOT NULL,
          name_ru TEXT,
          category TEXT,
          kind TEXT DEFAULT 'exercise',
          short_description_en TEXT,
          short_description_ru TEXT,
          measures TEXT[],
          clinical_evidence TEXT,
          min_level INT DEFAULT 1,
          max_level INT DEFAULT 10,
          target_regions TEXT[],
          sort_order INT DEFAULT 100
        )`;
      // kind (exercise | screening_test) — added after the table may already exist
      await sql`ALTER TABLE exercise_definitions ADD COLUMN IF NOT EXISTS kind TEXT DEFAULT 'exercise'`;
      await sql`
        CREATE TABLE IF NOT EXISTS exercise_results (
          id BIGSERIAL PRIMARY KEY,
          user_id UUID REFERENCES users(id) ON DELETE CASCADE,
          exercise_slug TEXT NOT NULL,
          level INT,
          score DOUBLE PRECISION,
          duration_ms INT,
          reaction_time_avg DOUBLE PRECISION,
          accuracy DOUBLE PRECISION,
          raw_data JSONB,
          completed_at TIMESTAMPTZ DEFAULT now()
        )`;
      await sql`CREATE INDEX IF NOT EXISTS exercise_results_user_time_idx ON exercise_results(user_id, completed_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS exercise_results_user_slug_idx ON exercise_results(user_id, exercise_slug)`;
      const { EXERCISES } = require('./exercises-seed.js');
      for (const e of (EXERCISES || [])) {
        try {
          await sql`
            INSERT INTO exercise_definitions
              (slug, name_en, name_ru, category, kind, short_description_en, short_description_ru,
               measures, clinical_evidence, min_level, max_level, target_regions, sort_order)
            VALUES
              (${e.slug}, ${e.name_en}, ${e.name_ru}, ${e.category}, ${e.kind || 'exercise'},
               ${e.short_description_en}, ${e.short_description_ru},
               ${e.measures}, ${e.clinical_evidence}, ${e.min_level}, ${e.max_level},
               ${e.target_regions}, ${e.sort_order})
            ON CONFLICT (slug) DO UPDATE SET
              name_en = EXCLUDED.name_en, name_ru = EXCLUDED.name_ru,
              category = EXCLUDED.category, kind = EXCLUDED.kind,
              short_description_en = EXCLUDED.short_description_en,
              short_description_ru = EXCLUDED.short_description_ru,
              measures = EXCLUDED.measures, clinical_evidence = EXCLUDED.clinical_evidence,
              min_level = EXCLUDED.min_level, max_level = EXCLUDED.max_level,
              target_regions = EXCLUDED.target_regions, sort_order = EXCLUDED.sort_order`;
          mig066.definitions++;
        } catch (e2) { mig066.skipped++; }
      }
      console.log('migration 066 (exercises): definitions ready');
    } catch (e) { mig066.error = e.message; console.error('migration 066 (exercises):', e.message); }

    // ── migration 067 (Unified events model — Phase 1 FOUNDATION) ─────────────
    // PURELY ADDITIVE. Extends journey_events into the single source-of-truth for
    // Calendar / Path / NeuroMap events. Idempotent (ADD COLUMN IF NOT EXISTS).
    // Deliberate deviations from the original spec (see PR notes / morning report):
    //   • occurred_at already exists (TIMESTAMP) → NOT re-added, NOT retyped to
    //     TIMESTAMPTZ (retyping a populated column locks + risks tz drift).
    //   • NO CHECK constraint on `kind`. kind is free-form TEXT today (diet,
    //     sensation, emotion, block_done, …). A restrictive CHECK would REJECT
    //     existing kinds → regression with no Phase-1 upside.
    //   • chain_id is a BARE BIGINT, NOT a FK to nm_chains(id). This codebase
    //     manages node/chain/event lifecycle via CODE-LEVEL propagation (the
    //     PR#118 delete contract), not DB cascades; a bare column is idempotent
    //     and cannot fail on constraint-add against historical rows.
    //   • idx_journey_events_user_time (user_id, occurred_at DESC) already exists
    //     → the spec's je_occurred_at would be a duplicate, skipped.
    // NOTHING here changes runtime behaviour on its own — the new columns are
    // written only by createEvent()/the unified path, which is gated behind the
    // EVENTS_UNIFIED flag (default OFF).
    let mig067 = { columns_ensured: 0, indexes_ensured: 0 };
    try {
      const cols = [
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS title TEXT`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS notes TEXT`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS valence_plus INT DEFAULT 0`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS valence_minus INT DEFAULT 0`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS chain_id BIGINT`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS practice_id BIGINT`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS source TEXT`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS recurrence_rule TEXT`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS related_user_id UUID`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS related_dependent_id BIGINT`,
        // P6 (External Field auto-import) dedup key: stable id of the upstream
        // event (flare id, USGS event id, moon-phase key, GW event id).
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS external_event_id TEXT`,
        // P7 (external calendars OAuth, SEPARATE session) — writers there set these
        // so imported calendar events dedup + carry provenance. We only lay the
        // schema; P7 owns oauth_tokens + the Google/Apple/Outlook integrations.
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS imported_event_id TEXT`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS oauth_provider TEXT`,
        // Post-event nudge bookkeeping: set true when a nudge has been raised for
        // this event, so the nightly sweep never double-nudges (see nudge endpoint).
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS nudged_at TIMESTAMPTZ`,
        // Materialized External-Field events (Nick P6-final): intensity is the
        // numeric strength (earthquake MMI / flare M-equivalent / eclipse magnitude /
        // moon illumination %); metadata carries the CME cone geometry / MMI method /
        // phase / eclipse type. Both nullable → no-op for every organic event.
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS intensity NUMERIC`,
        sql`ALTER TABLE journey_events ADD COLUMN IF NOT EXISTS metadata JSONB`,
      ];
      for (const c of cols) { try { await c; mig067.columns_ensured++; } catch (ce) { mig067.skipped = (mig067.skipped || 0) + 1; console.error('mig067 col:', ce.message); } }
      const idx = [
        sql`CREATE INDEX IF NOT EXISTS je_source ON journey_events(user_id, source)`,
        sql`CREATE INDEX IF NOT EXISTS je_user_kind ON journey_events(user_id, kind)`,
        sql`CREATE INDEX IF NOT EXISTS je_chain ON journey_events(chain_id)`,
        // Dedup guard for auto-import (P6) + calendar import (P7): one row per
        // (user, source, upstream id). Partial → only constrains imported rows,
        // never the millions of NULL organic events. Safe to create (all NULL today).
        sql`CREATE UNIQUE INDEX IF NOT EXISTS je_external_dedup ON journey_events(user_id, source, external_event_id) WHERE external_event_id IS NOT NULL`,
        sql`CREATE UNIQUE INDEX IF NOT EXISTS je_imported_dedup ON journey_events(user_id, oauth_provider, imported_event_id) WHERE imported_event_id IS NOT NULL`,
      ];
      for (const i of idx) { try { await i; mig067.indexes_ensured++; } catch (ie) { mig067.skipped = (mig067.skipped || 0) + 1; console.error('mig067 idx:', ie.message); } }
      // 7-day cache of parsed USGS ShakeMap MMI grids, keyed by USGS event id, so
      // the per-user earthquake-intensity filter never hammers USGS on re-runs.
      try {
        await sql`CREATE TABLE IF NOT EXISTS shakemap_cache (
          eventid TEXT PRIMARY KEY,
          grid JSONB NOT NULL,
          fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
        mig067.shakemap_cache = true;
      } catch (se) { mig067.skipped = (mig067.skipped || 0) + 1; console.error('mig067 shakemap_cache:', se.message); }
      console.log('migration 067 (unified events schema): cols', mig067.columns_ensured, 'idx', mig067.indexes_ensured);
    } catch (e) { mig067.error = e.message; console.error('migration 067 (unified events):', e.message); }

    // ── migration 068 (Event templates — quick calendar-event presets) ────────
    // Additive. Two new tables + a 12-row global catalog seed. Titles are
    // tri-lingual (title_ru/en/es) per the i18n footgun rule — a monolingual
    // default would show Russian inside the EN/ES UI. Idempotent: ON CONFLICT
    // (slug) DO UPDATE refreshes copy/icon/duration on re-run.
    let mig068 = { tables: 0, templates_seeded: 0 };
    try {
      await sql`CREATE TABLE IF NOT EXISTS event_templates (
        id BIGSERIAL PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        title_ru TEXT NOT NULL, title_en TEXT NOT NULL, title_es TEXT NOT NULL,
        default_kind TEXT NOT NULL DEFAULT 'manual_event',
        default_duration INT,                       -- minutes, NULL = unset
        default_valence_plus INT DEFAULT 0,
        default_valence_minus INT DEFAULT 0,
        icon TEXT,
        sort_order INT DEFAULT 100,
        is_active BOOLEAN DEFAULT true,
        created_by UUID,                            -- NULL = system seed
        created_at TIMESTAMPTZ DEFAULT now()
      )`; mig068.tables++;
      await sql`CREATE TABLE IF NOT EXISTS user_template_usage (
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        template_slug TEXT NOT NULL,
        used_count INT DEFAULT 0,
        last_used_at TIMESTAMPTZ DEFAULT now(),
        PRIMARY KEY (user_id, template_slug)
      )`; mig068.tables++;
      await sql`CREATE INDEX IF NOT EXISTS utu_recent ON user_template_usage(user_id, last_used_at DESC)`;
      // [slug, ru, en, es, kind, durationMin, v+, v-, icon, sort]
      const TEMPLATES = [
        ['birthday','День рождения','Birthday','Cumpleaños','birthday',null,1,0,'🎂',10],
        ['breakfast','Завтрак','Breakfast','Desayuno','manual_event',30,0,0,'🍳',20],
        ['lunch','Обед','Lunch','Almuerzo','manual_event',30,0,0,'🍽️',30],
        ['dinner','Ужин','Dinner','Cena','manual_event',30,0,0,'🍲',40],
        ['walk','Прогулка','Walk','Paseo','manual_event',45,1,0,'🚶',50],
        ['work','Работа','Work','Trabajo','manual_event',480,0,0,'💼',60],
        ['date','Свидание','Date','Cita','manual_event',120,1,0,'❤️',70],
        ['workout','Тренировка','Workout','Entrenamiento','manual_event',60,1,0,'🏋️',80],
        ['sleep','Сон','Sleep','Sueño','manual_event',480,0,0,'😴',90],
        ['meeting','Встреча','Meeting','Reunión','manual_event',60,0,0,'🤝',100],
        ['commute','Дорога','Commute','Viaje','manual_event',60,0,0,'🚗',110],
        ['practice','Практика','Practice','Práctica','manual_event',null,0,0,'📿',130],
      ];
      // Nick P6-final: retire 'meditation' + 'personal' (12 templates kept). DELETE
      // so a re-run prunes rows seeded by the earlier 14-template version.
      try { await sql`DELETE FROM event_templates WHERE slug IN ('meditation','personal')`; } catch (de) { console.error('mig template prune:', de.message); }
      for (const t of TEMPLATES) {
        try {
          await sql`INSERT INTO event_templates
              (slug, title_ru, title_en, title_es, default_kind, default_duration, default_valence_plus, default_valence_minus, icon, sort_order)
            VALUES (${t[0]}, ${t[1]}, ${t[2]}, ${t[3]}, ${t[4]}, ${t[5]}, ${t[6]}, ${t[7]}, ${t[8]}, ${t[9]})
            ON CONFLICT (slug) DO UPDATE SET
              title_ru=EXCLUDED.title_ru, title_en=EXCLUDED.title_en, title_es=EXCLUDED.title_es,
              default_kind=EXCLUDED.default_kind, default_duration=EXCLUDED.default_duration,
              default_valence_plus=EXCLUDED.default_valence_plus, default_valence_minus=EXCLUDED.default_valence_minus,
              icon=EXCLUDED.icon, sort_order=EXCLUDED.sort_order`;
          mig068.templates_seeded++;
        } catch (te) { mig068.skipped = (mig068.skipped || 0) + 1; console.error('mig068 template:', te.message); }
      }
      console.log('migration 068 (event templates): tables', mig068.tables, 'seeded', mig068.templates_seeded);
    } catch (e) { mig068.error = e.message; console.error('migration 068 (event templates):', e.message); }

    // ── migration 069 (own-birthday support: users.birth_date) ────────────────
    // Additive nullable column so a user can record their own DOB (Profile UI is
    // Phase-2 frontend, designed not built). NULL = unset → birthday seed is a
    // no-op for that user. Family/child birthdays come from dependent_profiles.
    let mig069 = { ok: false };
    try {
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date DATE`;
      mig069.ok = true;
      console.log('migration 069 (users.birth_date): ok');
    } catch (e) { mig069.error = e.message; console.error('migration 069 (users.birth_date):', e.message); }

    // ── migration 070 (Monad LK: link site profile → Monad human_id) ─────────
    // Optional override of EMAIL_HUMAN_MAP in api/services/monad.js. Used by the
    // superadmin-only «Монада» tab so Nastya's cabinet talks as nastya, Nick as nikita.
    let mig070 = { ok: false };
    try {
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_human_id TEXT`;
      await sql`CREATE INDEX IF NOT EXISTS idx_users_monad_human ON users(monad_human_id) WHERE monad_human_id IS NOT NULL`;
      mig070.ok = true;
      console.log('migration 070 (users.monad_human_id): ok');
    } catch (e) { mig070.error = e.message; console.error('migration 070 (users.monad_human_id):', e.message); }

    // ── migration 071 (Monad LK: per-user access flag for non-superadmins) ───
    // Superadmin/founder always have access. Others need monad_access=true
    // (toggled in Администрирование → Пользователи).
    let mig071 = { ok: false };
    try {
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_access BOOLEAN NOT NULL DEFAULT false`;
      await sql`CREATE INDEX IF NOT EXISTS idx_users_monad_access ON users(monad_access) WHERE monad_access = true`;
      mig071.ok = true;
      console.log('migration 071 (users.monad_access): ok');
    } catch (e) { mig071.error = e.message; console.error('migration 071 (users.monad_access):', e.message); }

    // ── migration 072 (Sketch tool: per-user saved sketches) ──────────────────
    let mig072 = { ok: false };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS user_sketches (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL DEFAULT '',
          strokes JSONB NOT NULL DEFAULT '[]'::jsonb,
          png_data_url TEXT,
          created_at TIMESTAMPTZ DEFAULT now(),
          updated_at TIMESTAMPTZ DEFAULT now()
        )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_user_sketches_user ON user_sketches(user_id, updated_at DESC)`;
      mig072.ok = true;
      console.log('migration 072 (user_sketches): ok');
    } catch (e) { mig072.error = e.message; console.error('migration 072 (user_sketches):', e.message); }

    // ── migration 073: Nastya email → monad human + access ──────────────────
    const mig073 = { id: '073_nastya_monad_link', ok: false };
    try {
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_human_id TEXT`;
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_access BOOLEAN NOT NULL DEFAULT false`;
      await sql`
        UPDATE users
        SET monad_human_id = 'nastya', monad_access = TRUE
        WHERE lower(email) = 'nilta95@mail.ru'`;
      mig073.ok = true;
      console.log('migration 073 (nastya monad link): ok');
    } catch (e) { mig073.error = e.message; console.error('migration 073 (nastya monad link):', e.message); }

    // ── migration 074: Monad LK multi-chat threads ───────────────────────────
    const mig074 = { id: '074_monad_chats', ok: false };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS monad_chats (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL DEFAULT '',
          project_slug TEXT,
          pinned_context JSONB NOT NULL DEFAULT '[]'::jsonb,
          archived BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMPTZ DEFAULT now(),
          updated_at TIMESTAMPTZ DEFAULT now()
        )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_monad_chats_user ON monad_chats(user_id, updated_at DESC)`;
      await sql`
        CREATE TABLE IF NOT EXISTS monad_chat_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          chat_id UUID NOT NULL REFERENCES monad_chats(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK (role IN ('you','monad','system','err')),
          text TEXT NOT NULL DEFAULT '',
          attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
          seed_id TEXT,
          meta JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ DEFAULT now()
        )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_monad_chat_messages_chat ON monad_chat_messages(chat_id, created_at ASC)`;
      mig074.ok = true;
      console.log('migration 074 (monad_chats): ok');
    } catch (e) { mig074.error = e.message; console.error('migration 074 (monad_chats):', e.message); }

    // ── migration 075: Sketch scene + templates + public publish ─────────────
    const mig075 = { id: '075_sketch_scene_templates', ok: false };
    try {
      await sql`ALTER TABLE user_sketches ADD COLUMN IF NOT EXISTS scene JSONB NOT NULL DEFAULT '{}'::jsonb`;
      await sql`ALTER TABLE user_sketches ADD COLUMN IF NOT EXISTS is_template BOOLEAN NOT NULL DEFAULT false`;
      await sql`ALTER TABLE user_sketches ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false`;
      await sql`CREATE INDEX IF NOT EXISTS idx_user_sketches_public ON user_sketches(is_public, updated_at DESC) WHERE is_public = true`;
      await sql`
        CREATE TABLE IF NOT EXISTS site_one_shots (
          id TEXT PRIMARY KEY,
          meta JSONB NOT NULL DEFAULT '{}'::jsonb,
          delivered_at TIMESTAMPTZ DEFAULT now()
        )`;
      mig075.ok = true;
      console.log('migration 075 (sketch scene/templates): ok');
    } catch (e) { mig075.error = e.message; console.error('migration 075 (sketch scene/templates):', e.message); }

    // ── migration 076: Egor email → monad human + access ─────────────────────
    const mig076 = { id: '076_egor_monad_link', ok: false };
    try {
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_human_id TEXT`;
      await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_access BOOLEAN NOT NULL DEFAULT false`;
      await sql`
        UPDATE users
        SET monad_human_id = 'egor', monad_access = TRUE
        WHERE lower(email) = 'mysolopoetry@proton.me'`;
      mig076.ok = true;
      console.log('migration 076 (egor monad link): ok');
    } catch (e) { mig076.error = e.message; console.error('migration 076 (egor monad link):', e.message); }

    // ── migration 077: Monad LK inbox threads (Persona get_inbox cache) ─────
    const mig077 = { id: '077_monad_inbox_threads', ok: false };
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS monad_inbox_threads (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          item_id TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'message',
          agent_id TEXT,
          from_agent TEXT,
          title TEXT NOT NULL DEFAULT '',
          body TEXT NOT NULL DEFAULT '',
          message_type TEXT,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          monad_created_at TIMESTAMPTZ,
          read_at TIMESTAMPTZ,
          synced_at TIMESTAMPTZ DEFAULT now(),
          UNIQUE (user_id, item_id)
        )`;
      await sql`CREATE INDEX IF NOT EXISTS idx_monad_inbox_user ON monad_inbox_threads(user_id, monad_created_at DESC NULLS LAST, synced_at DESC)`;
      mig077.ok = true;
      console.log('migration 077 (monad_inbox_threads): ok');
    } catch (e) { mig077.error = e.message; console.error('migration 077 (monad_inbox_threads):', e.message); }

    res.json({ ok: true, message: 'Migrations 003-077 applied successfully', mig039, mig040, mig041, mig042, mig043, mig044, mig045, mig046, mig047, mig048, mig049, mig051, mig052, mig053, mig054, mig055, mig056, mig057, mig058, mig059, mig060, mig061, mig062, mig063, mig065, mig066, mig067, mig068, mig069, mig070, mig071, mig072, mig073, mig074, mig075, mig076, mig077 });
  } catch (err) {
    console.error('Migration error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── AUTH MIDDLEWARE ──

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization required' });
  }
  const token = authHeader.slice(7);

  // Service credentials must never impersonate a founder or a user session.
  if (MONAD_READONLY_TOKEN && token === MONAD_READONLY_TOKEN) {
    return res.status(403).json({ error: 'User session required' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'], issuer: 'dom-api', audience: 'dom-account' });
    if (payload.purpose !== 'access' || !payload.sub || !payload.jti) throw new Error('Wrong token purpose');
    const rows = await sql`SELECT u.id, u.email, u.role FROM users u
      JOIN dom_auth_sessions s ON s.user_id=u.id
      WHERE u.id=${payload.sub} AND u.deleted_at IS NULL AND s.id=${payload.jti}
        AND s.revoked_at IS NULL AND s.expires_at>now() AND s.purpose='access'`;
    if (!rows.length) return res.status(401).json({ error: 'Session expired; sign in again' });
    req.user = rows[0]; req.sessionId = payload.jti;
    res.set('Cache-Control', 'private, no-store');
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }
}

async function signToken(user) {
  const id=crypto.randomUUID();
  await sql`INSERT INTO dom_auth_sessions (id,user_id,expires_at)
    VALUES (${id},${user.id},now()+interval '12 hours')`;
  return jwt.sign({sub:user.id,email:user.email,purpose:'access'},JWT_SECRET,
    {algorithm:'HS256',issuer:'dom-api',audience:'dom-account',jwtid:id,expiresIn:TOKEN_EXPIRY});
}

const personalAccess=require('./services/personal-access').install(app,{sql,requireAuth});

// Isolated partner intake; shares JWT signing and SMTP but verifies email before account creation.
require('./partner').install(app,{
 sql,requireAuth,signToken,secret:JWT_SECRET,
 hashPassword:password=>bcrypt.hash(password,BCRYPT_ROUNDS),
 mailReady:()=>!!mailTransport,
 deliver:message=>mailTransport.sendMail({from:EMAIL_FROM,...message})
});

// ── AUTH ENDPOINTS ──

// Registration and profile edits share a case-insensitive handle namespace.
app.get('/api/auth/handle-availability', async (req,res)=>{
  const handle=String(req.query.handle||'').trim().toLowerCase();
  res.set('Cache-Control','no-store');
  if(!domSocial.validHandle(handle))return res.status(400).json({code:'handle_invalid'});
  try{
    const rows=await sql`SELECT 1 FROM dom_profile_settings WHERE handle=${handle} LIMIT 1`;
    res.json({available:rows.length===0});
  }catch{res.sendStatus(503);}
});

// Shared database counters work across replicas; never trust client-forwarded IP headers.
app.use(['/api/auth/login','/api/auth/register','/api/auth/forgot','/api/auth/reset','/api/auth/magic'],async(req,res,next)=>{
 if(req.method!=='POST')return next();
 try {
  const identity=String(req.body?.email||req.body?.token||req.socket.remoteAddress||'unknown').trim().toLowerCase();
  const route=String(req.baseUrl||req.path).toLowerCase();
  const key=crypto.createHmac('sha256',JWT_SECRET).update(route+'|'+identity).digest('hex');
  const [counter]=await sql`INSERT INTO dom_auth_limits(key,attempts,expires_at) VALUES(${key},1,now()+interval '15 minutes')
   ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN dom_auth_limits.expires_at<now() THEN 1 ELSE dom_auth_limits.attempts+1 END,
   expires_at=CASE WHEN dom_auth_limits.expires_at<now() THEN now()+interval '15 minutes' ELSE dom_auth_limits.expires_at END RETURNING attempts`;
  if(counter.attempts>(route.includes('register')?100:20))return res.status(429).set('Retry-After','900').json({error:'Try again later'});
  next();
 }catch{res.status(503).json({error:'Sign-in protection unavailable'});}
});

// One-time magic credential exchange; magic credentials are never access tokens.
app.post('/api/auth/magic', async(req,res)=>{
  try {
    const hash=crypto.createHash('sha256').update(String(req.body.token||'')).digest('hex');
    const rows=await sql`WITH consumed AS (
      UPDATE dom_auth_sessions SET revoked_at=now() WHERE credential_hash=${hash}
        AND purpose='magic' AND revoked_at IS NULL AND expires_at>now() RETURNING user_id
    ) SELECT u.id,u.email FROM users u JOIN consumed c ON c.user_id=u.id WHERE u.deleted_at IS NULL`;
    if(!rows.length)return res.status(401).json({error:'Invalid or expired link'});
    const token=await signToken(rows[0]);
    res.set('Cache-Control','no-store').json({token,user:rows[0]});
  } catch {res.status(503).json({error:'Sign-in unavailable'});}
});

// Register
app.post('/api/auth/register', async (req, res) => {
  try {
    let { email, password, display_name, phone, country, city, location_lat, location_lon } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const handle = typeof req.body.handle === 'string' ? req.body.handle.trim().toLowerCase() : '';
    if (!domSocial.validHandle(handle)) return res.status(400).json({code:'handle_invalid', error:'Choose a valid handle.'});
    // PR4 (4.4): residence is required at registration so External Field has a
    // location immediately. Coordinates come from the city autocomplete (Open-Meteo).
    const lat = (location_lat != null && !isNaN(parseFloat(location_lat))) ? parseFloat(location_lat) : null;
    const lon = (location_lon != null && !isNaN(parseFloat(location_lon))) ? parseFloat(location_lon) : null;
    country = country ? String(country).trim().slice(0, 80) : null;
    city = city ? String(city).trim().slice(0, 120) : null;
    if (!country || !city || lat == null || lon == null) {
      return res.status(400).json({ error: 'Country, city and coordinates are required' });
    }

    email = email.toLowerCase().trim();
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const existing = await sql`SELECT id FROM users WHERE LOWER(email) = ${email} AND deleted_at IS NULL`;
    if (existing.length) return res.status(409).json({ error: 'Email already registered' });

    // An unverified email must never grant a privileged role.
    const role = 'user';

    const inserted = await sql`WITH new_user AS (
      INSERT INTO users (email, password_hash, display_name, phone, role, location_country, location_city, location_lat, location_lon)
      VALUES (${email}, ${passwordHash}, ${display_name || null}, ${phone || null}, ${role}, ${country}, ${city}, ${lat}, ${lon})
      RETURNING id, email, display_name, phone, role, created_at, location_country, location_city, location_lat, location_lon
    ), claimed AS (
      INSERT INTO dom_profile_settings(user_id,handle) SELECT id,${handle} FROM new_user RETURNING user_id
    ) SELECT new_user.* FROM new_user JOIN claimed ON claimed.user_id=new_user.id`;
    const user = inserted[0];
    // Privileged identity links require explicit administrative verification.
    const token = await signToken(user);

    res.status(201).json({
      token,
      user: { id: user.id, email: user.email, display_name: user.display_name, phone: user.phone, role: user.role, avatar_url: null,
              location_country: user.location_country, location_city: user.location_city, location_lat: user.location_lat, location_lon: user.location_lon,
              monad_human_id: user.monad_human_id || null, monad_access: !!user.monad_access,
              monad_tab: ['superadmin', 'founder', 'admin'].includes(user.role) || !!user.monad_access }
    });
  } catch (err) {
    if (err.code==='23505' && (err.constraint==='dom_profile_handle' || err.message?.includes('dom_profile_handle')))
      return res.status(409).json({code:'handle_taken', error:'This handle is taken. Choose another.'});
    console.error('POST /api/auth/register:', err.code || err.name);
    if (err.message?.includes('unique') || err.message?.includes('duplicate')) {
      return res.status(409).json({ error: 'Email already registered' });
    }
    res.status(500).json({ error: 'Internal error' });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  try {
    let { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    email = email.toLowerCase().trim();
    const rows = await sql`
      SELECT id, email, password_hash, display_name, phone, role, avatar_url,
             monad_human_id, monad_access
      FROM users WHERE LOWER(email) = ${email} AND deleted_at IS NULL
    `;
    if (!rows.length) return res.status(401).json({ error: 'Invalid email or password' });

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid email or password' });

    // Update last_login_at
    await sql`UPDATE users SET last_login_at = now() WHERE id = ${user.id}`;

    const token = await signToken(user);
    const monadTab = ['superadmin', 'founder', 'admin'].includes(user.role) || !!user.monad_access;
    res.json({
      token,
      user: {
        id: user.id, email: user.email, display_name: user.display_name, phone: user.phone,
        role: user.role, avatar_url: user.avatar_url || null,
        monad_human_id: user.monad_human_id || null,
        monad_access: !!user.monad_access,
        monad_tab: monadTab,
      }
    });
  } catch (err) {
    console.error('POST /api/auth/login:', err);
    const msg = String(err && (err.message || err.toString()) || '');
    // Railway/Neon can hard-fail with compute time quota exhausted.
    // In that case the UI shouldn't show a random "Internal error".
    if (msg.toLowerCase().includes('compute time quota') || msg.toLowerCase().includes('quota exceeded') || msg.includes('upgrade your plan')) {
      return res.status(503).json({
        error: 'Service is overloaded (DB compute quota exceeded). Please try again in a few minutes.'
      });
    }
    res.status(500).json({ error: 'Internal error' });
  }
});

// Get current user
app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, email, display_name, phone, role, created_at, last_login_at, avatar_url, bio, profile_public, notifications_enabled,
             location_lat, location_lon, location_city, location_country,
             monad_human_id, monad_access
      FROM users WHERE id = ${req.user.id}
    `;
    if (!rows.length) return res.status(404).json({ error: 'User not found' });
    const user = rows[0];
    user.monad_human_resolved = monadSvc.resolveHumanId(user);
    user.monad_tab = ['superadmin', 'founder', 'admin'].includes(user.role) || !!user.monad_access;
    res.json({ user });
  } catch (err) {
    console.error('GET /api/auth/me:', err);
    // Fallback if mig070/071 not applied yet (column missing)
    try {
      const rows = await sql`
        SELECT id, email, display_name, phone, role, created_at, last_login_at, avatar_url, bio, profile_public, notifications_enabled,
               location_lat, location_lon, location_city, location_country
        FROM users WHERE id = ${req.user.id}
      `;
      if (!rows.length) return res.status(404).json({ error: 'User not found' });
      const user = rows[0];
      user.monad_human_id = null;
      user.monad_access = false;
      user.monad_human_resolved = monadSvc.resolveHumanId(user);
      user.monad_tab = ['superadmin', 'founder', 'admin'].includes(user.role);
      return res.json({ user });
    } catch (e2) {
      res.status(500).json({ error: 'Internal error' });
    }
  }
});

// Upload avatar (base64 stored in DB, auto-compressed via sharp)
app.post('/api/users/me/avatar', requireAuth, async (req, res) => {
  try {
    const { avatar } = req.body;
    if (!avatar || typeof avatar !== 'string') {
      return res.status(400).json({ error: 'avatar (base64 data-URI) required' });
    }
    // Limit: ~20MB base64 (base64 is ~33% larger than raw)
    if (avatar.length > 28 * 1024 * 1024) {
      return res.status(413).json({ error: 'Avatar too large (max 20MB)' });
    }

    // Parse data-URI: data:image/png;base64,AAAA...
    const match = avatar.match(/^data:(image\/\w+);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ error: 'Invalid data-URI format' });
    }
    const mimeType = match[1];
    const rawBuf = Buffer.from(match[2], 'base64');

    // GIF: pass through up to 10MB uncompressed (sharp can't handle animated GIF well)
    if (mimeType === 'image/gif') {
      if (rawBuf.length > 10 * 1024 * 1024) {
        return res.status(413).json({ error: 'GIF too large (max 10MB)' });
      }
      // Store as-is
      await sql`UPDATE users SET avatar_url = ${avatar} WHERE id = ${req.user.id}`;
      return res.json({ ok: true, avatar_url: avatar, compressed: false, size: rawBuf.length });
    }

    // PNG/JPG/WebP: compress via sharp → max 1024x1024, JPEG q85
    let sharp;
    try {
      sharp = require('sharp');
    } catch (e) {
      // sharp not available — fall back to storing as-is with size check
      console.warn('sharp not available, storing avatar as-is');
      if (rawBuf.length > 5 * 1024 * 1024) {
        return res.status(413).json({ error: 'Avatar too large (max 5MB without compression)' });
      }
      await sql`UPDATE users SET avatar_url = ${avatar} WHERE id = ${req.user.id}`;
      return res.json({ ok: true, avatar_url: avatar, compressed: false, size: rawBuf.length });
    }

    const compressed = await sharp(rawBuf)
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();

    const compressedDataUri = 'data:image/jpeg;base64,' + compressed.toString('base64');

    await sql`UPDATE users SET avatar_url = ${compressedDataUri} WHERE id = ${req.user.id}`;
    res.json({
      ok: true,
      avatar_url: compressedDataUri,
      compressed: true,
      original_size: rawBuf.length,
      compressed_size: compressed.length
    });
  } catch (err) {
    console.error('POST /api/users/me/avatar:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Select preset avatar (stores relative URL path in DB)
const VALID_PRESETS = [
  'preset-01.png','preset-02.png','preset-03.jpg','preset-04.jpg',
  'preset-05.jpg','preset-06.jpg','preset-07.jpg','preset-08.gif',
  'preset-09.jpg','preset-10.jpg','preset-11.gif','preset-12.jpg',
  'preset-13.gif'
];
app.post('/api/users/me/avatar/preset', requireAuth, async (req, res) => {
  try {
    const { preset } = req.body;
    if (!preset || !VALID_PRESETS.includes(preset)) {
      return res.status(400).json({ error: 'Invalid preset. Valid: ' + VALID_PRESETS.join(', ') });
    }
    const avatarUrl = 'assets/avatars/preset/' + preset;
    await sql`UPDATE users SET avatar_url = ${avatarUrl} WHERE id = ${req.user.id}`;
    res.json({ ok: true, avatar_url: avatarUrl });
  } catch (err) {
    console.error('POST /api/users/me/avatar/preset:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// A logout invalidates the server session immediately, including other tabs.
app.post('/api/auth/logout', requireAuth, async (req, res) => {
  try {
    await sql`UPDATE dom_auth_sessions SET revoked_at=now() WHERE id=${req.sessionId} AND user_id=${req.user.id}`;
    res.json({ok:true});
  } catch { res.status(503).json({error:'Logout could not be confirmed'}); }
});
app.post('/api/auth/logout-all', requireAuth, async (req,res)=>{
  try { await sql`UPDATE dom_auth_sessions SET revoked_at=now() WHERE user_id=${req.user.id}`; res.json({ok:true}); }
  catch { res.status(503).json({error:'Logout could not be confirmed'}); }
});

// ══════════════════════════════════════════════════════════════════
// PR#115 — Diagnoses: "My diagnoses" + medical files
// All endpoints are user-scoped (own data only). Superadmin can read
// any user's rows via the /api/admin/users/:id/* endpoints below.
// Clinical catalog itself is static (data/diagnoses.json on the front-end);
// the server only stores which slugs a user has claimed + their files.
// ══════════════════════════════════════════════════════════════════

// The 12 catalog slugs (must match data/diagnoses.json). Used to reject junk.
const KNOWN_DIAGNOSIS_SLUGS = [
  'gpa', 'thymoma', 'breast_cancer', 'lung_cancer', 'gastric_cancer',
  'colorectal_cancer', 'prostate_cancer', 'thyroid_cancer', 'melanoma',
  'hodgkin_lymphoma', 'cml', 'glioblastoma'
];
const MEDICAL_DOC_TYPES = ['lab', 'report', 'discharge', 'other'];
const MEDICAL_MIME_OK = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png'];

// POST /api/diagnoses/:slug/claim — add a catalog diagnosis to "my diagnoses"
app.post('/api/diagnoses/:slug/claim', requireAuth, async (req, res) => {
  try {
    const slug = String(req.params.slug || '').trim();
    // PR#119: claims are now allowed on the 12 catalog diagnoses (KNOWN list) AND on
    // any existing human_conditions slug — the Internal Field → Diagnoses sub-tab puts
    // a "Это мой диагноз" button on every card, catalog + condition.
    if (!slug || !/^[a-z0-9_-]+$/i.test(slug)) return res.status(400).json({ error: 'Invalid diagnosis slug' });
    let known = KNOWN_DIAGNOSIS_SLUGS.includes(slug);
    if (!known) {
      try { const [hit] = await sql`SELECT 1 FROM human_conditions WHERE slug = ${slug} LIMIT 1`; known = !!hit; }
      catch (e) { /* human_conditions may be absent on a fresh DB — fall through */ }
    }
    if (!known) return res.status(400).json({ error: 'Unknown diagnosis' });
    let { diagnosed_at, notes } = req.body || {};
    // YYYY-MM-DD or null. Anything malformed is dropped to null rather than erroring.
    const date = (typeof diagnosed_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(diagnosed_at)) ? diagnosed_at : null;
    notes = notes ? String(notes).slice(0, 2000) : null;
    const [row] = await sql`
      INSERT INTO user_diagnoses (user_id, diagnosis_slug, diagnosed_at, notes)
      VALUES (${req.user.id}, ${slug}, ${date}, ${notes})
      ON CONFLICT (user_id, diagnosis_slug)
      DO UPDATE SET diagnosed_at = EXCLUDED.diagnosed_at, notes = EXCLUDED.notes
      RETURNING *`;
    res.status(201).json({ ok: true, diagnosis: row });
  } catch (err) { console.error('POST claim:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/diagnoses/:slug/claim — remove from "my diagnoses"
app.delete('/api/diagnoses/:slug/claim', requireAuth, async (req, res) => {
  try {
    const slug = String(req.params.slug || '').trim();
    await sql`DELETE FROM user_diagnoses WHERE user_id = ${req.user.id} AND diagnosis_slug = ${slug}`;
    res.json({ ok: true });
  } catch (err) { console.error('DELETE claim:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/me/diagnoses — my claimed diagnoses + per-diagnosis file count
app.get('/api/me/diagnoses', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT d.id, d.diagnosis_slug, d.diagnosed_at, d.notes, d.created_at,
             COUNT(f.id)::int AS file_count
      FROM user_diagnoses d
      LEFT JOIN user_medical_files f ON f.user_diagnosis_id = d.id
      WHERE d.user_id = ${req.user.id}
      GROUP BY d.id
      ORDER BY d.created_at DESC`;
    res.json({ ok: true, diagnoses: rows });
  } catch (err) { console.error('GET me/diagnoses:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/me/diagnoses/:id/files — upload a medical document (multipart "file")
app.post('/api/me/diagnoses/:id/files', requireAuth, uploadMedical.single('file'), async (req, res) => {
  try {
    const diagId = parseInt(req.params.id, 10);
    if (!diagId) return res.status(400).json({ error: 'Bad diagnosis id' });
    // Ownership check — the diagnosis row must belong to the caller.
    const own = await sql`SELECT id FROM user_diagnoses WHERE id = ${diagId} AND user_id = ${req.user.id}`;
    if (!own.length) return res.status(403).json({ error: 'Not your diagnosis' });
    if (!req.file || !req.file.buffer) return res.status(400).json({ error: 'file required (multipart "file")' });
    const mime = (req.file.mimetype || '').toLowerCase();
    if (!MEDICAL_MIME_OK.includes(mime)) return res.status(400).json({ error: 'Only PDF / JPG / PNG allowed' });
    let { display_name, doc_type, doc_date, description } = req.body || {};
    if (!doc_date || !/^\d{4}-\d{2}-\d{2}$/.test(doc_date)) return res.status(400).json({ error: 'doc_date (YYYY-MM-DD) is required' });
    display_name = (display_name ? String(display_name) : (req.file.originalname || 'document')).slice(0, 200);
    doc_type = MEDICAL_DOC_TYPES.includes(doc_type) ? doc_type : 'other';
    description = description ? String(description).slice(0, 2000) : null;
    const safeName = String(req.file.originalname || 'doc').toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
    const ext = (mime === 'application/pdf') ? 'pdf' : (mime.indexOf('png') >= 0 ? 'png' : 'jpg');
    const stamp = Date.now();
    const objectKey = `medical/${req.user.id}/${diagId}/${stamp}-${safeName}`.replace(/\.[^.]*$/, '') + '.' + ext;
    // PRIVACY: medical documents are PHI. The GitHub storage fallback commits files to
    // the repo and serves them publicly via GitHub Pages (neuroattention.org/medical/…),
    // which would leak medical data. Require R2 (object storage) for these uploads —
    // never fall back to the public repo. If R2 is unconfigured, refuse the upload.
    if (!r2MedicalConfigured || !r2Client) {
      return res.status(503).json({ error: 'Secure file storage (R2) is not configured. Medical documents cannot be stored publicly. Please contact an administrator to enable R2.' });
    }
    // PHI → private medical bucket. We persist the OBJECT KEY (not a public URL);
    // reads go through GET /api/me/medical-files/:id/download → signed URL.
    const stored = await storeMediaAsset(objectKey, req.file.buffer, mime, `[medical] add doc for diagnosis ${diagId}`, 'medical');
    const [row] = await sql`
      INSERT INTO user_medical_files
        (user_id, user_diagnosis_id, filename, display_name, doc_type, doc_date, description, storage_url, size_bytes, mime_type)
      VALUES (${req.user.id}, ${diagId}, ${safeName}, ${display_name}, ${doc_type}, ${doc_date}, ${description}, ${stored.key}, ${req.file.size || 0}, ${mime})
      RETURNING *`;
    res.status(201).json({ ok: true, file: row });
  } catch (err) { console.error('POST medical file:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/me/medical-files — all my files, newest doc_date first, with slug
app.get('/api/me/medical-files', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT f.*, d.diagnosis_slug
      FROM user_medical_files f
      LEFT JOIN user_diagnoses d ON d.id = f.user_diagnosis_id
      WHERE f.user_id = ${req.user.id}
      ORDER BY f.doc_date DESC, f.created_at DESC`;
    res.json({ok:true,files:rows.map(row=>{const {storage_url,...safe}=row;return safe;})});
  } catch (err) { console.error('GET medical-files:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/me/medical-files/:id/download — 302 → short-lived signed URL (PHI, private bucket).
// Owner-only; superadmins may read any user's file. storage_url holds the object KEY.
app.get('/api/me/medical-files/:id/download', requireAuth, async (req, res) => {
  try {
    const fileId = parseInt(req.params.id, 10);
    if (!fileId) return res.status(400).json({ error: 'Bad file id' });
    const [file] = await sql`SELECT * FROM user_medical_files WHERE id = ${fileId}`;
    if (!file) return res.status(404).json({ error: 'File not found' });
    if(file.user_id!==req.user.id && !(await personalAccess.grants(file.user_id,req.user.id,'medical')).some(g=>personalAccess.covers(g,file.created_at)))return res.status(403).json({error:'Scoped access required'});
    if (!r2MedicalConfigured || !r2Client) return res.status(503).json({ error: 'Medical storage not configured' });
    // Legacy safety: if an old row stored a full URL, use it directly; else sign the KEY.
    if (/^https?:\/\//i.test(file.storage_url)) return res.status(409).json({error:'Private migration required'});
    const url = await signMedicalGet(file.storage_url, 60);
    // A plain <a href> can't carry the Bearer token, so the UI fetches ?format=json
    // (authenticated) and window.open()s the returned short-lived signed URL. The bare
    // 302 remains the default for any direct/programmatic use.
    if (String(req.query.format || '') === 'json') return res.json({ ok: true, url });
    res.redirect(302, url);
  } catch (err) { console.error('GET medical download:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/me/medical-files/:id — remove a file (DB row + best-effort storage)
app.delete('/api/me/medical-files/:id', requireAuth, async (req, res) => {
  try {
    const fileId = parseInt(req.params.id, 10);
    const [row] = await sql`SELECT * FROM user_medical_files WHERE id = ${fileId} AND user_id = ${req.user.id}`;
    if (!row) return res.status(404).json({ error: 'File not found' });
    await sql`DELETE FROM user_medical_files WHERE id = ${fileId} AND user_id = ${req.user.id}`;
    try { await deleteMediaAsset(row.storage_url); } catch (e) { console.warn('medical storage delete:', e.message); }
    res.json({ ok: true });
  } catch (err) { console.error('DELETE medical file:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/users/:id/diagnoses (superadmin) — view a user's claimed diagnoses
app.get('/api/admin/users/:id/diagnoses', requireAuth, async (req, res) => {
  try {
    if(req.user.id!==req.params.id && !(await personalAccess.grants(req.params.id,req.user.id,'medical')).length)return res.status(403).json({error:'Scoped access required'});
    const rows = await sql`
      SELECT d.id, d.diagnosis_slug, d.diagnosed_at, d.notes, d.created_at,
             COUNT(f.id)::int AS file_count
      FROM user_diagnoses d
      LEFT JOIN user_medical_files f ON f.user_diagnosis_id = d.id
      WHERE d.user_id = ${req.params.id}
      GROUP BY d.id
      ORDER BY d.created_at DESC`;
    const visible=await personalAccess.rows(req.params.id,req.user.id,'medical',rows,'created_at');
    res.json({ok:true,diagnoses:visible.map(row=>{const {file_count,...safe}=row;return req.user.id===req.params.id?row:safe;})});
  } catch (err) { console.error('GET admin user diagnoses:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/users/:id/medical-files (superadmin) — view a user's files
app.get('/api/admin/users/:id/medical-files', requireAuth, async (req, res) => {
  try {
    if(req.user.id!==req.params.id && !(await personalAccess.grants(req.params.id,req.user.id,'medical')).length)return res.status(403).json({error:'Scoped access required'});
    const rows = await sql`
      SELECT f.*, d.diagnosis_slug
      FROM user_medical_files f
      LEFT JOIN user_diagnoses d ON d.id = f.user_diagnosis_id
      WHERE f.user_id = ${req.params.id}
      ORDER BY f.doc_date DESC, f.created_at DESC`;
    res.json({ok:true,files:(await personalAccess.rows(req.params.id,req.user.id,'medical',rows,'created_at')).map(row=>{const {storage_url,...safe}=row;return safe;})});
  } catch (err) { console.error('GET admin user medical-files:', err); res.status(500).json({ error: err.message }); }
});

// ═══════════════════════════════════════════════════════════════════════════
// EXTENSION REQUESTS (migration 059) — user-submitted "please add X to the catalog"
// requests across the Human-Atlas catalogs. Users submit + track their own; a
// superadmin works the queue. Table lives behind /api/run-migrations.
// ═══════════════════════════════════════════════════════════════════════════
const EXT_KINDS = ['function', 'sport', 'medication', 'substance', 'diagnosis', 'diet', 'body_region', 'cognitive_function'];
const EXT_STATUSES = ['pending', 'in_progress', 'added', 'declined'];

// POST /api/extensions/request — the user submits { name, notes?, kind }
app.post('/api/extensions/request', requireAuth, async (req, res) => {
  try {
    let { name, notes, kind } = req.body || {};
    name = name ? String(name).trim().slice(0, 200) : '';
    if (!name) return res.status(400).json({ error: 'name is required' });
    kind = String(kind || '').trim();
    if (!EXT_KINDS.includes(kind)) return res.status(400).json({ error: 'Invalid kind' });
    notes = notes ? String(notes).slice(0, 2000) : null;
    const [row] = await sql`
      INSERT INTO extension_requests (user_id, kind, name, notes)
      VALUES (${req.user.id}, ${kind}, ${name}, ${notes})
      RETURNING *`;
    res.status(201).json({ ok: true, request: row });
  } catch (err) { console.error('POST extensions/request:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/extensions/my-requests — the caller's own requests, newest first
app.get('/api/extensions/my-requests', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, kind, name, notes, status, admin_notes, created_at, resolved_at
      FROM extension_requests
      WHERE user_id = ${req.user.id}
      ORDER BY created_at DESC`;
    res.json({ ok: true, requests: rows });
  } catch (err) { console.error('GET extensions/my-requests:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/extensions/queue?status=pending — superadmin queue (all if no/blank status)
app.get('/api/admin/extensions/queue', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const status = String(req.query.status || '').trim();
    const filtered = status && EXT_STATUSES.includes(status);
    const rows = filtered
      ? await sql`
          SELECT e.*, u.email AS user_email, u.display_name AS user_name
          FROM extension_requests e LEFT JOIN users u ON u.id = e.user_id
          WHERE e.status = ${status}
          ORDER BY e.created_at DESC`
      : await sql`
          SELECT e.*, u.email AS user_email, u.display_name AS user_name
          FROM extension_requests e LEFT JOIN users u ON u.id = e.user_id
          ORDER BY e.created_at DESC`;
    res.json({ ok: true, requests: rows });
  } catch (err) { console.error('GET admin extensions/queue:', err); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/extensions/:id — superadmin sets { status, admin_notes? }
app.patch('/api/admin/extensions/:id', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'Bad id' });
    let { status, admin_notes } = req.body || {};
    status = String(status || '').trim();
    if (!EXT_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    admin_notes = admin_notes ? String(admin_notes).slice(0, 2000) : null;
    // resolved_at stamps once the request reaches a terminal state.
    const [row] = await sql`
      UPDATE extension_requests
         SET status = ${status},
             admin_notes = ${admin_notes},
             resolved_at = CASE WHEN ${status} IN ('added','declined') THEN now() ELSE NULL END
       WHERE id = ${id}
       RETURNING *`;
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, request: row });
  } catch (err) { console.error('PATCH admin extensions/:id:', err); res.status(500).json({ error: err.message }); }
});

// ── PASSWORD RESET ──

// Helper: send email via Resend (or log in dev mode)
async function sendResetEmail(to, resetToken) {
  const resetUrl = `${FRONTEND_URL}/account.html?reset=${resetToken}`;
  return sendEmail(to, 'Сброс пароля — NeuroAttention', `
    <div style="font-family:-apple-system,sans-serif;max-width:600px;margin:0 auto;background:#fff;">
      <div style="background:#0a0a0a;padding:24px;text-align:center;">
        <h1 style="color:#00e5ff;font-size:22px;margin:0;">NeuroAttention</h1>
      </div>
      <div style="padding:32px 24px;">
        <h2 style="font-size:20px;margin-bottom:8px;color:#333;">Сброс пароля</h2>
        <p style="color:#555;font-size:15px;line-height:1.6;">Вы запросили сброс пароля.</p>
        <p style="text-align:center;margin:24px 0;">
          <a href="${resetUrl}" style="background:#00e5ff;color:#000;padding:12px 32px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">Установить новый пароль</a>
        </p>
        <p style="color:#999;font-size:13px;">Ссылка действительна 1 час. Если вы не запрашивали сброс — просто проигнорируйте это письмо.</p>
      </div>
      <div style="background:#f8f8f8;padding:16px 24px;text-align:center;font-size:12px;color:#999;">
        NeuroAttention Lab LLC · <a href="${FRONTEND_URL}" style="color:#00e5ff;">dom.institute</a>
      </div>
    </div>
  `);
}

// Forgot password
app.post('/api/auth/forgot', async (req, res) => {
  try {
    let { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });
    email = email.toLowerCase().trim();

    // Always return 200 to prevent email enumeration
    const rows = await sql`SELECT id FROM users WHERE LOWER(email) = ${email} AND deleted_at IS NULL`;
    if (!rows.length) return res.json({ ok: true });

    const userId = rows[0].id;
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await sql`
      INSERT INTO password_resets (token, user_id, expires_at)
      VALUES (${crypto.createHash('sha256').update(token).digest('hex')}, ${userId}, ${expiresAt.toISOString()})
    `;

    const emailResult = await sendResetEmail(email, token);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/forgot:', err);
    res.json({ ok: true }); // Always 200
  }
});

// Reset password
app.post('/api/auth/reset', async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ error: 'Token and password required' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });

    const hash=crypto.createHash('sha256').update(String(token)).digest('hex');
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    // Consume, change password and revoke all sessions/other reset codes in one SQL statement.
    const rows=await sql`WITH consumed AS (
      UPDATE password_resets SET used=true WHERE token=${hash} AND used=false AND expires_at>now()
      RETURNING user_id
    ), changed AS (
      UPDATE users SET password_hash=${passwordHash} WHERE id IN (SELECT user_id FROM consumed)
        AND deleted_at IS NULL RETURNING id
    ), resets AS (
      UPDATE password_resets SET used=true WHERE user_id IN (SELECT id FROM changed) AND token<>${hash}
    ) SELECT id FROM changed`;
    if(!rows.length)return res.status(400).json({error:'Invalid or expired reset link'});

    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/reset:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── POINT AB: Save / Load (all require auth) ──

// Save or update entry
app.post('/api/pointab/save', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { point_a, change_a, point_b, reasons, corrections, share_with_specialist, reminder_frequency } = req.body;

    // Upsert: update if entry exists for today, otherwise insert
    const today = new Date().toISOString().slice(0, 10);
    const existing = await sql`
      SELECT id FROM point_ab_entries
      WHERE user_id = ${userId} AND created_at::date = ${today}::date
      ORDER BY created_at DESC LIMIT 1
    `;

    let entryId;
    if (existing.length) {
      entryId = existing[0].id;
      await sql`
        UPDATE point_ab_entries SET
          point_a = ${JSON.stringify(point_a || {})},
          change_a = ${JSON.stringify(change_a || {})},
          point_b = ${JSON.stringify(point_b || {})},
          reasons = ${JSON.stringify(reasons || [])},
          corrections = ${JSON.stringify(corrections || [])},
          share_with_specialist = ${share_with_specialist || false},
          reminder_frequency = ${reminder_frequency || '3_week'},
          updated_at = now()
        WHERE id = ${entryId}
      `;
    } else {
      const inserted = await sql`
        INSERT INTO point_ab_entries (user_id, point_a, change_a, point_b, reasons, corrections, share_with_specialist, reminder_frequency)
        VALUES (
          ${userId},
          ${JSON.stringify(point_a || {})},
          ${JSON.stringify(change_a || {})},
          ${JSON.stringify(point_b || {})},
          ${JSON.stringify(reasons || [])},
          ${JSON.stringify(corrections || [])},
          ${share_with_specialist || false},
          ${reminder_frequency || '3_week'}
        )
        RETURNING id
      `;
      entryId = inserted[0].id;
    }

    res.json({ ok: true, entry_id: entryId });
  } catch (err) {
    console.error('POST /api/pointab/save:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Get latest entry for current user
app.get('/api/pointab/latest', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT e.*,
        (SELECT COUNT(*) FROM point_ab_audio WHERE entry_id = e.id) > 0 AS has_audio
      FROM point_ab_entries e
      WHERE e.user_id = ${req.user.id}
      ORDER BY e.created_at DESC LIMIT 1
    `;
    if (!rows.length) return res.json({ entry: null });
    res.json({ entry: rows[0] });
  } catch (err) {
    console.error('GET /api/pointab/latest:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Get all entries for current user (history)
app.get('/api/pointab/history', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, created_at, updated_at,
        point_a->'image' AS a_image, point_b->'image' AS b_image,
        jsonb_array_length(reasons) AS reason_count,
        reminder_frequency
      FROM point_ab_entries
      WHERE user_id = ${req.user.id}
      ORDER BY created_at DESC LIMIT 20
    `;
    res.json({ entries: rows });
  } catch (err) {
    console.error('GET /api/pointab/history:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── AUDIO (require auth) ──

// Upload audio (base64 in body)
app.post('/api/pointab/audio', requireAuth, async (req, res) => {
  try {
    const { entry_id, audio_base64, duration_sec, mime_type } = req.body;
    if (!entry_id || !audio_base64) return res.status(400).json({ error: 'entry_id and audio_base64 required' });

    // Verify entry belongs to user
    const check = await sql`SELECT id FROM point_ab_entries WHERE id = ${entry_id} AND user_id = ${req.user.id}`;
    if (!check.length) return res.status(403).json({ error: 'Entry not found or access denied' });

    const buf = Buffer.from(audio_base64, 'base64');
    const sizeBytes = buf.length;

    if (sizeBytes > 3670016) return res.status(413).json({ error: 'Audio too large (max 3.5 MB)' });
    if (duration_sec && duration_sec > 180) return res.status(413).json({ error: 'Audio too long (max 180 sec)' });

    await sql`DELETE FROM point_ab_audio WHERE entry_id = ${entry_id}`;

    const inserted = await sql`
      INSERT INTO point_ab_audio (entry_id, audio_data, duration_sec, mime_type, size_bytes)
      VALUES (${entry_id}, ${buf}, ${duration_sec || null}, ${mime_type || 'audio/webm'}, ${sizeBytes})
      RETURNING id
    `;

    res.json({ ok: true, audio_id: inserted[0].id });
  } catch (err) {
    console.error('POST /api/pointab/audio:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Private audio: every network request authenticates the current owner session.
app.get('/api/pointab/audio/:entryId', requireAuth, async (req, res) => {
  try {
    const rows=await sql`SELECT a.audio_data,a.mime_type,e.user_id,a.created_at FROM point_ab_audio a
      JOIN point_ab_entries e ON e.id=a.entry_id
      WHERE a.entry_id=${req.params.entryId}
      ORDER BY a.created_at DESC LIMIT 1`;
    if(!rows.length)return res.status(404).json({error:'No audio'});
    const row=rows[0];
    if(row.user_id!==req.user.id && !(await personalAccess.grants(row.user_id,req.user.id,'audio')).some(g=>personalAccess.covers(g,row.created_at)))return res.status(404).json({error:'No audio'});
    const buf=(Buffer.isBuffer(row.audio_data)||ArrayBuffer.isView(row.audio_data))?Buffer.from(row.audio_data):Buffer.from(String(row.audio_data).replace(/^\\x/,''),'hex');
    const mime=/^audio\/(webm|ogg|mpeg|mp4|wav)(;.*)?$/.test(row.mime_type||'')?row.mime_type:'application/octet-stream';
    res.set({'Content-Type':mime,'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'});
    if(req.headers.range){
      const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if(!m||(!m[1]&&!m[2]))return res.status(416).set('Content-Range','bytes */'+buf.length).end();
      const start=m[1]?Number(m[1]):Math.max(0,buf.length-Number(m[2]));
      const end=m[1]?(m[2]?Math.min(Number(m[2]),buf.length-1):buf.length-1):buf.length-1;
      if(start>end||start>=buf.length)return res.status(416).set('Content-Range','bytes */'+buf.length).end();
      return res.status(206).set('Content-Range',`bytes ${start}-${end}/${buf.length}`).send(buf.subarray(start,end+1));
    }
    res.send(buf);
  } catch { res.status(500).json({error:'Audio unavailable'}); }
});

// ── CALENDAR REMINDERS (require auth) ──

// Sync reminders
app.post('/api/pointab/reminders/sync', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { entry_id, frequency } = req.body;

    if (frequency === 'manual') {
      await sql`DELETE FROM calendar_reminders WHERE user_id = ${userId} AND task_type = 'listen_program' AND reminder_date > CURRENT_DATE`;
      return res.json({ ok: true, count: 0 });
    }

    const days = frequency === 'daily' ? 1 : frequency === '1_week' ? 7 : 2;
    const today = new Date();
    const values = [];

    for (let i = 0; i < 14; i++) {
      const d = new Date(today);
      d.setDate(d.getDate() + i * days);
      values.push({ user_id: userId, entry_id: entry_id || null, date: d.toISOString().slice(0, 10) });
    }

    for (const v of values) {
      await sql`
        INSERT INTO calendar_reminders (user_id, entry_id, reminder_date, task_type)
        VALUES (${v.user_id}, ${v.entry_id}, ${v.date}::date, 'listen_program')
        ON CONFLICT (user_id, reminder_date, task_type) DO NOTHING
      `;
    }

    res.json({ ok: true, count: values.length });
  } catch (err) {
    console.error('POST /api/pointab/reminders/sync:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Get reminders
app.get('/api/pointab/reminders', requireAuth, async (req, res) => {
  try {
    const { month, year } = req.query;
    let rows;
    if (month && year) {
      rows = await sql`
        SELECT id, reminder_date, task_type, done, done_at
        FROM calendar_reminders
        WHERE user_id = ${req.user.id}
          AND EXTRACT(MONTH FROM reminder_date) = ${month}
          AND EXTRACT(YEAR FROM reminder_date) = ${year}
        ORDER BY reminder_date
      `;
    } else {
      rows = await sql`
        SELECT id, reminder_date, task_type, done, done_at
        FROM calendar_reminders
        WHERE user_id = ${req.user.id}
          AND reminder_date >= CURRENT_DATE - INTERVAL '7 days'
        ORDER BY reminder_date
        LIMIT 60
      `;
    }
    res.json({ reminders: rows });
  } catch (err) {
    console.error('GET /api/pointab/reminders:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Toggle reminder done/undone
app.patch('/api/pointab/reminders/:id', requireAuth, async (req, res) => {
  try {
    // Verify reminder belongs to user
    const rows = await sql`
      UPDATE calendar_reminders
      SET done = NOT done, done_at = CASE WHEN done THEN NULL ELSE now() END
      WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      RETURNING id, done
    `;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, done: rows[0].done });
  } catch (err) {
    console.error('PATCH /api/pointab/reminders/:id:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── NEUROMAP PERSISTENCE ──
// IMPORTANT: Never change the data format without a migration script.
// See MIGRATIONS.md for the data-safety contract.

// Save a NeuroMap entry (one survey submission)
app.post('/api/neuromap/save', requireAuth, async (req, res) => {
  try {
    const { date_key, entry } = req.body;
    if (!date_key || !entry) return res.status(400).json({ error: 'date_key and entry required' });
    const rows = await sql`
      INSERT INTO neuro_map_entries (user_id, date_key, payload)
      VALUES (${req.user.id}, ${date_key}, ${JSON.stringify(entry)})
      RETURNING id, date_key, created_at
    `;
    res.json({ ok: true, id: rows[0].id, date_key: rows[0].date_key });
  } catch (err) {
    console.error('POST /api/neuromap/save:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Load all NeuroMap entries for current user
app.get('/api/neuromap', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, date_key, payload, created_at
      FROM neuro_map_entries
      WHERE user_id = ${req.user.id}
      ORDER BY date_key ASC, created_at ASC
    `;
    // Reconstruct nmData format: { 'YYYY-MM-DD': [ entry, entry, ... ] }
    const data = {};
    rows.forEach(r => {
      if (!data[r.date_key]) data[r.date_key] = [];
      data[r.date_key].push(r.payload);
    });
    res.json({ ok: true, data: data, count: rows.length });
  } catch (err) {
    console.error('GET /api/neuromap:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Delete a specific NeuroMap entry
app.delete('/api/neuromap/:id', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      DELETE FROM neuro_map_entries
      WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      RETURNING id
    `;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/neuromap/:id:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── NEUROMAP V2: GRAPH NODES + LINKS ──

// PR#96 (Phase 3.2-3.4): cross-link bridge. Given a set of freshly-created node
// ids and a session_id, link every new node to every node already registered
// under that session (in either direction is fine for an undirected graph; we
// store existing→new to give a chronological feel), then register the new nodes
// in the session so the NEXT save in the same flow chains onto them too. Sessions
// are short-lived (one cross-link hop, reset on "save and exit"), so the existing
// set is small (a diary event, a sensation pair, or a ~4-node emotion chain) and
// the cross-product stays tiny. Returns the number of bridge links touched.
async function nmBridgeSession(userId, sessionId, newNodeIds, whenIso, source) {
  if (!sessionId || !Array.isArray(newNodeIds) || !newNodeIds.length) return 0;
  const sid = String(sessionId).slice(0, 80);
  const when = whenIso || new Date().toISOString();
  const ids = [...new Set(newNodeIds.filter(Boolean))];
  if (!ids.length) return 0;
  // PR#111 (#2): SINGLE SEAM, not a cross-product. The old code linked EVERY prior
  // session node to EVERY new node, so a body part (позвоночник) got wired straight
  // to every emotion/cause/thought of the chain — and because emotion nodes are
  // deduplicated, a shared emotion then fused two unrelated events into one rigid
  // blob (Tahir's "phantom nodes snap back"). The journey bridge already uses a
  // single seam; mirror it here. Connect only the MOST RECENT prior session node to
  // the FIRST new node, so the flow reads as one chain (sensation → emotion) without
  // gluing body parts to the whole downstream chain.
  // Prefer a NON-body prior node as the seam anchor. All nodes from one /sensation
  // call share the same created_at, so a plain created_at tiebreak can pick a body
  // part (позвоночник) — recreating the very body↔emotion link we're trying to kill.
  // A body location must never be the seam to an emotion chain (Issue #2); sort body
  // areas last so the felt sensation (the chain tail) wins, body used only as a last
  // resort when the session has nothing else.
  const existingRows = await sql`
    SELECT sn.node_id,
      CASE WHEN n.type = 'area' AND n.metadata->>'area_kind' = 'body' THEN 1 ELSE 0 END AS is_body
    FROM nm_session_nodes sn JOIN nm_nodes n ON n.id = sn.node_id
    WHERE sn.user_id = ${userId} AND sn.session_id = ${sid}
    ORDER BY is_body ASC, sn.created_at DESC, sn.node_id DESC`;
  const prior = existingRows.map(r => r.node_id).find(id => !ids.includes(id));
  let made = 0;
  if (prior) {
    await sql`INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
              VALUES (${userId}, ${prior}, ${ids[0]}, 1, ${when})
              ON CONFLICT (user_id, from_node_id, to_node_id)
              DO UPDATE SET count = nm_links.count + 1, last_seen_at = ${when}`;
    made = 1;
  }
  // Register this batch's nodes under the session for the next hop.
  for (const nid of ids) {
    await sql`INSERT INTO nm_session_nodes (user_id, session_id, node_id, created_at)
              VALUES (${userId}, ${sid}, ${nid}, ${when})
              ON CONFLICT (user_id, session_id, node_id) DO NOTHING`;
  }
  // PR#114: maintain the FIRST-CLASS chain. One modal flow == one session_id == one
  // nm_chains row, with its nodes strung along nm_chain_nodes in append (position)
  // order. This is what makes chains first-class instead of inferred from session_id
  // at render time: the NeuroMap info-panel lists a node's chains, the Personal Path
  // draws one branch per chain, and v3/graph derives links from consecutive members.
  // The input nodes already arrive in flow order (body→sensation→emotion…), so position is just
  // the running index appended to whatever the session already holds.
  const [, members] = await sql.transaction([
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${sid}, 0))`,
    sql`WITH chain AS (
      INSERT INTO nm_chains (user_id, session_id, started_at, finished_at, source)
      VALUES (${userId}, ${sid}, ${when}, ${when}, ${source || null})
      ON CONFLICT (session_id) DO UPDATE SET
        finished_at = GREATEST(nm_chains.finished_at, EXCLUDED.finished_at),
        source = COALESCE(nm_chains.source, EXCLUDED.source)
      WHERE nm_chains.user_id = EXCLUDED.user_id
      RETURNING id
    ), start_position AS (
      SELECT chain.id, COALESCE(MAX(n.position), -1) AS last_position
      FROM chain LEFT JOIN nm_chain_nodes n ON n.chain_id = chain.id GROUP BY chain.id
    )
    INSERT INTO nm_chain_nodes (chain_id, node_id, position)
    SELECT chain.id, nodes.node_id, (chain.last_position + nodes.ordinality)::int
    FROM start_position chain
    CROSS JOIN unnest(${newNodeIds.filter(Boolean)}::uuid[]) WITH ORDINALITY AS nodes(node_id, ordinality) RETURNING chain_id`
  ]);
  if (!members.length) throw new Error("No recording accepted these nodes");
  return made;
}

// POST /api/neuromap/v2/append — accept a chain, upsert nodes + links
app.post('/api/neuromap/v2/append', requireAuth, async (req, res) => {
  try {
    const { chain } = req.body;
    // chain = [ { type: 'emotion', label: 'тревога', valence: 'negative', metadata: {} }, ... ]
    if (!chain || !Array.isArray(chain) || chain.length === 0) {
      return res.status(400).json({ error: 'chain array required' });
    }

    const userId = req.user.id;
    const nodeIds = [];
    const validItems = []; // chain items that produced a node, aligned 1:1 with nodeIds
    const seenNodes = new Set(); // deduplicate: only increment count once per unique node per call
    // Optional backdating: caller may pass occurred_at (ISO) to log this chain in the past.
    const occurredAt = req.body && req.body.occurred_at ? req.body.occurred_at : null;

    // PR#99 (Phase 2B): "For: [child]" — when a valid dependent_id is passed, route
    // this chain to the dependent's path ONLY (journey_events with dependent_id) and
    // skip the caller's own NeuroMap graph (nm_nodes/nm_links/session bridge) so the
    // parent's personal map isn't polluted with the child's entries.
    const depId = await resolveDependentId(userId, req.body && req.body.dependent_id);
    if (depId) {
      const depJourneyIds = [];
      for (const item of chain) {
        if (!item || !item.type || !item.label) continue;
        const { kind, layer } = nmTypeToJourney(item.type);
        const jid = await logJourney(userId, kind, layer, {
          label: item.label, valence: item.valence || 'neutral', nm_type: item.type,
          source: 'neuromap', dependent: true,
          coords: (item.metadata && item.metadata.coords) || null
        }, occurredAt, depId);
        if (jid) depJourneyIds.push(jid);
      }
      for (let i = 0; i < depJourneyIds.length - 1; i++) {
        await linkJourney(depJourneyIds[i], depJourneyIds[i + 1], 'sequence', 1.0);
      }
      return res.json({ ok: true, dependent_id: depId, journey_ids: depJourneyIds, node_ids: [], links: [] });
    }

    // 1. Upsert each node (deduplicate within single call)
    for (const item of chain) {
      const { type, label, valence, metadata } = item;
      if (!type || !label) continue;
      const normalizedLabel = normalizeLabel(label);
      const val = valence || 'neutral';
      const meta = metadata ? JSON.stringify(metadata) : '{}';
      const dedupeKey = `${type}|${normalizedLabel}|${val}`;
      const alreadySeen = seenNodes.has(dedupeKey);
      seenNodes.add(dedupeKey);

      let rows;
      if (alreadySeen) {
        // Already counted this node in this call — just get its id without incrementing
        rows = await sql`
          SELECT id FROM nm_nodes
          WHERE user_id = ${userId} AND type = ${type} AND normalized_label = ${normalizedLabel} AND valence = ${val}
        `;
        if (!rows.length) {
          // Shouldn't happen, but fall back to upsert
          rows = await sql`
            INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
            VALUES (${userId}, ${type}, ${label}, ${normalizedLabel}, ${val}, 1, now(), ${meta}::jsonb)
            ON CONFLICT (user_id, type, normalized_label, valence)
            DO UPDATE SET last_seen_at = now(), label = EXCLUDED.label
            RETURNING id
          `;
        }
      } else {
        rows = await sql`
          INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
          VALUES (${userId}, ${type}, ${label}, ${normalizedLabel}, ${val}, 1, now(), ${meta}::jsonb)
          ON CONFLICT (user_id, type, normalized_label, valence)
          DO UPDATE SET
            count = nm_nodes.count + 1,
            last_seen_at = now(),
            label = EXCLUDED.label
          RETURNING id
        `;
      }
      nodeIds.push(rows[0].id);
      validItems.push(item);
    }

    // 1b. Journey log (Pack 31.5): one journey_event per chain node so the
    // Evolution Path timeline gets a real, time-accurate, clickable point for
    // every emotion / thought / sensation / event the user just added. Links
    // between consecutive nodes are mirrored into journey_links.
    const _sid = String(req.body?.session_id || crypto.randomUUID()).slice(0, 80);
    const journeyIds = [];
    for (let i = 0; i < validItems.length; i++) {
      const it = validItems[i];
      const { kind, layer } = nmTypeToJourney(it.type, it.metadata);
      const jid = await logJourney(userId, kind, layer, {
        label: it.label,
        valence: it.valence || 'neutral',
        nm_node_id: nodeIds[i],
        nm_type: it.type,
        area_kind: (it.metadata && it.metadata.area_kind) || null,
        source: 'neuromap',
        coords: (it.metadata && it.metadata.coords) || null
      }, occurredAt, null, _sid);
      journeyIds.push(jid);
    }
    for (let i = 0; i < journeyIds.length - 1; i++) {
      await linkJourney(journeyIds[i], journeyIds[i + 1], 'sequence', 1.0);
    }
    // PR#109 (#3): stitch this chain onto any earlier event of the same session
    // (e.g. the sensation logged before "Link to Emotion") → one connected path event.
    await bridgeJourneySession(userId, _sid, journeyIds);

    // 2. Create links between consecutive nodes in the chain
    const linkResults = [];
    for (let i = 0; i < nodeIds.length - 1; i++) {
      const fromId = nodeIds[i];
      const toId = nodeIds[i + 1];
      const rows = await sql`
        INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
        VALUES (${userId}, ${fromId}, ${toId}, 1, now())
        ON CONFLICT (user_id, from_node_id, to_node_id)
        DO UPDATE SET
          count = nm_links.count + 1,
          last_seen_at = now()
        RETURNING id, count
      `;
      linkResults.push({ from: fromId, to: toId, count: rows[0].count });
    }

    // PR#96: cross-link bridge — if this append is part of a cross-link flow,
    // connect its nodes to the rest of the session (and remember them).
    // PR#114: classify the chain's source for the info-panel (best-effort by node type).
    const chainSource =
      (validItems.some(c => c && c.type === 'emotion') && 'emotion') ||
      (validItems.some(c => c && (c.type === 'thought' || c.type === 'concept')) && 'thought') ||
      (validItems.some(c => c && (c.type === 'sensation' || c.type === 'area')) && 'sensation') ||
      'diary';
    const sessionLinked = await nmBridgeSession(userId, _sid, nodeIds, occurredAt, chainSource);

    res.json({ ok: true, node_ids: nodeIds, journey_ids: journeyIds, links: linkResults, session_linked: sessionLinked });
  } catch (err) {
    console.error('POST /api/neuromap/v2/append:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// GET /api/neuromap/v2/graph — return full graph (nodes + links) for current user
// Superadmin/founder can pass ?email=... to view another user's graph
app.get('/api/neuromap/v2/graph', requireAuth, async (req, res) => {
  try {
    let userId = req.user.id;
    if (req.query.email) {
      const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
      if (caller.length && ['superadmin', 'founder'].includes(caller[0].role)) {
        const target = await sql`SELECT id FROM users WHERE email = ${req.query.email}`;
        if (target.length) userId = target[0].id;
      }
    }

    const nodes = await sql`
      SELECT id, type, label, normalized_label, valence, count, last_seen_at, metadata, created_at
      FROM nm_nodes
      WHERE user_id = ${userId}
      ORDER BY count DESC
    `;

    const links = await sql`
      SELECT l.id, l.from_node_id, l.to_node_id, l.count, l.last_seen_at
      FROM nm_links l
      WHERE l.user_id = ${userId}
      ORDER BY l.count DESC
    `;

    // PR#113 (#1, mass-merge): per-node session membership. A concept node is
    // deduplicated in the DB (one row per user/type/label/valence) so the SAME
    // emotion picked in two UNRELATED flows resolves to ONE node — and the per-chain
    // links then fuse both flows into one blob ("кишмиш"). We keep the DB dedup (it
    // powers the vocab library + counts) but ship the session memberships so the
    // client can render ONE instance of the node per session it appears in (Option A,
    // split-on-render). Nodes with no session (legacy, pre-PR#96) get an empty list
    // and render as a single standalone instance.
    const sessRows = await sql`
      SELECT node_id, array_agg(DISTINCT session_id) AS sessions
      FROM nm_session_nodes WHERE user_id = ${userId} GROUP BY node_id`;
    const sessByNode = {};
    sessRows.forEach(r => { sessByNode[String(r.node_id)] = (r.sessions || []).filter(Boolean); });

    res.json({
      ok: true,
      nodes: nodes.map(n => ({
        id: n.id,
        type: n.type,
        label: n.label,
        normalized_label: n.normalized_label,
        valence: n.valence,
        count: n.count,
        last_seen_at: n.last_seen_at,
        metadata: n.metadata,
        created_at: n.created_at,
        sessions: sessByNode[String(n.id)] || []
      })),
      links: links.map(l => ({
        id: l.id,
        source: l.from_node_id,
        target: l.to_node_id,
        count: l.count,
        last_seen_at: l.last_seen_at
      }))
    });
  } catch (err) {
    console.error('GET /api/neuromap/v2/graph:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// PR#114 — resolve the target user for a NeuroMap read, honouring the superadmin
// ?email= override (same gate as v2/graph). Returns the user id to query.
async function nmResolveTargetUser(req) {
  let userId = req.user.id;
  if (req.query.email) {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (caller.length && ['superadmin', 'founder'].includes(caller[0].role)) {
      const target = await sql`SELECT id FROM users WHERE email = ${req.query.email}`;
      if (target.length) userId = target[0].id;
    }
  }
  return userId;
}

// GET /api/neuromap/v3/graph — the HYBRID graph (PR#114). Returns:
//   nodes[]  — ONE per deduplicated (user,type,label,valence) with global `count`
//              (drives usage-proportional sizing — the gestalt "this repeated 10×").
//   links[]  — ONE edge per node pair, derived from CONSECUTIVE members of every
//              chain. `count` = how many chains share the edge (→ thickness),
//              `chain_ids` = which chains (→ hover). No cross-product, no fusion.
//   chains[] — every nm_chains row with timestamps + ordered node_ids.
// ?range=day|week|month|all (+ optional from/to ISO) crops by chain started_at /
// node last_seen; default 'all'. The client also crops by date as a secondary pass,
// so returning everything here is safe.
app.get('/api/neuromap/v3/graph', requireAuth, async (req, res) => {
  try {
    const userId = await nmResolveTargetUser(req);
    const range = String(req.query.range || 'all').toLowerCase();
    let from = null, to = null;
    if (req.query.from || req.query.to || (range !== 'all' && range)) {
      to = req.query.to ? new Date(req.query.to) : new Date();
      if (req.query.from) {
        from = new Date(req.query.from);
      } else {
        const days = { day: 1, week: 7, month: 30 }[range] || null;
        from = days ? new Date(to.getTime() - days * 86400000) : null;
      }
      if (from && isNaN(from.getTime())) from = null;
      if (to && isNaN(to.getTime())) to = new Date();
    }
    const fromIso = from ? from.toISOString() : null;
    const toIso = to ? to.toISOString() : null;

    const chainRows = (from)
      ? await sql`SELECT id, session_id, started_at, finished_at, source FROM nm_chains
                  WHERE user_id = ${userId} AND started_at >= ${fromIso} AND started_at <= ${toIso}
                  ORDER BY started_at ASC`
      : await sql`SELECT id, session_id, started_at, finished_at, source FROM nm_chains
                  WHERE user_id = ${userId} ORDER BY started_at ASC`;
    const chainIds = chainRows.map(c => c.id);
    let cnRows = [];
    if (chainIds.length) {
      cnRows = await sql`SELECT chain_id, node_id, position FROM nm_chain_nodes
                         WHERE chain_id = ANY(${chainIds}::bigint[]) ORDER BY chain_id, position ASC`;
    }
    const nodesByChain = new Map();
    for (const row of cnRows) {
      if (!nodesByChain.has(row.chain_id)) nodesByChain.set(row.chain_id, []);
      nodesByChain.get(row.chain_id).push(row);
    }
    const chains = chainRows.map(c => {
      const members = nodesByChain.get(c.id) || [];
      return {
        id: String(c.id), session_id: c.session_id,
        started_at: c.started_at, finished_at: c.finished_at, source: c.source,
        node_ids: members.map(row => String(row.node_id)),
        positions: members.map(row => row.position)
      };
    });

    // Earlier writers could save the journey and swallow an error writing chain membership.
    // Event IDs retain insertion order even when all steps share a timestamp or were backdated.
    const journeyRows = await sql`SELECT j.id, j.session_id, j.occurred_at, n.id AS node_id,
             j.payload->>'source' AS source, j.payload->'body_locations' AS body_locations,
             j.payload->'intensity' AS intensity
      FROM journey_events j JOIN nm_nodes n ON n.user_id = j.user_id
        AND n.id::text = j.payload->>'nm_node_id'
      WHERE j.user_id = ${userId} AND j.dependent_id IS NULL AND j.session_id IS NOT NULL
        AND j.payload ? 'nm_node_id'
      ORDER BY j.id`;
    const sessions = new Map();
    for (const row of journeyRows) {
      if (!sessions.has(row.session_id)) sessions.set(row.session_id, []);
      sessions.get(row.session_id).push(row);
    }
    const bySession = new Map(chains.map(chain => [chain.session_id, chain]));
    for (const [session, steps] of sessions) {
      const ordered = steps.map(row => String(row.node_id));
      const first = steps[0], last = steps[steps.length - 1];
      let chain = bySession.get(session);
      if (!chain) {
        const time = new Date(first.occurred_at).getTime();
        if ((from && time < from.getTime()) || (to && time > to.getTime())) continue;
        chain = { id: 'history-' + first.id, session_id: session, started_at: first.occurred_at,
          finished_at: last.occurred_at, source: first.source, node_ids: ordered };
        chains.push(chain);
      } else if (ordered.length > chain.node_ids.length) {
        let matched = 0;
        for (const id of ordered) if (id === chain.node_ids[matched]) matched++;
        if (matched === chain.node_ids.length) {
          chain.node_ids = ordered;
          chain.positions = ordered.map((_, i) => i);
        }
      }
      // A sensation entry records its selected body locations. Match by occurrence,
      // including a second visit to the same concept during the same recording.
      chain.body_locations = {};
      chain.intensities = {};
      let after = 0;
      for (const row of steps) {
        const pos = chain.node_ids.indexOf(String(row.node_id), after);
        if (pos < 0) continue;
        after = pos + 1;
        if (Number.isFinite(row.intensity)) chain.intensities[pos] = row.intensity;
        if (Array.isArray(row.body_locations)) chain.body_locations[pos] = row.body_locations;
      }
    }

    // Visible node set: every node that appears in an in-range chain, plus orphan
    // nodes (legacy, no chain) whose last_seen falls in the window.
    const allNodes = await sql`
      SELECT id, type, label, normalized_label, valence, count, last_seen_at, metadata, created_at
      FROM nm_nodes WHERE user_id = ${userId} ORDER BY count DESC`;
    const nodeById = {};
    allNodes.forEach(n => { nodeById[String(n.id)] = n; });
    const visIds = new Set();
    chains.forEach(c => c.node_ids.forEach(id => visIds.add(id)));
    allNodes.forEach(n => {
      const inChain = visIds.has(String(n.id));
      if (!from) { visIds.add(String(n.id)); return; }
      if (inChain) return;
      const ls = n.last_seen_at ? new Date(n.last_seen_at) : null;
      if (ls && ls >= from && ls <= to) visIds.add(String(n.id));
    });
    const nodes = [...visIds].map(id => nodeById[id]).filter(Boolean).map(n => ({
      id: n.id, type: n.type, label: n.label, normalized_label: n.normalized_label,
      valence: n.valence, count: n.count, last_seen_at: n.last_seen_at,
      metadata: n.metadata, created_at: n.created_at
    }));

    // Links from chain consecutive pairs (undirected, deduped). count = #chains
    // sharing the edge (→ thickness), chain_ids carried for hover.
    const linkMap = {};
    chains.forEach(c => {
      for (let i = 0; i < c.node_ids.length - 1; i++) {
        const a = c.node_ids[i], b = c.node_ids[i + 1];
        if (a === b) continue;
        const key = a < b ? a + '|' + b : b + '|' + a;
        if (!linkMap[key]) linkMap[key] = { source: a, target: b, count: 0, chain_ids: [], last_seen_at: c.finished_at };
        linkMap[key].count++; linkMap[key].chain_ids.push(String(c.id));
        if (c.finished_at > linkMap[key].last_seen_at) linkMap[key].last_seen_at = c.finished_at;
      }
    });
    // PR#118: ALSO union the authoritative nm_links edges. nm_chains were only
    // backfilled (migration 043) from sessions present in nm_session_nodes, so a
    // heavy historical map — Nick's — can have nodes whose flows predate that table
    // and therefore carry NO chain, leaving them as orphan dots the force-sim flings
    // to the frame (the KING regression). nm_links has stored every REAL intra-session
    // edge since PR#96 (within-chain consecutive pairs + same-session single seam —
    // never a cross-session edge, see nmBridgeSession line ~3022 + migration 041), so
    // unioning it restores the missing edges WITHOUT risking the mass-merge blob.
    // Chain-derived edges win (richer count/chain_ids); nm_links only fills gaps.
    const rawLinks = await sql`SELECT from_node_id, to_node_id, count, last_seen_at
                               FROM nm_links WHERE user_id = ${userId}`;
    // PR#123 B2: only union nm_links to RECONNECT orphan nodes (PR#118's edgeless
    // historical case). nm_links is NOT date-scoped, so when BOTH endpoints already
    // belong to an in-range chain, adding their historical edges re-introduces
    // cross-chain links among the shared/recurring dedup nodes — a single 7-node chain
    // (Nick's interest→…→жар) then renders as an all-to-all "клубок" instead of a
    // sausage. The date-scoped chain already supplies those nodes' linear connectivity,
    // so skip chained↔chained pairs; chained↔orphan and orphan↔orphan still fill gaps.
    const chainedIds = new Set();
    chains.forEach(c => c.node_ids.forEach(id => chainedIds.add(id)));
    rawLinks.forEach(l => {
      const a = String(l.from_node_id), b = String(l.to_node_id);
      if (a === b) return;
      if (!visIds.has(a) || !visIds.has(b)) return;   // an endpoint fell outside the window
      if (chainedIds.has(a) && chainedIds.has(b)) return; // chain is authoritative for these
      const key = a < b ? a + '|' + b : b + '|' + a;
      if (!linkMap[key]) linkMap[key] = { source: a, target: b, count: l.count || 1, chain_ids: [], last_seen_at: l.last_seen_at };
    });
    const links = Object.keys(linkMap).map(k => linkMap[k]);

    // Explicit context choices are recorded against the original Path events.
    // Match their sessions as well as their reused concept IDs in the renderer.
    const explicitLinks = await sql`
      SELECT source.payload->>'nm_node_id' AS source, source.session_id AS source_session,
             target.payload->>'nm_node_id' AS target, target.session_id AS target_session
      FROM journey_links jl
      JOIN journey_events source ON source.id = jl.event_a
      JOIN journey_events target ON target.id = jl.event_b
      WHERE source.user_id = ${userId} AND target.user_id = ${userId}
        AND jl.kind = 'correlation' AND source.payload ? 'nm_node_id' AND target.payload ? 'nm_node_id'
        AND source.payload->>'source' = 'sensation'`;
    res.json({ ok: true, nodes, links, chains, explicit_links: explicitLinks });
  } catch (err) {
    console.error('GET /api/neuromap/v3/graph:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// GET /api/neuromap/chains-by-node/:node_id — every chain a node appears in, most
// recent first, each with its ordered nodes (labels) for the info-panel list (PR#114).
app.get('/api/neuromap/chains-by-node/:node_id', requireAuth, async (req, res) => {
  try {
    const userId = await nmResolveTargetUser(req);
    const nodeId = String(req.params.node_id || '').trim();
    if (!nodeId) return res.status(400).json({ error: 'node id required' });
    const chs = await sql`
      SELECT c.id, c.session_id, c.started_at, c.finished_at, c.source
      FROM nm_chains c JOIN nm_chain_nodes cn ON cn.chain_id = c.id
      WHERE c.user_id = ${userId} AND cn.node_id = ${nodeId}::uuid
      GROUP BY c.id ORDER BY c.started_at DESC`;
    const ids = chs.map(c => c.id);
    let cn = [];
    if (ids.length) {
      cn = await sql`
        SELECT cn.chain_id, cn.position, n.id AS node_id, n.type, n.label, n.valence, n.metadata
        FROM nm_chain_nodes cn JOIN nm_nodes n ON n.id = cn.node_id
        WHERE cn.chain_id = ANY(${ids}::bigint[])
        ORDER BY cn.chain_id, cn.position ASC`;
    }
    const byChain = {};
    cn.forEach(r => { (byChain[r.chain_id] = byChain[r.chain_id] || []).push({
      node_id: String(r.node_id), type: r.type, label: r.label, valence: r.valence, metadata: r.metadata
    }); });
    res.json({ ok: true, chains: chs.map(c => ({
      id: String(c.id), session_id: c.session_id,
      started_at: c.started_at, finished_at: c.finished_at, source: c.source,
      nodes: byChain[c.id] || [], node_ids: (byChain[c.id] || []).map(x => x.node_id)
    })) });
  } catch (err) {
    console.error('GET /api/neuromap/chains-by-node:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// GET /api/neuromap/chain/:chain_id — one chain for the in-panel mini-view: ordered
// nodes + consecutive edges + timestamps (PR#114). Owner-gated (superadmin via the
// chain's own owner check).
app.get('/api/neuromap/chain/:chain_id', requireAuth, async (req, res) => {
  try {
    const chainId = parseInt(req.params.chain_id, 10);
    if (isNaN(chainId)) return res.status(400).json({ error: 'chain id required' });
    const c = await sql`SELECT id, user_id, session_id, started_at, finished_at, source FROM nm_chains WHERE id = ${chainId}`;
    if (!c.length) return res.status(404).json({ error: 'chain not found' });
    // Owner or superadmin/founder may read.
    if (String(c[0].user_id) !== String(req.user.id)) {
      const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
      if (!(caller.length && ['superadmin', 'founder'].includes(caller[0].role))) {
        return res.status(403).json({ error: 'not your chain' });
      }
    }
    const rows = await sql`
      SELECT cn.position, n.id, n.type, n.label, n.valence, n.metadata, n.count
      FROM nm_chain_nodes cn JOIN nm_nodes n ON n.id = cn.node_id
      WHERE cn.chain_id = ${chainId} ORDER BY cn.position ASC`;
    const nodes = rows.map(r => ({
      id: String(r.id), type: r.type, label: r.label, valence: r.valence,
      metadata: r.metadata, count: r.count, position: r.position
    }));
    const edges = [];
    for (let i = 0; i < nodes.length - 1; i++) edges.push({ source: nodes[i].id, target: nodes[i + 1].id });
    res.json({ ok: true, chain: {
      id: String(c[0].id), session_id: c[0].session_id,
      started_at: c[0].started_at, finished_at: c[0].finished_at, source: c[0].source
    }, nodes, edges });
  } catch (err) {
    console.error('GET /api/neuromap/chain:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── NEUROMAP V2: MIGRATE LEGACY DATA ──
// POST /api/neuromap/v2/migrate-legacy
// Reads all neuro_map_entries for the current user, converts chains into nm_nodes + nm_links.
// Idempotent: uses ON CONFLICT upsert so running twice is safe.
app.post('/api/neuromap/v2/migrate-legacy', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;

    // ── IDEMPOTENCY GUARD ──
    // If nm_nodes already has data for this user, migration was already done.
    // Skip entirely to prevent count inflation from repeated calls.
    const existing = await sql`
      SELECT COUNT(*)::int AS cnt FROM nm_nodes WHERE user_id = ${userId}
    `;
    if (existing[0].cnt > 0) {
      return res.json({ ok: true, migrated: 0, message: 'Already migrated — nm_nodes has data, skipping' });
    }

    // Known negative emotions (must match frontend NM_EMOTIONS_NEG)
    const NEG_EMOTIONS = ['тревога','страх','раздражение','злость','вина','стыд','грусть','усталость','апатия','напряжение'];
    function isNeg(e) { return NEG_EMOTIONS.includes((e || '').toLowerCase().trim()); }

    // 1. Read all legacy entries
    const legacyRows = await sql`
      SELECT id, date_key, payload, created_at
      FROM neuro_map_entries
      WHERE user_id = ${userId}
      ORDER BY date_key ASC, created_at ASC
    `;

    if (!legacyRows.length) {
      return res.json({ ok: true, migrated: 0, message: 'No legacy entries to migrate' });
    }

    let totalNodes = 0;
    let totalLinks = 0;

    // Per-entry deduplication to prevent double-counting within one migration run
    const seenNodes = new Set(); // "type|normalizedLabel|valence"
    const seenLinks = new Set(); // "fromId|toId"

    // 2. Process each legacy entry
    for (const row of legacyRows) {
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      const chains = payload.chains || [];
      if (!chains.length) continue;

      const entryDate = row.created_at || new Date().toISOString();
      const seenInEntry = new Set(); // per-entry dedup for count accuracy

      for (const chain of chains) {
        const v2Items = [];

        if (chain.emotion) {
          const neg = isNeg(chain.emotion);
          v2Items.push({
            type: 'emotion',
            label: chain.emotion,
            valence: neg ? 'negative' : 'positive',
            metadata: JSON.stringify({ source: 'legacy_migration' })
          });
        }
        if (chain.area) {
          v2Items.push({
            type: 'area',
            label: chain.area,
            valence: 'neutral',
            // PR#104 (#2): legacy emotion-chain area = life sphere → layer 3 ("Образы")
            metadata: JSON.stringify({ source: 'legacy_migration', area_kind: 'sphere' })
          });
        }
        if (chain.cause) {
          const emValence = chain.emotion ? (isNeg(chain.emotion) ? 'negative' : 'positive') : 'neutral';
          v2Items.push({
            type: 'cause',
            label: chain.cause,
            valence: emValence,
            metadata: JSON.stringify({ source: 'legacy_migration' })
          });
        }
        if (chain.thought) {
          v2Items.push({
            type: 'thought',
            label: chain.thought,
            valence: chain.emotion ? (isNeg(chain.emotion) ? 'negative' : 'positive') : 'neutral',
            metadata: JSON.stringify({ source: 'legacy_migration' })
          });
        }

        if (!v2Items.length) continue;

        // Upsert nodes — only increment count once per entry per unique node
        const nodeIds = [];
        for (const item of v2Items) {
          const normalizedLabel = normalizeLabel(item.label);
          const nodeKey = `${item.type}|${normalizedLabel}|${item.valence}`;
          const shouldIncrement = !seenInEntry.has(nodeKey);
          if (shouldIncrement) seenInEntry.add(nodeKey);

          const rows2 = await sql`
            INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
            VALUES (${userId}, ${item.type}, ${item.label}, ${normalizedLabel}, ${item.valence}, 1, ${entryDate}::timestamptz, ${item.metadata}::jsonb)
            ON CONFLICT (user_id, type, normalized_label, valence)
            DO UPDATE SET
              count = CASE WHEN ${shouldIncrement} THEN nm_nodes.count + 1 ELSE nm_nodes.count END,
              last_seen_at = GREATEST(nm_nodes.last_seen_at, ${entryDate}::timestamptz)
            RETURNING id
          `;
          nodeIds.push(rows2[0].id);
          totalNodes++;
        }

        // Create links between consecutive nodes
        for (let i = 0; i < nodeIds.length - 1; i++) {
          const linkKey = `${nodeIds[i]}|${nodeIds[i+1]}`;
          const shouldIncrementLink = !seenInEntry.has('L:'+linkKey);
          if (shouldIncrementLink) seenInEntry.add('L:'+linkKey);

          await sql`
            INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
            VALUES (${userId}, ${nodeIds[i]}, ${nodeIds[i + 1]}, 1, ${entryDate}::timestamptz)
            ON CONFLICT (user_id, from_node_id, to_node_id)
            DO UPDATE SET
              count = CASE WHEN ${shouldIncrementLink} THEN nm_links.count + 1 ELSE nm_links.count END,
              last_seen_at = GREATEST(nm_links.last_seen_at, ${entryDate}::timestamptz)
            RETURNING id
          `;
          totalLinks++;
        }
      }
    }

    res.json({
      ok: true,
      migrated: legacyRows.length,
      totalNodes,
      totalLinks,
      message: `Migrated ${legacyRows.length} legacy entries → ${totalNodes} node upserts, ${totalLinks} link upserts`
    });
  } catch (err) {
    console.error('POST /api/neuromap/v2/migrate-legacy:', err);
    res.status(500).json({ error: 'Migration failed: ' + err.message });
  }
});

// ── DIARY PERSISTENCE ──
// Save a diary entry
app.post('/api/diary/save', requireAuth, async (req, res) => {
  try {
    const { date_key, text, comment, plus_count, minus_count, time } = req.body;
    if (!date_key || !text) return res.status(400).json({ error: 'date_key and text required' });
    // Journey log (Pack 31.5): a diary note becomes an insight point on the
    // Evolution Path. occurred_at honours the user-chosen date_key (+ time) so a
    // back-dated entry lands on the right day, not "now".
    const occAt = date_key ? (date_key + (time && /^\d{2}:\d{2}/.test(time) ? 'T' + time : 'T12:00')) : null;
    const valence = (plus_count || 0) > (minus_count || 0) ? 'positive'
                  : ((minus_count || 0) > (plus_count || 0) ? 'negative' : 'neutral');
    // PR#99 (Phase 2B): "For: [child]" — a valid dependent_id routes this diary event
    // to the dependent's path only. Skip the parent's diary store so it doesn't show
    // in the parent's own diary list.
    const diaryDepId = await resolveDependentId(req.user.id, req.body && req.body.dependent_id);
    if (diaryDepId) {
      const depJid = await logJourney(req.user.id, 'insight', 'insight', {
        text: String(text).slice(0, 280), comment: comment || '',
        plus_count: plus_count || 0, minus_count: minus_count || 0,
        valence, date_key, dependent: true, source: 'diary'
      }, occAt, diaryDepId);
      return res.json({ ok: true, dependent_id: diaryDepId, journey_id: depJid });
    }
    const rows = await sql`
      INSERT INTO neuro_resource_diary (user_id, date_key, text, comment, plus_count, minus_count, time)
      VALUES (${req.user.id}, ${date_key}, ${text}, ${comment || ''}, ${plus_count || 0}, ${minus_count || 0}, ${time || ''})
      RETURNING id, date_key, created_at
    `;
    const jid = await logJourney(req.user.id, 'insight', 'insight', {
      text: String(text).slice(0, 280), comment: comment || '',
      plus_count: plus_count || 0, minus_count: minus_count || 0,
      valence, date_key, diary_id: rows[0].id, source: 'diary'
    }, occAt);
    res.json({ ok: true, id: rows[0].id, date_key: rows[0].date_key, journey_id: jid });
  } catch (err) {
    console.error('POST /api/diary/save:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Load all diary entries for current user
app.get('/api/diary', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, date_key, text, comment, plus_count, minus_count, time, created_at
      FROM neuro_resource_diary
      WHERE user_id = ${req.user.id}
      ORDER BY date_key ASC, created_at ASC
    `;
    // Reconstruct diaryData format: { 'YYYY-MM-DD': [ {id, text, comment, plusCount, minusCount, time} ] }
    const data = {};
    rows.forEach(r => {
      if (!data[r.date_key]) data[r.date_key] = [];
      data[r.date_key].push({
        id: r.id,
        text: r.text,
        comment: r.comment,
        plusCount: r.plus_count,
        minusCount: r.minus_count,
        time: r.time
      });
    });
    res.json({ ok: true, data, count: rows.length });
  } catch (err) {
    console.error('GET /api/diary:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Delete a diary entry
app.delete('/api/diary/:id', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      DELETE FROM neuro_resource_diary
      WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      RETURNING id
    `;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/diary/:id:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── CALENDAR EVENTS PERSISTENCE ──
// Save a calendar event
app.post('/api/calendar/save', requireAuth, async (req, res) => {
  try {
    const { date_key, time, title, event_type, duration } = req.body;
    if (!date_key || !title) return res.status(400).json({ error: 'date_key and title required' });
    const rows = await sql`
      INSERT INTO calendar_events (user_id, date_key, time, title, event_type, duration)
      VALUES (${req.user.id}, ${date_key}, ${time || ''}, ${title}, ${event_type || ''}, ${duration || ''})
      RETURNING id, date_key, created_at
    `;
    res.json({ ok: true, id: rows[0].id, date_key: rows[0].date_key });
  } catch (err) {
    console.error('POST /api/calendar/save:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Load calendar events (optional month/year filter)
app.get('/api/calendar', requireAuth, async (req, res) => {
  try {
    const { month, year } = req.query;
    let rows;
    if (month && year) {
      // date_key format is 'YYYY-MM-DD', filter by prefix
      const prefix = `${year}-${String(month).padStart(2, '0')}`;
      rows = await sql`
        SELECT id, date_key, time, title, event_type, duration, done, done_at, created_at
        FROM calendar_events
        WHERE user_id = ${req.user.id} AND date_key LIKE ${prefix + '%'}
        ORDER BY date_key ASC, time ASC
      `;
    } else {
      rows = await sql`
        SELECT id, date_key, time, title, event_type, duration, done, done_at, created_at
        FROM calendar_events
        WHERE user_id = ${req.user.id}
        ORDER BY date_key ASC, time ASC
      `;
    }
    // Group by date_key
    const data = {};
    rows.forEach(r => {
      if (!data[r.date_key]) data[r.date_key] = [];
      data[r.date_key].push({
        id: r.id,
        time: r.time,
        title: r.title,
        event_type: r.event_type,
        duration: r.duration,
        done: r.done,
        done_at: r.done_at
      });
    });
    res.json({ ok: true, data, count: rows.length });
  } catch (err) {
    console.error('GET /api/calendar:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Toggle calendar event done
app.patch('/api/calendar/:id/toggle', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      UPDATE calendar_events
      SET done = NOT done, done_at = CASE WHEN done THEN NULL ELSE now() END
      WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      RETURNING id, done
    `;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, id: rows[0].id, done: rows[0].done });
  } catch (err) {
    console.error('PATCH /api/calendar/:id/toggle:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Delete a calendar event
app.delete('/api/calendar/:id', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      DELETE FROM calendar_events
      WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      RETURNING id
    `;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/calendar/:id:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── Unified events: manual calendar/life event (Phase 1) ─────────────────────
// The single write path for a user-created event, straight into the extended
// journey_events (via createEvent → migration-062 columns). Coherent on its own:
// the event lands on the Personal Path immediately (the Path reads journey_events).
// GATED behind EVENTS_UNIFIED so it can never create split-brain state while the
// legacy calendar_events / neuro_resource_diary stores are still authoritative.
// Delete reuses the existing, proven POST /api/me/journey-event/:id/delete cascade.
app.post('/api/events/manual', requireAuth, async (req, res) => {
  if (!eventsUnified(req.user.id)) return res.status(503).json({ error: 'unified events disabled', flag: 'EVENTS_UNIFIED' });
  try {
    const b = req.body || {};
    const title = (b.title || '').toString().trim();
    if (!title) return res.status(400).json({ error: 'title required' });
    const dep = await resolveDependentId(req.user.id, b.dependent_id);
    const durMin = Number.isFinite(+b.duration) ? Math.max(0, Math.trunc(+b.duration)) : null;
    const payload = { label: title };                 // legacy Path renderer reads payload.label
    if (durMin != null) payload.duration = durMin;
    if (b.template_slug) payload.template_slug = String(b.template_slug).slice(0, 40);
    const id = await createEvent({
      user_id: req.user.id,
      kind: (b.kind || 'manual_event').toString().slice(0, 40),
      layer: 'event',                 // rides the generic Path 'event' lane
      source: (b.source || 'calendar').toString().slice(0, 40),
      title,
      notes: b.notes != null ? String(b.notes) : null,
      occurred_at: b.occurred_at || b.date || null,
      valence_plus: b.valence_plus,
      valence_minus: b.valence_minus,
      recurrence_rule: b.recurrence_rule ? String(b.recurrence_rule).slice(0, 300) : null,
      related_user_id: b.related_user_id || null,
      related_dependent_id: b.related_dependent_id || null,
      dependent_id: dep,
      payload,
    });
    if (!id) return res.status(500).json({ error: 'write failed' });
    // Track template usage so GET /api/event-templates can surface "recent". Best-
    // effort — a tracking failure must never fail the event write.
    if (b.template_slug) {
      try {
        const slug = String(b.template_slug).slice(0, 40);
        await sql`INSERT INTO user_template_usage (user_id, template_slug, used_count, last_used_at)
                  VALUES (${req.user.id}, ${slug}, 1, now())
                  ON CONFLICT (user_id, template_slug)
                  DO UPDATE SET used_count = user_template_usage.used_count + 1, last_used_at = now()`;
      } catch (te) { console.warn('template usage:', te.message); }
    }
    res.json({ ok: true, id });
  } catch (err) {
    console.error('POST /api/events/manual:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// GET /api/event-templates — global preset catalog + this user's recent top-5.
// UNGATED (harmless read-only catalog; the actual event write stays gated in
// /api/events/manual). Resilient: pre-migration it returns empty, never 500s.
app.get('/api/event-templates', requireAuth, async (req, res) => {
  const lang = (req.query.lang || 'ru').toString().slice(0, 2);
  const col = lang === 'en' ? 'title_en' : lang === 'es' ? 'title_es' : 'title_ru';
  try {
    const rows = await sql`SELECT slug, title_ru, title_en, title_es, default_kind,
        default_duration, default_valence_plus, default_valence_minus, icon, sort_order
      FROM event_templates WHERE is_active = true ORDER BY sort_order ASC, slug ASC`;
    const catalog = rows.map(r => ({
      slug: r.slug,
      title: r[col] || r.title_ru,
      kind: r.default_kind,
      duration: r.default_duration,
      valence_plus: r.default_valence_plus,
      valence_minus: r.default_valence_minus,
      icon: r.icon,
    }));
    // recent = most-used in the last 30 days, top 5
    let recent = [];
    try {
      const ru = await sql`SELECT template_slug FROM user_template_usage
        WHERE user_id = ${req.user.id} AND last_used_at > now() - interval '30 days'
        ORDER BY used_count DESC, last_used_at DESC LIMIT 5`;
      const bySlug = Object.fromEntries(catalog.map(c => [c.slug, c]));
      recent = ru.map(x => bySlug[x.template_slug]).filter(Boolean);
    } catch (_) { /* usage table optional */ }
    res.json({ catalog, recent });
  } catch (e) {
    // pre-migration063 → tables absent; degrade to empty rather than error.
    res.json({ catalog: [], recent: [], unavailable: true });
  }
});

// POST /api/admin/event-templates — superadmin adds/updates a global template.
app.post('/api/admin/event-templates', requireAuth, async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  try {
    const b = req.body || {};
    const slug = (b.slug || '').toString().trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    if (!slug) return res.status(400).json({ error: 'slug required' });
    const durMin = Number.isFinite(+b.default_duration) ? Math.trunc(+b.default_duration) : null;
    await sql`INSERT INTO event_templates
        (slug, title_ru, title_en, title_es, default_kind, default_duration,
         default_valence_plus, default_valence_minus, icon, sort_order, created_by)
      VALUES (${slug}, ${b.title_ru || b.title || slug}, ${b.title_en || b.title || slug},
         ${b.title_es || b.title || slug}, ${(b.default_kind || 'manual_event').toString().slice(0,40)},
         ${durMin}, ${Math.trunc(+b.default_valence_plus) || 0}, ${Math.trunc(+b.default_valence_minus) || 0},
         ${b.icon || null}, ${Math.trunc(+b.sort_order) || 100}, ${req.user.id})
      ON CONFLICT (slug) DO UPDATE SET
        title_ru=EXCLUDED.title_ru, title_en=EXCLUDED.title_en, title_es=EXCLUDED.title_es,
        default_kind=EXCLUDED.default_kind, default_duration=EXCLUDED.default_duration,
        default_valence_plus=EXCLUDED.default_valence_plus, default_valence_minus=EXCLUDED.default_valence_minus,
        icon=EXCLUDED.icon, sort_order=EXCLUDED.sort_order`;
    res.json({ ok: true, slug });
  } catch (err) {
    console.error('POST /api/admin/event-templates:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── COURSE PROGRESS PERSISTENCE ──
// Save/upsert course progress
app.post('/api/progress/save', requireAuth, async (req, res) => {
  try {
    const { item_type, item_id, status, progress_pct } = req.body;
    if (!item_type || !item_id) return res.status(400).json({ error: 'item_type and item_id required' });
    const completed_at = status === 'completed' ? new Date().toISOString() : null;
    const rows = await sql`
      INSERT INTO course_progress (user_id, item_type, item_id, status, progress_pct, completed_at, updated_at)
      VALUES (${req.user.id}, ${item_type}, ${item_id}, ${status || 'locked'}, ${progress_pct || 0}, ${completed_at}, now())
      ON CONFLICT (user_id, item_type, item_id)
      DO UPDATE SET status = EXCLUDED.status, progress_pct = EXCLUDED.progress_pct,
                    completed_at = EXCLUDED.completed_at, updated_at = now()
      RETURNING id, item_type, item_id, status, progress_pct
    `;
    res.json({ ok: true, progress: rows[0] });
  } catch (err) {
    console.error('POST /api/progress/save:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Load all course progress for current user
app.get('/api/progress', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, item_type, item_id, status, progress_pct, completed_at, updated_at
      FROM course_progress
      WHERE user_id = ${req.user.id}
      ORDER BY item_type, item_id
    `;
    res.json({ ok: true, progress: rows });
  } catch (err) {
    console.error('GET /api/progress:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── ADMIN: Delete user by email (superadmin only) ──
// ── Soft-delete: superadmin marks a user deleted; a cron hard-deletes after 1h,
// during which it can be restored from the Trash. ──
async function requireSuperadmin(req, res) {
  const caller = await sql`SELECT id, role FROM users WHERE id = ${req.user.id}`;
  if (!caller.length || caller[0].role !== 'superadmin') { res.status(403).json({ error: 'Forbidden' }); return null; }
  return caller[0];
}

/** Monad LK tab: superadmin/founder always; others need users.monad_access. */
async function requireMonadAccess(req, res) {
  let caller;
  try {
    caller = await sql`SELECT id, email, role, display_name, monad_human_id, monad_access FROM users WHERE id = ${req.user.id}`;
  } catch (e) {
    // mig070/071 may not be applied yet
    try {
      caller = await sql`SELECT id, email, role, display_name, monad_human_id FROM users WHERE id = ${req.user.id}`;
      if (caller[0]) caller[0].monad_access = false;
    } catch (e2) {
      caller = await sql`SELECT id, email, role, display_name FROM users WHERE id = ${req.user.id}`;
      if (caller[0]) { caller[0].monad_human_id = null; caller[0].monad_access = false; }
    }
  }
  if (!caller.length) {
    res.status(403).json({ error: 'Forbidden' });
    return null;
  }
  const u = caller[0];
  const privileged = ['superadmin', 'founder', 'admin'].includes(u.role);
  if (!privileged && !u.monad_access) {
    res.status(403).json({ error: 'Monad tab access not granted' });
    return null;
  }
  return u;
}
// Cascade hard-delete of one user's data + the row. Best-effort per table so a
// missing table never aborts the whole purge. Used by the cron after 1h.
async function hardDeleteUser(userId) {
  await privateFiles.eraseForOwner(userId);
  const del = async (p) => { try { await p; } catch (e) {} };
  await del(sql`DELETE FROM nm_links WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM nm_nodes WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM neuro_map_entries WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM neuro_resource_diary WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM calendar_events WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM course_progress WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM course_block_progress WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM journey_events WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM team_members WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM external_field_subscriptions WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM external_field_notifications WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM external_signal_events WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM test_results WHERE user_id = ${userId}`);
  await del(sql`DELETE FROM password_resets WHERE user_id = ${userId}`);
  // teams this user owned: hand leadership to the earliest other member, else delete the team
  try {
    const owned = await sql`SELECT id FROM teams WHERE owner_user_id = ${userId}`;
    for (const t of owned) {
      const [next] = await sql`SELECT user_id FROM team_members WHERE team_id = ${t.id} AND user_id <> ${userId} ORDER BY joined_at ASC LIMIT 1`;
      if (next) await sql`UPDATE teams SET owner_user_id = ${next.user_id} WHERE id = ${t.id}`;
      else await sql`DELETE FROM teams WHERE id = ${t.id}`;
    }
  } catch (e) {}
  await sql`DELETE FROM users WHERE id = ${userId}`;
}
// POST /api/admin/users/:id/soft-delete { confirm_email } — superadmin only.
app.post('/api/admin/users/:id/soft-delete', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const targetId = req.params.id;
    if (String(targetId) === String(caller.id)) return res.status(400).json({ error: 'Cannot delete yourself' });
    const [target] = await sql`SELECT id, email, role, deleted_at FROM users WHERE id = ${targetId}`;
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (target.role === 'superadmin') return res.status(400).json({ error: 'Cannot delete another superadmin' });
    const confirm = String((req.body && req.body.confirm_email) || '').trim().toLowerCase();
    if (!confirm || confirm !== String(target.email || '').toLowerCase()) return res.status(400).json({ error: 'Confirmation email does not match' });
    const [u] = await sql`UPDATE users SET deleted_at = now() WHERE id = ${targetId} RETURNING deleted_at`;
    try { await sql`INSERT INTO audit_log (actor_user_id, action, target_user_id, detail) VALUES (${caller.id}, 'user.soft_delete', ${targetId}, ${JSON.stringify({ email: target.email })}::jsonb)`; } catch (e) {}
    res.json({ success: true, deleted_at: u.deleted_at });
  } catch (err) { console.error('soft-delete:', err); res.status(500).json({ error: 'Internal error' }); }
});
// POST /api/admin/cleanup-test-users — superadmin only. Soft-deletes every
// non-superadmin user whose email ends in @test.local (QA throwaways the
// verification harness registers). Idempotent; the 1h cron then hard-deletes.
app.post('/api/admin/cleanup-test-users', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const rows = await sql`UPDATE users SET deleted_at = now()
      WHERE lower(email) LIKE '%@test.local'
        AND role <> 'superadmin'
        AND id <> ${caller.id}
        AND deleted_at IS NULL
      RETURNING id, email`;
    try { await sql`INSERT INTO audit_log (actor_user_id, action, target_user_id, detail) VALUES (${caller.id}, 'user.cleanup_test', NULL, ${JSON.stringify({ count: rows.length, emails: rows.map(r => r.email) })}::jsonb)`; } catch (e) {}
    res.json({ success: true, soft_deleted: rows.length, emails: rows.map(r => r.email) });
  } catch (err) { console.error('cleanup-test-users:', err); res.status(500).json({ error: 'Internal error' }); }
});
// POST /api/admin/users/bulk-delete { user_ids: [] } — superadmin only.
// HARD cascade purge of each selected user (reuses hardDeleteUser — same table
// scope as the 1h-cron hard delete, i.e. a full per-user wipe). No soft-delete /
// grace window: the batch is meant for triaging the hundreds of QA throwaway
// accounts, so it removes rows immediately. Skips self, other superadmins, and
// unknown ids, reporting each so the caller sees exactly what was and wasn't
// purged. Loops one id at a time (never `id = ANY(${arr}::…)` — neon silently
// throws inside try/catch and reports success while deleting nothing).
app.post('/api/admin/users/bulk-delete', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const ids = Array.isArray(req.body && req.body.user_ids) ? req.body.user_ids.map(String) : [];
    if (!ids.length) return res.status(400).json({ error: 'No user_ids provided' });
    if (ids.length > 500) return res.status(400).json({ error: 'Too many ids (max 500 per batch)' });
    const deleted = [];
    const skipped = [];
    for (const id of ids) {
      if (id === String(caller.id)) { skipped.push({ id, reason: 'self' }); continue; }
      const [target] = await sql`SELECT id, email, role FROM users WHERE id = ${id}`;
      if (!target) { skipped.push({ id, reason: 'not_found' }); continue; }
      if (target.role === 'superadmin') { skipped.push({ id, email: target.email, reason: 'superadmin' }); continue; }
      try { await hardDeleteUser(id); deleted.push({ id, email: target.email }); }
      catch (e) { skipped.push({ id, email: target.email, reason: 'error' }); }
    }
    try { await sql`INSERT INTO audit_log (actor_user_id, action, target_user_id, detail) VALUES (${caller.id}, 'user.bulk_hard_delete', NULL, ${JSON.stringify({ deleted: deleted.length, skipped: skipped.length, emails: deleted.map(d => d.email) })}::jsonb)`; } catch (e) {}
    res.json({ success: true, deleted: deleted.length, skipped: skipped.length, deleted_ids: deleted.map(d => d.id), skipped_detail: skipped });
  } catch (err) { console.error('bulk-delete:', err); res.status(500).json({ error: 'Internal error' }); }
});
// POST /api/admin/users/:id/restore — only within the 1h grace window.
app.post('/api/admin/users/:id/restore', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const [target] = await sql`SELECT id, deleted_at FROM users WHERE id = ${req.params.id}`;
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (!target.deleted_at) return res.json({ success: true });   // already active
    if (new Date(target.deleted_at).getTime() < Date.now() - 60 * 60 * 1000) return res.status(410).json({ error: 'Grace window expired' });
    await sql`UPDATE users SET deleted_at = NULL WHERE id = ${req.params.id}`;
    try { await sql`INSERT INTO audit_log (actor_user_id, action, target_user_id) VALUES (${caller.id}, 'user.restore', ${req.params.id})`; } catch (e) {}
    res.json({ success: true });
  } catch (err) { console.error('restore:', err); res.status(500).json({ error: 'Internal error' }); }
});
// GET /api/admin/users/trash — soft-deleted users still in the 1h grace window.
app.get('/api/admin/users/trash', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const rows = await sql`SELECT id, email, display_name, role, deleted_at FROM users
      WHERE deleted_at IS NOT NULL AND deleted_at > now() - interval '1 hour' ORDER BY deleted_at DESC`;
    res.json({ ok: true, users: rows });
  } catch (err) { console.error('trash:', err); res.status(500).json({ error: 'Internal error' }); }
});
// Legacy DELETE /api/admin/user {email} — now performs a SOFT delete (superadmin).
app.delete('/api/admin/user', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const email = String((req.body && req.body.email) || '').toLowerCase().trim();
    if (!email) return res.status(400).json({ error: 'Email required' });
    const [target] = await sql`SELECT id, role FROM users WHERE LOWER(email) = ${email} AND deleted_at IS NULL`;
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (String(target.id) === String(caller.id)) return res.status(400).json({ error: 'Cannot delete yourself' });
    if (target.role === 'superadmin') return res.status(400).json({ error: 'Cannot delete another superadmin' });
    await sql`UPDATE users SET deleted_at = now() WHERE id = ${target.id}`;
    try { await sql`INSERT INTO audit_log (actor_user_id, action, target_user_id, detail) VALUES (${caller.id}, 'user.soft_delete', ${target.id}, ${JSON.stringify({ email })}::jsonb)`; } catch (e) {}
    res.json({ ok: true, soft_deleted: email });
  } catch (err) { console.error('DELETE /api/admin/user:', err); res.status(500).json({ error: 'Internal error' }); }
});

// ── ADMIN: Merge duplicate nodes using vocabulary aliases ──
app.post('/api/neuromap/v2/merge-aliases', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    // Find all nodes for this user
    const nodes = await sql`
      SELECT id, type, label, normalized_label, valence, count
      FROM nm_nodes WHERE user_id = ${userId}
    `;

    let merged = 0;
    // Group by (type, normalizeLabel(label), valence) — find duplicates
    const groups = {};
    for (const n of nodes) {
      const canonical = normalizeLabel(n.label);
      const key = `${n.type}|${canonical}|${n.valence}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push({ ...n, canonical });
    }

    for (const key of Object.keys(groups)) {
      const group = groups[key];
      if (group.length <= 1) continue;

      // Keep the node with the highest count as the canonical one
      group.sort((a, b) => b.count - a.count);
      const keeper = group[0];

      for (let i = 1; i < group.length; i++) {
        const dup = group[i];
        // Re-point links from duplicate to keeper
        await sql`UPDATE nm_links SET from_node_id = ${keeper.id} WHERE from_node_id = ${dup.id} AND user_id = ${userId}`;
        await sql`UPDATE nm_links SET to_node_id = ${keeper.id} WHERE to_node_id = ${dup.id} AND user_id = ${userId}`;
        // Add duplicate's count to keeper
        await sql`UPDATE nm_nodes SET count = count + ${dup.count}, normalized_label = ${keeper.canonical} WHERE id = ${keeper.id}`;
        // Update keeper's label to canonical form
        await sql`UPDATE nm_nodes SET label = ${keeper.canonical} WHERE id = ${keeper.id}`;
        // Delete duplicate node
        await sql`DELETE FROM nm_nodes WHERE id = ${dup.id}`;
        merged++;
      }

      // Clean up any self-referencing links created by merges
      await sql`DELETE FROM nm_links WHERE from_node_id = to_node_id AND user_id = ${userId}`;
      // Merge duplicate links (same from→to)
      const dupeLinks = await sql`
        SELECT from_node_id, to_node_id, array_agg(id) as ids, sum(count) as total
        FROM nm_links WHERE user_id = ${userId}
        GROUP BY from_node_id, to_node_id
        HAVING count(*) > 1
      `;
      for (const dl of dupeLinks) {
        const keepId = dl.ids[0];
        await sql`UPDATE nm_links SET count = ${dl.total} WHERE id = ${keepId}`;
        const removeIds = dl.ids.slice(1);
        if (removeIds.length > 0) {
          await sql`DELETE FROM nm_links WHERE id = ANY(${removeIds})`;
        }
      }
    }

    res.json({ ok: true, merged_nodes: merged });
  } catch (err) {
    console.error('POST /api/neuromap/v2/merge-aliases:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// ── ADMIN: Rebuild graph from source data (superadmin/founder only) ──
// Drops nm_nodes + nm_links for the caller, re-creates from neuro_map_entries + neuro_resource_diary
app.post('/api/admin/rebuild-graph', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    // Allow superadmin/founder to rebuild another user's graph via body.userId or body.email
    let userId = req.user.id;
    if (req.body.userId) {
      userId = req.body.userId;
    } else if (req.body.email) {
      const target = await sql`SELECT id FROM users WHERE email = ${req.body.email}`;
      if (!target.length) return res.status(404).json({ error: 'User not found by email' });
      userId = target[0].id;
    }
    const NEG_EMOTIONS = ['тревога','страх','раздражение','злость','вина','стыд','грусть','усталость','апатия','напряжение',
      'отчаяние','обида','ревность','зависть','растерянность','разочарование','одиночество','беспомощность','скука',
      'тоска','подавленность','паника','агрессия','отвращение','гнев','ярость','печаль','уныние','меланхолия',
      'волнение','беспокойство','нервозность','испуг','боязнь','ужас','бешенство','лень','безразличие','равнодушие',
      'утомление','изнурение','истощение','напряжение','ощущение пустоты'];
    function isNeg(e) { return NEG_EMOTIONS.includes((e || '').toLowerCase().trim()); }

    // Helper: upsert a single node with normalizeLabel
    async function upsertNode(type, label, valence, metadata, entryDate) {
      const nl = normalizeLabel(label);
      const val = valence || 'neutral';
      const meta = metadata ? (typeof metadata === 'string' ? metadata : JSON.stringify(metadata)) : '{}';
      const dt = entryDate || new Date().toISOString();
      const rows = await sql`
        INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
        VALUES (${userId}, ${type}, ${label}, ${nl}, ${val}, 1, ${dt}::timestamptz, ${meta}::jsonb)
        ON CONFLICT (user_id, type, normalized_label, valence)
        DO UPDATE SET
          count = nm_nodes.count + 1,
          last_seen_at = GREATEST(nm_nodes.last_seen_at, ${dt}::timestamptz),
          label = EXCLUDED.label
        RETURNING id
      `;
      return rows[0].id;
    }

    // Helper: upsert a link
    async function upsertLink(fromId, toId, entryDate) {
      const dt = entryDate || new Date().toISOString();
      await sql`
        INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
        VALUES (${userId}, ${fromId}, ${toId}, 1, ${dt}::timestamptz)
        ON CONFLICT (user_id, from_node_id, to_node_id)
        DO UPDATE SET
          count = nm_links.count + 1,
          last_seen_at = GREATEST(nm_links.last_seen_at, ${dt}::timestamptz)
      `;
    }

    // 1. Drop existing graph for this user
    await sql`DELETE FROM nm_links WHERE user_id = ${userId}`;
    await sql`DELETE FROM nm_nodes WHERE user_id = ${userId}`;

    let stats = { legacy_entries: 0, diary_entries: 0, nodes_upserted: 0, links_upserted: 0 };

    // 2. Re-process legacy neuro_map_entries
    const legacyRows = await sql`
      SELECT id, date_key, payload, created_at
      FROM neuro_map_entries WHERE user_id = ${userId}
      ORDER BY date_key ASC, created_at ASC
    `;
    for (const row of legacyRows) {
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      const chains = payload.chains || [];
      const entryDate = row.created_at || new Date().toISOString();
      const seenInEntry = new Set(); // deduplicate nodes within a single entry

      for (const chain of chains) {
        const nodeIds = [];
        if (chain.emotion) {
          const neg = isNeg(chain.emotion);
          const nl = normalizeLabel(chain.emotion);
          const dedupeKey = `emotion|${nl}|${neg ? 'negative' : 'positive'}`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('emotion', chain.emotion, neg ? 'negative' : 'positive', { source: 'legacy' }, entryDate));
          } else {
            // Already counted this node in this entry — just get id
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'emotion' AND normalized_label = ${nl} AND valence = ${neg ? 'negative' : 'positive'}`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        if (chain.area) {
          const nl = normalizeLabel(chain.area);
          const dedupeKey = `area|${nl}|neutral`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('area', chain.area, 'neutral', { source: 'legacy', area_kind: 'sphere' }, entryDate));
          } else {
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'area' AND normalized_label = ${nl} AND valence = 'neutral'`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        if (chain.cause) {
          const emVal = chain.emotion ? (isNeg(chain.emotion) ? 'negative' : 'positive') : 'neutral';
          const nl = normalizeLabel(chain.cause);
          const dedupeKey = `cause|${nl}|${emVal}`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('cause', chain.cause, emVal, { source: 'legacy' }, entryDate));
          } else {
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'cause' AND normalized_label = ${nl} AND valence = ${emVal}`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        if (chain.thought) {
          const emVal = chain.emotion ? (isNeg(chain.emotion) ? 'negative' : 'positive') : 'neutral';
          const nl = normalizeLabel(chain.thought);
          const dedupeKey = `thought|${nl}|${emVal}`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('thought', chain.thought, emVal, { source: 'legacy' }, entryDate));
          } else {
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'thought' AND normalized_label = ${nl} AND valence = ${emVal}`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        for (let i = 0; i < nodeIds.length - 1; i++) {
          await upsertLink(nodeIds[i], nodeIds[i + 1], entryDate);
          stats.links_upserted++;
        }
      }
      stats.legacy_entries++;
    }

    // 3. Re-process diary entries (neuro_resource_diary)
    const diaryRows = await sql`
      SELECT id, text, comment, plus_count, minus_count, created_at
      FROM neuro_resource_diary WHERE user_id = ${userId}
      ORDER BY created_at ASC
    `;
    for (const row of diaryRows) {
      const net = (row.plus_count || 0) - (row.minus_count || 0);
      const valence = net > 0 ? 'positive' : (net < 0 ? 'negative' : 'neutral');
      const entryDate = row.created_at || new Date().toISOString();
      const nodeIds = [];

      // Event node from diary text
      if (row.text) {
        const label = row.text.substring(0, 80);
        nodeIds.push(await upsertNode('event', label, valence, { source: 'diary', plus: row.plus_count || 0, minus: row.minus_count || 0 }, entryDate));
        stats.nodes_upserted++;
      }
      // Thought node from comment
      if (row.comment) {
        const label = row.comment.substring(0, 80);
        nodeIds.push(await upsertNode('thought', label, valence, { source: 'diary' }, entryDate));
        stats.nodes_upserted++;
      }
      for (let i = 0; i < nodeIds.length - 1; i++) {
        await upsertLink(nodeIds[i], nodeIds[i + 1], entryDate);
        stats.links_upserted++;
      }
      stats.diary_entries++;
    }

    // 4. Count final graph
    const finalNodes = await sql`SELECT count(*) as cnt FROM nm_nodes WHERE user_id = ${userId}`;
    const finalLinks = await sql`SELECT count(*) as cnt FROM nm_links WHERE user_id = ${userId}`;

    res.json({
      ok: true,
      stats,
      graph: { nodes: parseInt(finalNodes[0].cnt), links: parseInt(finalLinks[0].cnt) }
    });
  } catch (err) {
    console.error('POST /api/admin/rebuild-graph:', err);
    res.status(500).json({ error: 'Rebuild failed: ' + err.message });
  }
});

// ── SELF-REBUILD: Any authenticated user can rebuild their own graph ──
app.post('/api/neuromap/v2/rebuild-self', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const NEG_EMOTIONS = ['тревога','страх','раздражение','злость','вина','стыд','грусть','усталость','апатия','напряжение',
      'отчаяние','обида','ревность','зависть','растерянность','разочарование','одиночество','беспомощность','скука',
      'тоска','подавленность','паника','агрессия','отвращение','гнев','ярость','печаль','уныние','меланхолия',
      'волнение','беспокойство','нервозность','испуг','боязнь','ужас','бешенство','лень','безразличие','равнодушие',
      'утомление','изнурение','истощение','напряжение','ощущение пустоты'];
    function isNeg(e) { return NEG_EMOTIONS.includes((e || '').toLowerCase().trim()); }

    async function upsertNode(type, label, valence, metadata, entryDate) {
      const nl = normalizeLabel(label);
      const val = valence || 'neutral';
      const meta = metadata ? (typeof metadata === 'string' ? metadata : JSON.stringify(metadata)) : '{}';
      const dt = entryDate || new Date().toISOString();
      const rows = await sql`
        INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
        VALUES (${userId}, ${type}, ${label}, ${nl}, ${val}, 1, ${dt}::timestamptz, ${meta}::jsonb)
        ON CONFLICT (user_id, type, normalized_label, valence)
        DO UPDATE SET
          count = nm_nodes.count + 1,
          last_seen_at = GREATEST(nm_nodes.last_seen_at, ${dt}::timestamptz),
          label = EXCLUDED.label
        RETURNING id
      `;
      return rows[0].id;
    }

    async function upsertLink(fromId, toId, entryDate) {
      const dt = entryDate || new Date().toISOString();
      await sql`
        INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
        VALUES (${userId}, ${fromId}, ${toId}, 1, ${dt}::timestamptz)
        ON CONFLICT (user_id, from_node_id, to_node_id)
        DO UPDATE SET
          count = nm_links.count + 1,
          last_seen_at = GREATEST(nm_links.last_seen_at, ${dt}::timestamptz)
      `;
    }

    // 1. Drop existing graph
    await sql`DELETE FROM nm_links WHERE user_id = ${userId}`;
    await sql`DELETE FROM nm_nodes WHERE user_id = ${userId}`;

    let stats = { legacy_entries: 0, diary_entries: 0, nodes_upserted: 0, links_upserted: 0 };

    // 2. Re-process legacy neuro_map_entries
    const legacyRows = await sql`
      SELECT id, date_key, payload, created_at
      FROM neuro_map_entries WHERE user_id = ${userId}
      ORDER BY date_key ASC, created_at ASC
    `;
    for (const row of legacyRows) {
      const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      const chains = payload.chains || [];
      const entryDate = row.created_at || new Date().toISOString();
      const seenInEntry = new Set();

      for (const chain of chains) {
        const nodeIds = [];
        if (chain.emotion) {
          const neg = isNeg(chain.emotion);
          const nl = normalizeLabel(chain.emotion);
          const dedupeKey = `emotion|${nl}|${neg ? 'negative' : 'positive'}`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('emotion', chain.emotion, neg ? 'negative' : 'positive', { source: 'legacy' }, entryDate));
          } else {
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'emotion' AND normalized_label = ${nl} AND valence = ${neg ? 'negative' : 'positive'}`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        if (chain.area) {
          const nl = normalizeLabel(chain.area);
          const dedupeKey = `area|${nl}|neutral`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('area', chain.area, 'neutral', { source: 'legacy', area_kind: 'sphere' }, entryDate));
          } else {
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'area' AND normalized_label = ${nl} AND valence = 'neutral'`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        if (chain.cause) {
          const emVal = chain.emotion ? (isNeg(chain.emotion) ? 'negative' : 'positive') : 'neutral';
          const nl = normalizeLabel(chain.cause);
          const dedupeKey = `cause|${nl}|${emVal}`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('cause', chain.cause, emVal, { source: 'legacy' }, entryDate));
          } else {
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'cause' AND normalized_label = ${nl} AND valence = ${emVal}`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        if (chain.thought) {
          const emVal = chain.emotion ? (isNeg(chain.emotion) ? 'negative' : 'positive') : 'neutral';
          const nl = normalizeLabel(chain.thought);
          const dedupeKey = `thought|${nl}|${emVal}`;
          if (!seenInEntry.has(dedupeKey)) {
            seenInEntry.add(dedupeKey);
            nodeIds.push(await upsertNode('thought', chain.thought, emVal, { source: 'legacy' }, entryDate));
          } else {
            const existing = await sql`SELECT id FROM nm_nodes WHERE user_id = ${userId} AND type = 'thought' AND normalized_label = ${nl} AND valence = ${emVal}`;
            if (existing.length) nodeIds.push(existing[0].id);
          }
          stats.nodes_upserted++;
        }
        for (let i = 0; i < nodeIds.length - 1; i++) {
          await upsertLink(nodeIds[i], nodeIds[i + 1], entryDate);
          stats.links_upserted++;
        }
      }
      stats.legacy_entries++;
    }

    // 3. Re-process diary entries
    const diaryRows = await sql`
      SELECT id, text, comment, plus_count, minus_count, created_at
      FROM neuro_resource_diary WHERE user_id = ${userId}
      ORDER BY created_at ASC
    `;
    for (const row of diaryRows) {
      const net = (row.plus_count || 0) - (row.minus_count || 0);
      const valence = net > 0 ? 'positive' : (net < 0 ? 'negative' : 'neutral');
      const entryDate = row.created_at || new Date().toISOString();
      const nodeIds = [];
      if (row.text) {
        const label = row.text.substring(0, 80);
        nodeIds.push(await upsertNode('event', label, valence, { source: 'diary', plus: row.plus_count || 0, minus: row.minus_count || 0 }, entryDate));
        stats.nodes_upserted++;
      }
      if (row.comment) {
        const label = row.comment.substring(0, 80);
        nodeIds.push(await upsertNode('thought', label, valence, { source: 'diary' }, entryDate));
        stats.nodes_upserted++;
      }
      for (let i = 0; i < nodeIds.length - 1; i++) {
        await upsertLink(nodeIds[i], nodeIds[i + 1], entryDate);
        stats.links_upserted++;
      }
      stats.diary_entries++;
    }

    // 4. Count final graph
    const finalNodes = await sql`SELECT count(*) as cnt FROM nm_nodes WHERE user_id = ${userId}`;
    const finalLinks = await sql`SELECT count(*) as cnt FROM nm_links WHERE user_id = ${userId}`;

    res.json({
      ok: true,
      stats,
      graph: { nodes: parseInt(finalNodes[0].cnt), links: parseInt(finalLinks[0].cnt) }
    });
  } catch (err) {
    console.error('POST /api/neuromap/v2/rebuild-self:', err);
    res.status(500).json({ error: 'Rebuild failed: ' + err.message });
  }
});

// ── TEST RESULT ENDPOINTS ──

// Save test result (auth required)
app.post('/api/test-result/save', requireAuth, async (req, res) => {
  try {
    const { profile, answers, scores, rehab_flag, rehab_conditions, rehab_other_description } = req.body;
    if (!profile || !answers || !scores) {
      return res.status(400).json({ error: 'profile, answers, and scores required' });
    }
    const userId = req.user.id;
    const conditionsArr = Array.isArray(rehab_conditions) ? rehab_conditions : [];
    await sql`
      INSERT INTO test_results (user_id, profile, answers, scores, rehab_flag, rehab_conditions, rehab_other_description)
      VALUES (${userId}, ${profile}, ${JSON.stringify(answers)}, ${JSON.stringify(scores)}, ${rehab_flag || false}, ${conditionsArr}, ${rehab_other_description || ''})
    `;
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/test-result/save:', err);
    res.status(500).json({ error: 'Save failed: ' + err.message });
  }
});

// Get latest test result (auth required)
app.get('/api/test-result/latest', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const rows = await sql`
      SELECT profile, answers, scores, completed_at
      FROM test_results
      WHERE user_id = ${userId}
      ORDER BY completed_at DESC
      LIMIT 1
    `;
    if (rows.length === 0) {
      return res.json({ ok: true, result: null });
    }
    res.json({ ok: true, result: rows[0] });
  } catch (err) {
    console.error('GET /api/test-result/latest:', err);
    res.status(500).json({ error: 'Fetch failed: ' + err.message });
  }
});

// ── USER STATS (RPG Dashboard) ──

// Load profile stats config
let profileStatsConfig = {};
try {
  const psPath = path.join(__dirname, '..', 'data', 'profile-stats.json');
  profileStatsConfig = JSON.parse(fs.readFileSync(psPath, 'utf8'));
  console.log(`Loaded profile-stats.json with ${Object.keys(profileStatsConfig.profiles || {}).length} profiles`);
} catch (e) {
  console.warn('Could not load profile-stats.json:', e.message);
}

// GET /api/stats/me — current user stats
app.get('/api/stats/me', requireAuth, async (req, res) => {
  try {
    const rows = await sql`SELECT stats, world_model_coherence, updated_at FROM user_stats WHERE user_id = ${req.user.id}`;
    if (rows.length === 0) return res.status(404).json({ error: 'No stats found. Call POST /api/stats/init first.' });
    res.json({ ok: true, stats: rows[0].stats, world_model_coherence: rows[0].world_model_coherence, updated_at: rows[0].updated_at });
  } catch (err) {
    console.error('GET /api/stats/me:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/stats/init — create initial stats from test profile
app.post('/api/stats/init', requireAuth, async (req, res) => {
  try {
    // Check if already exists
    const existing = await sql`SELECT id FROM user_stats WHERE user_id = ${req.user.id}`;
    if (existing.length > 0) return res.json({ ok: true, message: 'Stats already initialized' });

    // Get user's test result to determine profile
    const testRows = await sql`
      SELECT profile FROM test_results
      WHERE user_id = ${req.user.id}
      ORDER BY completed_at DESC LIMIT 1
    `;

    let profileKey = 'STABLE_EXPLORER'; // default
    if (testRows.length > 0 && testRows[0].profile) {
      profileKey = testRows[0].profile;
    }

    // Also check localStorage-based profile from request body
    if (req.body && req.body.profileKey) profileKey = req.body.profileKey;

    if (!Object.keys(profileStatsConfig.profiles || {}).length) return res.status(503).json({ error: 'Profile configuration unavailable' });
    const profile = (profileStatsConfig.profiles || {})[profileKey];
    if (!profile) {
      return res.status(400).json({ error: 'Unknown profile: ' + profileKey });
    }

    await sql`
      INSERT INTO user_stats (user_id, stats, world_model_coherence)
      VALUES (${req.user.id}, ${JSON.stringify(profile.stats)}, ${profile.world_model_coherence})
    `;

    res.json({ ok: true, stats: profile.stats, world_model_coherence: profile.world_model_coherence });
  } catch (err) {
    console.error('POST /api/stats/init:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/stats/:stat — update a single stat (for future leveling)
app.patch('/api/stats/:stat', requireAuth, async (req, res) => {
  try {
    const { stat } = req.params;
    const { value } = req.body;
    if (typeof value !== 'number' || value < 0 || value > 100) {
      return res.status(400).json({ error: 'Value must be 0-100' });
    }
    const rows = await sql`
      UPDATE user_stats
      SET stats = jsonb_set(stats, ${'{' + stat + '}'}, ${JSON.stringify(value)}::jsonb),
          updated_at = NOW()
      WHERE user_id = ${req.user.id}
      RETURNING stats, world_model_coherence
    `;
    if (rows.length === 0) return res.status(404).json({ error: 'No stats found' });
    res.json({ ok: true, stats: rows[0].stats, world_model_coherence: rows[0].world_model_coherence });
  } catch (err) {
    console.error('PATCH /api/stats:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════
// REHABILITATION APPLICATIONS
// ══════════════════════════════════════════

// Simple in-memory rate limiter for rehab applications (3 per day per IP)
const rehabRateMap = new Map();
function rehabRateLimit(req, res, next) {
  const ip = req.headers['x-forwarded-for'] || req.ip || 'unknown';
  const key = ip + ':' + new Date().toISOString().slice(0, 10); // ip:YYYY-MM-DD
  const count = rehabRateMap.get(key) || 0;
  if (count >= 3) {
    return res.status(429).json({ error: 'Too many applications today. Try again tomorrow.' });
  }
  rehabRateMap.set(key, count + 1);
  // Cleanup old keys every 100 requests
  if (rehabRateMap.size > 500) {
    const today = new Date().toISOString().slice(0, 10);
    for (const k of rehabRateMap.keys()) {
      if (!k.endsWith(today)) rehabRateMap.delete(k);
    }
  }
  next();
}

// Optional auth — extracts user_id if token present, but doesn't require it
function optionalAuth(req,res,next) {
  if(!req.headers.authorization)return next();
  return requireAuth(req,res,next);
}

// POST /api/rehab/apply — public (rate-limited), optional auth
app.post('/api/rehab/apply', rehabRateLimit, optionalAuth, async (req, res) => {
  try {
    const { city, phone, age, description, rehab_conditions, rehab_other_description } = req.body || {};
    const contactName = String(req.body?.contact_name || '').trim();
    const contactEmail = String(req.body?.contact_email || '').trim().toLowerCase();
    if (!contactName || contactName.length > 180 || contactEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      return res.status(400).json({ error: 'valid_contact_required' });
    }
    if (![city,phone,description].every(field => typeof field === 'string' && field.trim()) || !age) {
      return res.status(400).json({ error: 'required_fields' });
    }
    const ageNum = parseInt(age, 10);
    if (isNaN(ageNum) || ageNum < 1 || ageNum > 119) {
      return res.status(400).json({ error: 'Invalid age' });
    }
    const conditionsArr = Array.isArray(rehab_conditions) ? rehab_conditions : [];
    const userId = req.user?.sub || req.user?.id || null;

    const rows = await sql`
      INSERT INTO rehab_applications (user_id, contact_name, contact_email, city, phone, age, description, rehab_conditions, rehab_other_description)
      VALUES (${userId}, ${contactName}, ${contactEmail}, ${city.trim()}, ${phone.trim()}, ${ageNum}, ${description.trim()}, ${conditionsArr}, ${(rehab_other_description || '').trim()})
      RETURNING id, created_at
    `;
    res.json({ ok: true, id: rows[0].id, created_at: rows[0].created_at });
  } catch (err) {
    console.error('POST /api/rehab/apply:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/rehab/applications — superadmin/founder only
app.get('/api/admin/rehab/applications', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    res.set('Cache-Control','no-store');
    const { status: filterStatus } = req.query;
    let rows;
    if (filterStatus && filterStatus !== 'all') {
      rows = await sql`
        SELECT ra.*, COALESCE(ra.contact_name,u.display_name) AS user_name, COALESCE(ra.contact_email,u.email) AS user_email
        FROM rehab_applications ra
        LEFT JOIN users u ON ra.user_id = u.id
        WHERE ra.status = ${filterStatus}
        ORDER BY ra.created_at DESC
        LIMIT 200
      `;
    } else {
      rows = await sql`
        SELECT ra.*, COALESCE(ra.contact_name,u.display_name) AS user_name, COALESCE(ra.contact_email,u.email) AS user_email
        FROM rehab_applications ra
        LEFT JOIN users u ON ra.user_id = u.id
        ORDER BY ra.created_at DESC
        LIMIT 200
      `;
    }
    res.json({ ok: true, applications: rows });
  } catch (err) {
    console.error('GET /api/admin/rehab/applications:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/admin/rehab/applications/:id/status — superadmin/founder only
app.patch('/api/admin/rehab/applications/:id/status', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const { id } = req.params;
    const { status: newStatus } = req.body;
    const validStatuses = ['new', 'contacted', 'in_progress', 'accepted', 'declined'];
    if (!validStatuses.includes(newStatus)) {
      return res.status(400).json({ error: 'Invalid status. Valid: ' + validStatuses.join(', ') });
    }
    const rows = await sql`
      UPDATE rehab_applications
      SET status = ${newStatus}, updated_at = now()
      WHERE id = ${parseInt(id, 10)}
      RETURNING *
    `;
    if (!rows.length) return res.status(404).json({ error: 'Application not found' });
    res.json({ ok: true, application: rows[0] });
  } catch (err) {
    console.error('PATCH /api/admin/rehab/applications/:id/status:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── Stripe Checkout: create session ───
const STRIPE_PRODUCTS = {
  lab: {
    name: 'NeuroAttention Lab — Self-Guided Program',
    price: 140000, // $1,400
    currency: 'usd'
  },
  guided: {
    name: 'NeuroAttention Lab — Guided Program',
    price: 400000, // $4,000
    currency: 'usd'
  },
  rehab: {
    name: 'Rehabilitation Program',
    price: 19900, // $199
    currency: 'usd'
  }
};

app.post('/api/checkout/create-session', optionalAuth, async (req, res) => {
  try {
    const { product, tos, privacy, digital, rehab, timestamp, email: guestEmail } = req.body;
    if (!product || !STRIPE_PRODUCTS[product]) {
      return res.status(400).json({ error: 'Invalid product. Use: lab, rehab' });
    }
    if (!tos || !privacy || !digital) {
      return res.status(400).json({ error: 'All consent checkboxes must be accepted' });
    }
    if (product === 'rehab' && !rehab) {
      return res.status(400).json({ error: 'Rehabilitation consent must be accepted' });
    }

    const prod = STRIPE_PRODUCTS[product];
    let userEmail = req.user ? req.user.email : null;
    let userId = req.user ? req.user.id : null;

    // Guest checkout: if no auth, require email and create/find guest user
    if (!req.user && guestEmail) {
      userEmail = guestEmail.trim().toLowerCase();
      // Check if user already exists
      const existing = await sql`SELECT id FROM users WHERE email = ${userEmail} LIMIT 1`;
      if (existing.length > 0) {
        userId = existing[0].id;
      } else {
        // Create guest user with random password
        const bcrypt = require('bcryptjs');
        const randomPass = require('crypto').randomBytes(16).toString('hex');
        const hash = await bcrypt.hash(randomPass, 10);
        const inserted = await sql`INSERT INTO users (email, password_hash, display_name, role) VALUES (${userEmail}, ${hash}, ${'Guest'}, ${'client'}) RETURNING id`;
        userId = inserted[0].id;
      }
    } else if (!req.user && !guestEmail) {
      return res.status(400).json({ error: 'Email is required for guest checkout' });
    }

    // Always log consent to DB
    await sql`INSERT INTO consent_log (
      product, email, user_id,
      consent_tos, consent_privacy, consent_digital, consent_rehab,
      amount_total, currency, payment_status, consent_timestamp
    ) VALUES (
      ${product},
      ${userEmail},
      ${userId},
      ${!!tos},
      ${!!privacy},
      ${!!digital},
      ${product === 'rehab' ? !!rehab : null},
      ${prod.price},
      ${prod.currency},
      ${'pending'},
      ${timestamp || new Date().toISOString()}
    )`;

    // Create real Stripe Checkout session when keys are configured
    if (stripe) {
      const sessionParams = {
        // payment_method_types determined automatically by Stripe Dashboard settings
        // (card, klarna, etc. — enable/disable in Dashboard → Payment methods)
        mode: 'payment',
        line_items: [{
          price_data: {
            currency: prod.currency,
            product_data: { name: prod.name },
            unit_amount: prod.price
          },
          quantity: 1
        }],
        success_url: FRONTEND_URL + '/checkout-success.html?session_id={CHECKOUT_SESSION_ID}&product=' + product,
        cancel_url: FRONTEND_URL + '/checkout-confirm.html?product=' + product,
        metadata: {
          product: product,
          consent_tos: String(!!tos),
          consent_privacy: String(!!privacy),
          consent_digital: String(!!digital),
          consent_rehab: product === 'rehab' ? String(!!rehab) : '',
          consent_timestamp: timestamp || new Date().toISOString(),
          email: userEmail || ''
        },
        allow_promotion_codes: true,
        custom_text: {
          submit: { message: 'By completing this purchase you confirm that you have read and agreed to our Terms of Service and Privacy Policy.' }
        }
      };
      if (userEmail) sessionParams.customer_email = userEmail;
      // Pack 21 round 3: pass user's locale to Stripe so checkout page is in their language
      // Stripe supports: auto, bg, cs, da, de, el, en, en-GB, es, es-419, et, fi, fil, fr, fr-CA, hr, hu, id, it, ja, ko, lt, lv, ms, mt, nb, nl, pl, pt, pt-BR, ro, ru, sk, sl, sv, th, tr, vi, zh, zh-HK, zh-TW
      const userLocale = (req.body && req.body.locale) || (req.headers['accept-language'] || '').split(',')[0].split('-')[0].toLowerCase();
      if (['ru', 'en', 'es'].includes(userLocale)) sessionParams.locale = userLocale;
      const session = await stripe.checkout.sessions.create(sessionParams);
      return res.json({ url: session.url, sessionId: session.id });
    }

    // Stripe keys not configured — consent logged, redirect to info page
    console.log('Stripe not configured, consent logged for product:', product, 'email:', userEmail);
    res.json({ stub: true, redirect_url: FRONTEND_URL + '/payment-coming-soon.html?product=' + product });
  } catch (err) {
    console.error('POST /api/checkout/create-session:', err);
    res.status(500).json({ error: err.message });
  }
});

// Health / Stripe status check
app.get('/api/stripe/status', (req, res) => {
  res.json({
    configured: !!stripe,
    hasSecret: !!STRIPE_SECRET_KEY,
    hasWebhookSecret: !!STRIPE_WEBHOOK_SECRET,
    hasPublishable: !!STRIPE_PUBLISHABLE_KEY
  });
});

// ─── GitHub PAT for practices audio upload (legacy) ───
const GITHUB_PAT = process.env.GITHUB_PAT || '';
const GITHUB_REPO_OWNER = 'tvildanov';
const GITHUB_REPO_NAME = 'neuroattention-site';
const GITHUB_AUDIO_PATH = 'assets/audio/practices';

// ─── Cloudflare R2 (object storage for large media) ───
// R2 is the recommended backend for audio/video/stream recordings because
// GitHub repos start to choke at ~5 GB (warnings) and hard-fail near 100 GB.
// R2 has S3-compatible API, no egress fees, and tiered pricing ($0.015/GB).
//
// Required env vars (set them in Railway):
//   R2_ACCOUNT_ID            Cloudflare account ID (visible in dashboard URL)
//   R2_BUCKET                bucket name, e.g. 'neuroattention-media'
//   R2_ACCESS_KEY_ID         from R2 → Manage API Tokens
//   R2_SECRET_ACCESS_KEY     from the same place
//   R2_PUBLIC_BASE_URL       public URL for the bucket. Either a custom
//                            domain ('https://media.neuroattention.org')
//                            or the dev URL ('https://pub-XXX.r2.dev').
//
// If any of those are missing, storage falls back to GitHub. Existing
// files (already on GitHub Pages) keep working forever — only NEW
// uploads go to R2.
// R2 DUAL-BUCKET (Option A). Two buckets on the SAME account/credentials:
//   • PUBLIC  (R2_BUCKET_PUBLIC)  — course audio, 3D body, media, legal PDFs. Served
//     straight off R2_PUBLIC_BASE_URL (pub-XXX.r2.dev or a custom domain).
//   • MEDICAL (R2_BUCKET_MEDICAL) — PHI. NO public domain; every read goes through a
//     short-lived signed URL. `storage_url` stores the OBJECT KEY, not a public URL.
const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || '';
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || '';
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || '';
const R2_ENDPOINT = (process.env.R2_ENDPOINT || (R2_ACCOUNT_ID ? `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '')).replace(/\/$/, '');
const R2_PUBLIC_BASE_URL = (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/$/, '');
// R2_BUCKET is the legacy single-bucket var; R2_BUCKET_PUBLIC supersedes it.
const R2_BUCKET_PUBLIC = process.env.R2_BUCKET_PUBLIC || process.env.R2_BUCKET || '';
const R2_BUCKET_MEDICAL = process.env.R2_BUCKET_MEDICAL || '';
const R2_BUCKET = R2_BUCKET_PUBLIC; // back-compat alias (older references below)
const r2Configured = !!(R2_ACCOUNT_ID && R2_BUCKET_PUBLIC && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_PUBLIC_BASE_URL);
const r2MedicalConfigured = !!(R2_ACCOUNT_ID && R2_BUCKET_MEDICAL && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY);
let r2Client = null;
if (r2Configured || r2MedicalConfigured) {
  try {
    const { S3Client } = require('@aws-sdk/client-s3');
    r2Client = new S3Client({
      region: 'auto',
      endpoint: R2_ENDPOINT,
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY }
    });
    console.log('R2 storage configured: public=' + (R2_BUCKET_PUBLIC || '(none)') + ' medical=' + (R2_BUCKET_MEDICAL || '(none)'));
  } catch (e) {
    console.warn('R2 SDK not loaded:', e.message);
    r2Client = null;
  }
}

// Public status (admin can inspect)
async function getStorageStatus() {
  async function check(configured, bucket) {
    if (!configured) return 'unconfigured';
    if (!r2Client) return 'unverified';
    try {
      const { HeadBucketCommand } = require('@aws-sdk/client-s3');
      await r2Client.send(new HeadBucketCommand({ Bucket: bucket }), { abortSignal: AbortSignal.timeout(3500) });
      return 'verified';
    } catch (err) {
      return err?.$metadata?.httpStatusCode === 403 ? 'permission_denied' : 'unverified';
    }
  }
  const [publicStatus,medicalStatus] = await Promise.all([check(r2Configured,R2_BUCKET_PUBLIC),check(r2MedicalConfigured,R2_BUCKET_MEDICAL)]);
  return {
    primary: publicStatus === 'verified' ? 'r2' : GITHUB_PAT ? 'github_fallback' : 'unverified',
    r2_configured: r2Configured,
    r2_bucket: R2_BUCKET_PUBLIC || null,
    r2_public_base: R2_PUBLIC_BASE_URL || null,
    r2_endpoint: R2_ENDPOINT || null,
    medical_configured: r2MedicalConfigured,
    buckets: {
      public: publicStatus,
      medical: medicalStatus
    },
    github_configured: !!GITHUB_PAT,
    github_repo: GITHUB_REPO_OWNER + '/' + GITHUB_REPO_NAME
  };
}

// Low-level PUT into a named bucket
async function putR2(bucket, key, buffer, contentType) {
  if (!r2Client) throw new Error('R2 not configured');
  const { PutObjectCommand } = require('@aws-sdk/client-s3');
  await r2Client.send(new PutObjectCommand({
    Bucket: bucket, Key: key.replace(/^\/+/, ''), Body: buffer, ContentType: contentType || 'application/octet-stream'
  }));
}

const privateFiles=require('./services/private-files').install(app,{sql,requireAuth,
  bucket:()=>r2MedicalConfigured&&r2Client?R2_BUCKET_MEDICAL:null,
  put:(key,buffer,mime)=>putR2(R2_BUCKET_MEDICAL,key,buffer,mime),
  remove:(key,bucket)=>{const {DeleteObjectCommand}=require('@aws-sdk/client-s3');return r2Client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));},
  get:(key,range,bucket)=>{const {GetObjectCommand}=require('@aws-sdk/client-s3');return r2Client.send(new GetObjectCommand({Bucket:bucket,Key:key,...(range?{Range:range}:{})}));}
});

// Upload to the PUBLIC bucket — returns public URL on success
async function uploadToR2(key, buffer, contentType) {
  await putR2(R2_BUCKET_PUBLIC, key, buffer, contentType);
  return R2_PUBLIC_BASE_URL + '/' + key.replace(/^\/+/, '');
}

// Sign a GET for a private (medical) object — short-lived
async function signMedicalGet(key, expiresIn) {
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const cmd = new GetObjectCommand({ Bucket: R2_BUCKET_MEDICAL, Key: key.replace(/^\/+/, '') });
  return getSignedUrl(r2Client, cmd, { expiresIn: expiresIn || 900 });
}

// Delete from a named R2 bucket (best-effort)
async function deleteFromR2(key, bucket) {
  if (!r2Client) return;
  try {
    const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
    await r2Client.send(new DeleteObjectCommand({ Bucket: bucket || R2_BUCKET_PUBLIC, Key: key.replace(/^\/+/, '') }));
  } catch (e) { console.warn('R2 delete failed:', e.message); }
}

// Storage abstraction: route a file to R2 (public bucket) if configured, else GitHub.
// kind==='medical' → PRIVATE bucket, returns { key, bucket:'medical', backend:'r2' }
//   (NO public url — reads must be signed). Never falls back to GitHub (would leak PHI).
// otherwise (public) → { url, backend, key, bucket:'public' }. GitHub URLs live forever.
async function storeMediaAsset(key, buffer, contentType, commitMessage, kind) {
  if (kind === 'medical') {
    if (!r2MedicalConfigured || !r2Client) throw new Error('R2 medical bucket not configured');
    await putR2(R2_BUCKET_MEDICAL, key, buffer, contentType);
    return { key: key.replace(/^\/+/, ''), bucket: 'medical', backend: 'r2' };
  }
  if (!r2Client || !r2Configured) throw new Error('Public storage unavailable');
  const url = await uploadToR2(key, buffer, contentType);
  return {url,backend:'r2',key,bucket:'public'};
}

// Delete by URL/key — picks the right backend. Medical rows store a bare KEY
// (medical/…), which matches neither public-host branch → routed to the medical bucket.
async function deleteMediaAsset(url) {
  if (!url) return;
  if (R2_PUBLIC_BASE_URL && url.indexOf(R2_PUBLIC_BASE_URL) === 0) {
    const key = url.slice(R2_PUBLIC_BASE_URL.length + 1);
    await deleteFromR2(key, R2_BUCKET_PUBLIC);
    return 'r2';
  }
  if (url.indexOf('https://neuroattention.org/') === 0) {
    const path = url.replace('https://neuroattention.org/', '');
    try {
      const sha = await githubGetFileSha(path);
      if (sha) await githubDeleteFile(path, sha, '[storage] remove ' + path);
    } catch (e) { console.warn('GitHub delete failed:', e.message); }
    return 'github';
  }
  // Bare object key → medical bucket (PHI stored as key, not URL)
  if (R2_BUCKET_MEDICAL && !/^https?:\/\//i.test(url)) {
    await deleteFromR2(url, R2_BUCKET_MEDICAL);
    return 'r2-medical';
  }
  return 'unknown';
}

// Percent-encode each path segment so non-ASCII chars (Cyrillic, spaces, etc.)
// don't trigger Node's "Request path contains unescaped characters" in https.request
function encodeGitHubPath(filePath) {
  return String(filePath).split('/').map(encodeURIComponent).join('/');
}

// Helper: upload file to GitHub via Contents API
async function githubUploadFile(filePath, contentBase64, commitMessage) {
  if (!GITHUB_PAT) throw new Error('GITHUB_PAT not configured');
  const https = require('https');
  const encodedPath = encodeGitHubPath(filePath);
  const url = `/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/contents/${encodedPath}`;

  // GitHub Contents API requires sha when overwriting an existing file. Fetch
  // it up-front so we never get the "Invalid request. sha wasn't supplied" 422.
  let existingSha = null;
  try { existingSha = await githubGetFileSha(filePath); } catch (_) { existingSha = null; }

  return new Promise((resolve, reject) => {
    const payload = {
      message: commitMessage,
      content: contentBase64,
      branch: 'main'
    };
    if (existingSha) payload.sha = existingSha;
    const body = JSON.stringify(payload);
    const options = {
      hostname: 'api.github.com',
      path: url,
      method: 'PUT',
      headers: {
        'Authorization': `token ${GITHUB_PAT}`,
        'User-Agent': 'NeuroAttention-API',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'Accept': 'application/vnd.github.v3+json'
      }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(`GitHub API ${res.statusCode}: ${parsed.message || data}`));
          }
        } catch(e) { reject(new Error('GitHub API parse error: ' + data.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// Helper: delete file from GitHub via Contents API
async function githubDeleteFile(filePath, sha, commitMessage) {
  if (!GITHUB_PAT) throw new Error('GITHUB_PAT not configured');
  const https = require('https');
  const encodedPath = encodeGitHubPath(filePath);
  const url = `/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/contents/${encodedPath}`;

  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      message: commitMessage,
      sha: sha,
      branch: 'main'
    });
    const options = {
      hostname: 'api.github.com',
      path: url,
      method: 'DELETE',
      headers: {
        'Authorization': `token ${GITHUB_PAT}`,
        'User-Agent': 'NeuroAttention-API',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'Accept': 'application/vnd.github.v3+json'
      }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            reject(new Error(`GitHub API ${res.statusCode}: ${parsed.message || data}`));
          }
        } catch(e) { reject(new Error('GitHub API parse error: ' + data.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// Helper: get file SHA from GitHub (needed for delete)
async function githubGetFileSha(filePath) {
  if (!GITHUB_PAT) throw new Error('GITHUB_PAT not configured');
  const https = require('https');
  const encodedPath = encodeGitHubPath(filePath);
  const url = `/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/contents/${encodedPath}`;

  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.github.com',
      path: url,
      method: 'GET',
      headers: {
        'Authorization': `token ${GITHUB_PAT}`,
        'User-Agent': 'NeuroAttention-API',
        'Accept': 'application/vnd.github.v3+json'
      }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode === 200) {
            resolve(parsed.sha);
          } else if (res.statusCode === 404) {
            resolve(null);
          } else {
            reject(new Error(`GitHub API ${res.statusCode}: ${parsed.message || data}`));
          }
        } catch(e) { reject(new Error('GitHub API parse error')); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// ─── PRACTICES ENDPOINTS ───

// POST /api/admin/practices — upload practice (founder/superadmin only)
// Accepts either:
//   • application/json: { slug, block_id, lang, name, description, duration_seconds,
//                         order_idx, audio_base64 } — audio_base64 is raw base64 (no data: prefix)
//   • multipart/form-data: same fields as form fields + `audio` file part
// Multipart is strongly preferred — iOS Safari fails JSON+base64 over ~25 MB
// with "the string did not match the expected pattern".
app.post('/api/admin/practices', requireAuth, uploadAudio.single('audio'), async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.sub || req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden — founder/superadmin only' });
    }

    const { slug, block_id, lang, name, description, duration_seconds, order_idx, audio_base64 } = req.body;
    // Resolve the audio base64 from either path
    let resolvedB64 = audio_base64;
    if (!resolvedB64 && req.file && req.file.buffer) {
      resolvedB64 = req.file.buffer.toString('base64');
    }
    if (!slug || !block_id || !lang || !name || !resolvedB64) {
      return res.status(400).json({ error: 'Required: slug, block_id, lang, name, audio (multipart) or audio_base64 (json)' });
    }

    // Sanitize slug: transliterate Cyrillic → Latin, then strip to [a-z0-9-] so
    // the file name is safe for both Node's https.request and GitHub Pages URLs.
    function transliterateSlug(s) {
      const map = { 'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya' };
      return String(s).toLowerCase()
        .split('').map(c => map[c] !== undefined ? map[c] : c).join('')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
    }
    const cleanSlug = transliterateSlug(slug);
    if (!cleanSlug) {
      return res.status(400).json({ error: 'Slug must contain at least one Latin/Cyrillic letter or digit' });
    }
    const cleanLang = String(lang).toLowerCase().replace(/[^a-z]/g, '').slice(0, 4) || 'ru';

    // Upload audio to GitHub
    const fileName = `${cleanSlug}-${cleanLang}.mp3`;
    const gitPath = `${GITHUB_AUDIO_PATH}/${fileName}`;
    const commitMsg = `[practices] Add audio: ${fileName}`;

    // Route through storage abstraction (R2 if configured, GitHub fallback)
    const audioBuffer = Buffer.from(resolvedB64, 'base64');
    const stored = await storeMediaAsset(gitPath, audioBuffer, 'audio/mpeg', commitMsg);
    const audioUrl = stored.url;

    // Insert into DB (use cleaned slug/lang so the row matches the uploaded filename).
    // duration_seconds / order_idx arrive as strings via multipart, parseInt safely.
    const durNum = parseInt(duration_seconds, 10) || 0;
    const orderNum = parseInt(order_idx, 10) || 0;
    // Upsert: if a row with the same slug+lang exists, update it instead of failing
    // (matches the GitHub overwrite behaviour above). Fallback to INSERT if no unique constraint.
    let rows;
    try {
      rows = await sql`
        INSERT INTO practices (slug, block_id, lang, name, description, audio_url, duration_seconds, order_idx)
        VALUES (${cleanSlug}, ${block_id}, ${cleanLang}, ${name}, ${description || ''}, ${audioUrl}, ${durNum}, ${orderNum})
        ON CONFLICT (slug, lang) DO UPDATE SET
          block_id = EXCLUDED.block_id,
          name = EXCLUDED.name,
          description = EXCLUDED.description,
          audio_url = EXCLUDED.audio_url,
          duration_seconds = EXCLUDED.duration_seconds,
          order_idx = EXCLUDED.order_idx,
          updated_at = now()
        RETURNING *
      `;
    } catch (upsertErr) {
      // If there's no unique index on (slug, lang), fall back to manual update-or-insert
      const existing = await sql`SELECT id FROM practices WHERE slug = ${cleanSlug} AND lang = ${cleanLang} LIMIT 1`;
      if (existing.length) {
        rows = await sql`UPDATE practices SET
          block_id = ${block_id}, name = ${name}, description = ${description || ''},
          audio_url = ${audioUrl}, duration_seconds = ${durNum}, order_idx = ${orderNum},
          updated_at = now()
          WHERE id = ${existing[0].id} RETURNING *`;
      } else {
        rows = await sql`INSERT INTO practices (slug, block_id, lang, name, description, audio_url, duration_seconds, order_idx)
                         VALUES (${cleanSlug}, ${block_id}, ${cleanLang}, ${name}, ${description || ''}, ${audioUrl}, ${durNum}, ${orderNum}) RETURNING *`;
      }
    }

    res.status(201).json({ ok: true, practice: rows[0] });
  } catch (err) {
    console.error('POST /api/admin/practices:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/practices — list practices (public, filtered by lang and optionally block)
app.get('/api/practices', async (req, res) => {
  try {
    const lang = req.query.lang || 'ru';
    const block = req.query.block;

    let rows;
    if (block) {
      rows = await sql`
        SELECT id, slug, block_id, lang, name, description, audio_url, duration_seconds, order_idx, created_at
        FROM practices
        WHERE lang = ${lang} AND block_id = ${block}
        ORDER BY order_idx ASC, id ASC
      `;
    } else {
      rows = await sql`
        SELECT id, slug, block_id, lang, name, description, audio_url, duration_seconds, order_idx, created_at
        FROM practices
        WHERE lang = ${lang}
        ORDER BY block_id ASC, order_idx ASC, id ASC
      `;
    }

    res.json({ practices: rows });
  } catch (err) {
    console.error('GET /api/practices:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/practices — list all practices across all languages (founder/superadmin)
app.get('/api/admin/practices', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.sub || req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const rows = await sql`
      SELECT id, slug, block_id, lang, name, description, audio_url, duration_seconds, order_idx, created_at
      FROM practices
      ORDER BY block_id ASC, order_idx ASC, lang ASC
    `;

    res.json({ practices: rows });
  } catch (err) {
    console.error('GET /api/admin/practices:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/admin/practices/:id — delete practice (founder/superadmin only)
app.delete('/api/admin/practices/:id', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.sub || req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const practiceId = parseInt(req.params.id);
    const rows = await sql`SELECT * FROM practices WHERE id = ${practiceId}`;
    if (!rows.length) return res.status(404).json({ error: 'Practice not found' });

    const practice = rows[0];

    // Try to delete audio file from GitHub
    try {
      const audioPath = practice.audio_url.replace('https://neuroattention.org/', '');
      const sha = await githubGetFileSha(audioPath);
      if (sha) {
        await githubDeleteFile(audioPath, sha, `[practices] Remove audio: ${path.basename(audioPath)}`);
      }
    } catch (gitErr) {
      console.warn('Could not delete audio from GitHub:', gitErr.message);
      // Continue with DB deletion even if GitHub delete fails
    }

    // Delete from DB
    await sql`DELETE FROM practices WHERE id = ${practiceId}`;

    res.json({ ok: true, deleted: practiceId });
  } catch (err) {
    console.error('DELETE /api/admin/practices/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/admin/practices/:id — edit a practice's metadata
// (name / description / slug / block_id / lang / duration / order; audio
// stays unless you re-upload via the regular POST flow with the same slug).
app.patch('/api/admin/practices/:id', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.sub || req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const practiceId = parseInt(req.params.id, 10);
    const [existing] = await sql`SELECT * FROM practices WHERE id = ${practiceId}`;
    if (!existing) return res.status(404).json({ error: 'Practice not found' });

    const b = req.body || {};
    // Sanitize slug + lang same way as the upload path so the DB stays internally consistent
    function transliterateSlug(s) {
      const map = { 'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya' };
      return String(s).toLowerCase().split('').map(c => map[c] !== undefined ? map[c] : c).join('').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80);
    }
    const cleanSlug = b.slug !== undefined ? (transliterateSlug(b.slug) || existing.slug) : existing.slug;
    const cleanLang = b.lang !== undefined ? (String(b.lang).toLowerCase().replace(/[^a-z]/g,'').slice(0,4) || existing.lang) : existing.lang;
    const durNum = b.duration_seconds !== undefined ? (parseInt(b.duration_seconds, 10) || 0) : existing.duration_seconds;
    const orderNum = b.order_idx !== undefined ? (parseInt(b.order_idx, 10) || 0) : existing.order_idx;

    // If slug or lang changed, rename the audio file on GitHub too so the URL stays in sync
    let newAudioUrl = existing.audio_url;
    if (cleanSlug !== existing.slug || cleanLang !== existing.lang) {
      try {
        const oldPath = existing.audio_url.replace('https://neuroattention.org/', '');
        const newFileName = `${cleanSlug}-${cleanLang}.mp3`;
        const newPath = `assets/audio/practices/${newFileName}`;
        if (oldPath && oldPath !== newPath) {
          const oldSha = await githubGetFileSha(oldPath);
          if (oldSha) {
            // Get the old file's base64 content, write it to the new path, delete the old.
            // Cheaper alternative: just download the raw bytes via HTTPS, then re-upload.
            const https = require('https');
            const rawUrl = `/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/contents/${encodeGitHubPath(oldPath)}`;
            const buf = await new Promise((resolve, reject) => {
              const r = https.request({ hostname: 'api.github.com', path: rawUrl, method: 'GET',
                headers: { 'Authorization': `token ${GITHUB_PAT}`, 'User-Agent': 'NeuroAttention-API', 'Accept': 'application/vnd.github.v3+json' } },
                (res) => { let d=''; res.on('data', c=>d+=c); res.on('end', ()=>{ try { resolve(JSON.parse(d).content || ''); } catch(e){ reject(e); } }); });
              r.on('error', reject); r.end();
            });
            const cleanedB64 = String(buf).replace(/\s+/g, '');
            await githubUploadFile(newPath, cleanedB64, `[practices] Rename ${existing.slug}-${existing.lang} → ${cleanSlug}-${cleanLang}`);
            await githubDeleteFile(oldPath, oldSha, `[practices] Remove old ${existing.slug}-${existing.lang}`);
            newAudioUrl = `https://neuroattention.org/${newPath}`;
          }
        }
      } catch (gitErr) {
        console.warn('Audio rename failed (keeping old URL):', gitErr.message);
      }
    }

    const [updated] = await sql`UPDATE practices SET
      slug = ${cleanSlug},
      block_id = COALESCE(${b.block_id ?? null}, block_id),
      lang = ${cleanLang},
      name = COALESCE(${b.name ?? null}, name),
      description = COALESCE(${b.description ?? null}, description),
      audio_url = ${newAudioUrl},
      duration_seconds = ${durNum},
      order_idx = ${orderNum},
      updated_at = now()
      WHERE id = ${practiceId} RETURNING *`;
    res.json({ ok: true, practice: updated });
  } catch (err) {
    console.error('PATCH /api/admin/practices/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PACK 20: Practice Blocks (composer) ──
// Helper: check if caller has founder/superadmin role
async function callerIsAdmin(req) {
  const id = req.user?.sub || req.user?.id;
  if (!id) return false;
  const r = await sql`SELECT role FROM users WHERE id = ${id}`;
  return r.length && ['superadmin', 'founder'].includes(r[0].role);
}

// XP helper — adds xp event, updates totals, recomputes level
// ── Pack 31.5: Journey event log helpers (Evolution Path real-data wiring) ──
// Every meaningful user action in any instrument should leave a journey_event so
// the Evolution Path reader can render a real, clickable, time-accurate timeline.
// Fault-tolerant by design: a failure here must NEVER break the instrument write
// that called it — we log a warning and return null.
async function logJourney(userId, kind, layer, payload, occurredAt, dependentId, sessionId) {
  try {
    if (!userId || !kind) return null;
    let whenIso = null;
    if (occurredAt) {
      const d = new Date(occurredAt);
      if (!isNaN(d.getTime())) whenIso = d.toISOString();
    }
    // PR#99 (Phase 2B): optional dependent scope. When set, the event is attributed
    // to the child (journey_events.dependent_id) so it lands on the dependent's path
    // instead of the caller's own. NULL keeps the legacy self-attribution.
    const dep = (dependentId != null && !isNaN(parseInt(dependentId, 10))) ? parseInt(dependentId, 10) : null;
    // PR#109 (#3): session_id ties every event of one fill-flow together so the path
    // groups them into a single connected chain instead of scattered points.
    const sid = sessionId ? String(sessionId).slice(0, 80) : null;
    const body = JSON.stringify(payload || {});
    const rows = whenIso
      ? await sql`INSERT INTO journey_events (user_id, kind, layer, payload, occurred_at, dependent_id, session_id)
                  VALUES (${userId}, ${kind}, ${layer || kind}, ${body}::jsonb, ${whenIso}, ${dep}, ${sid}) RETURNING id`
      : await sql`INSERT INTO journey_events (user_id, kind, layer, payload, occurred_at, dependent_id, session_id)
                  VALUES (${userId}, ${kind}, ${layer || kind}, ${body}::jsonb, now(), ${dep}, ${sid}) RETURNING id`;
    return rows[0] ? rows[0].id : null;
  } catch (e) { console.warn('logJourney(' + kind + '):', e.message); return null; }
}

// ── Unified events model — Phase 1 (foundation) ──────────────────────────────
// EVENTS_UNIFIED gates the migration from the 4 parallel event stores
// (neuro_resource_diary, calendar_events, journey_events, nm_*) onto a single
// source of truth: journey_events extended by migration 067. Default OFF so the
// entire refactor is a NO-OP until Nick flips it on Railway. Rollback = unset it.
// (This codebase has no prior env-flag precedent — the established toggle pattern
// is the system_settings DB table via getCollectivePublished(); an env flag is
// used here per the brief because it needs zero DB round-trip on the hot read
// path and flips with a single Railway var. See morning report for the trade-off.)
// EVENTS_UNIFIED_WHITELIST (comma-separated user_ids) gates the rollout AHEAD of
// the global flag: while it is non-empty the feature is ON *only* for the listed
// users (Nick first), and OFF for everyone else EVEN IF EVENTS_UNIFIED=true. When
// the whitelist is cleared, the global EVENTS_UNIFIED flag governs everyone. The
// whitelist branch is evaluated BEFORE the env flag is read (Nick sanity-check #2).
function unifiedWhitelist() {
  return new Set(String(process.env.EVENTS_UNIFIED_WHITELIST || '').split(',').map(s => s.trim()).filter(Boolean));
}
function eventsUnified(userId) {
  const wl = unifiedWhitelist();
  if (wl.size) return !!(userId && wl.has(String(userId)));   // whitelist phase → ONLY listed users
  return process.env.EVENTS_UNIFIED === 'true';               // global phase
}
// "Is the feature live for anyone?" — used by the nightly job's early-return so it
// still runs while the whitelist is the only thing enabling the feature.
function eventsUnifiedActive() {
  return unifiedWhitelist().size > 0 || process.env.EVENTS_UNIFIED === 'true';
}

// createEvent — the single unified write path for the extended journey_events row.
// SUPERSET of logJourney(): it fills the migration-062 columns
// (title/notes/valence_plus/valence_minus/chain_id/practice_id/source/
// recurrence_rule/related_user_id/related_dependent_id) AND — critically — still
// mirrors title/source/valence/text/label into `payload`, because every CURRENT
// reader (the Path, the calendar, hover tooltips) reads `payload->>'title'`,
// `payload->>'source'`, `payload->>'valence'`, etc. Writing only the new columns
// would blank those readers. Dual-writing keeps flag-OFF and mid-migration reads
// identical to today. Fault-tolerant like logJourney: never throws into its caller.
async function createEvent(opts) {
  try {
    const o = opts || {};
    if (!o.user_id || !o.kind) return null;
    // neon's HTTP template only accepts VALUES, not nested sql`` fragments, so we
    // resolve the default timestamp in JS (mirrors logJourney's two-branch trick
    // without needing a second full query).
    let whenIso = new Date().toISOString();
    if (o.occurred_at) { const d = new Date(o.occurred_at); if (!isNaN(d.getTime())) whenIso = d.toISOString(); }
    const dep = (o.dependent_id != null && !isNaN(parseInt(o.dependent_id, 10))) ? parseInt(o.dependent_id, 10) : null;
    const sid = o.session_id ? String(o.session_id).slice(0, 80) : null;
    const vPlus = Number.isFinite(+o.valence_plus) ? Math.trunc(+o.valence_plus) : 0;
    const vMinus = Number.isFinite(+o.valence_minus) ? Math.trunc(+o.valence_minus) : 0;
    const chainId = (o.chain_id != null && !isNaN(parseInt(o.chain_id, 10))) ? parseInt(o.chain_id, 10) : null;
    const practiceId = (o.practice_id != null && !isNaN(parseInt(o.practice_id, 10))) ? parseInt(o.practice_id, 10) : null;
    const relDep = (o.related_dependent_id != null && !isNaN(parseInt(o.related_dependent_id, 10))) ? parseInt(o.related_dependent_id, 10) : null;
    const relUser = (o.related_user_id && /^[0-9a-f-]{36}$/i.test(String(o.related_user_id))) ? String(o.related_user_id) : null;
    // Back-compat: promote the structured fields into payload too, without
    // clobbering caller-supplied payload keys.
    const payload = Object.assign({}, o.payload || {});
    if (o.title != null && payload.title == null) payload.title = o.title;
    if (o.source != null && payload.source == null) payload.source = o.source;
    if (o.notes != null && payload.notes == null) payload.notes = o.notes;
    const body = JSON.stringify(payload);
    // intensity (numeric: magnitude / flare-class / MMI) + metadata (JSONB:
    // CME angle / MMI value / phase / eclipse type) — first-class columns for
    // materialized External-Field events (Nick P6-final). Both nullable.
    const intensity = (o.intensity != null && Number.isFinite(+o.intensity)) ? +o.intensity : null;
    const metaBody = o.metadata != null ? JSON.stringify(o.metadata) : null;
    const rows = await sql`
      INSERT INTO journey_events
        (user_id, kind, layer, payload, occurred_at, dependent_id, session_id,
         title, notes, valence_plus, valence_minus, chain_id, practice_id, source,
         recurrence_rule, related_user_id, related_dependent_id,
         external_event_id, imported_event_id, oauth_provider, intensity, metadata)
      VALUES
        (${o.user_id}, ${o.kind}, ${o.layer || o.kind}, ${body}::jsonb,
         ${whenIso}, ${dep}, ${sid},
         ${o.title || null}, ${o.notes || null}, ${vPlus}, ${vMinus}, ${chainId}, ${practiceId}, ${o.source || null},
         ${o.recurrence_rule || null}, ${relUser}, ${relDep},
         ${o.external_event_id || null}, ${o.imported_event_id || null}, ${o.oauth_provider || null},
         ${intensity}, ${metaBody}::jsonb)
      RETURNING id`;
    return rows[0] ? rows[0].id : null;
  } catch (e) { console.warn('createEvent(' + (opts && opts.kind) + '):', e.message); return null; }
}

// expandRecurrence — turn ONE recurring template event (a birthday) into the
// concrete occurrences that fall inside [fromIso, toIso]. Deliberately NOT the
// full `rrule` npm package: birthdays are the only recurrence we ship in Phase 2
// and they are pure FREQ=YEARLY;BYMONTH=M;BYMONTHDAY=D — a native expander avoids
// a runtime dependency + sandbox install and cannot fail on network. If richer
// rules (weekly/interval/until) are ever needed, swap this for `rrule` behind the
// same signature. Returns an array of ISO timestamps (occurrences), time-of-day
// copied from the template's occurred_at. Leap-day (Feb 29) occurrences are
// emitted only in leap years (iCal semantics), never coerced to Feb 28.
function expandRecurrence(ev, fromIso, toIso) {
  try {
    const rule = ev && ev.recurrence_rule;
    if (!rule) return [];
    const parts = {};
    String(rule).split(';').forEach(kv => { const [k, v] = kv.split('='); if (k) parts[k.trim().toUpperCase()] = (v || '').trim(); });
    if ((parts.FREQ || '').toUpperCase() !== 'YEARLY') return []; // only yearly supported here
    const anchor = new Date(ev.occurred_at);
    if (isNaN(anchor.getTime())) return [];
    const month = parts.BYMONTH ? parseInt(parts.BYMONTH, 10) : (anchor.getUTCMonth() + 1); // 1-12
    const day = parts.BYMONTHDAY ? parseInt(parts.BYMONTHDAY, 10) : anchor.getUTCDate();     // 1-31
    if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) return [];
    const from = new Date(fromIso), to = new Date(toIso);
    if (isNaN(from.getTime()) || isNaN(to.getTime())) return [];
    const hh = anchor.getUTCHours(), mm = anchor.getUTCMinutes();
    const out = [];
    // never emit an occurrence before the template's own first year (a person
    // born in 2021 has no birthday in 2020, even if the view window reaches back).
    const startYear = Math.max(from.getUTCFullYear(), anchor.getUTCFullYear());
    for (let y = startYear; y <= to.getUTCFullYear(); y++) {
      const d = new Date(Date.UTC(y, month - 1, day, hh, mm, 0));
      // reject rolled-over dates (e.g. Feb 29 in a non-leap year becomes Mar 1)
      if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) continue;
      if (d >= from && d <= to) out.push(d.toISOString());
    }
    return out;
  } catch (e) { console.warn('expandRecurrence:', e.message); return []; }
}

// PR#109 (#3): connect this flow's new journey events to any earlier events of the
// SAME session (e.g. the sensation logged just before "Link to Emotion"), so the
// Evolution Path shows ONE connected chain instead of a sensation island sitting
// apart from its emotion chain. Links the earliest new event to the latest prior one.
async function bridgeJourneySession(userId, sessionId, newEventIds) {
  try {
    const ids = (newEventIds || []).filter(Boolean).map(String);
    if (!sessionId || !ids.length) return 0;
    const sid = String(sessionId).slice(0, 80);
    // No array params (neon ANY/ALL cast silently throws — PR#107). Fetch the session's
    // events and pick the latest one that is NOT part of this batch, in JS.
    const rows = await sql`SELECT id FROM journey_events
      WHERE user_id = ${userId} AND session_id = ${sid}
      ORDER BY occurred_at DESC, id DESC`;
    const newSet = new Set(ids);
    const prior = rows.map(r => String(r.id)).find(id => !newSet.has(id));
    if (!prior) return 0;
    await linkJourney(prior, ids[0], 'sequence', 1.0);
    return 1;
  } catch (e) { console.warn('bridgeJourneySession:', e.message); return 0; }
}

// PR#99 (Phase 2B): validate a client-supplied dependent_id belongs to the caller
// (owner-gated, not soft-deleted). Returns the numeric id or null. Used by the
// save endpoints so a parent can log an emotion/sensation/diary entry FOR a child.
async function resolveDependentId(ownerId, raw) {
  if (raw == null || raw === '') return null;
  const id = parseInt(raw, 10);
  if (isNaN(id)) return null;
  try {
    const rows = await sql`SELECT id FROM dependent_profiles
      WHERE id = ${id} AND owner_user_id = ${ownerId} AND deleted_at IS NULL`;
    return rows.length ? id : null;
  } catch (e) { console.warn('resolveDependentId:', e.message); return null; }
}

// Link two journey events (e.g. a sensation bound to the emotion it accompanied,
// or consecutive nodes in a neuromap chain). journey_links has no uniqueness, so
// callers should avoid obvious duplicates; cheap correlations are acceptable.
async function linkJourney(eventA, eventB, kind, weight) {
  try {
    if (!eventA || !eventB || String(eventA) === String(eventB)) return;
    await sql`INSERT INTO journey_links (event_a, event_b, kind, weight)
              VALUES (${eventA}, ${eventB}, ${kind || 'sequence'}, ${weight || 1.0})`;
  } catch (e) { console.warn('linkJourney:', e.message); }
}

// Map a neuromap node type → { kind, layer } for the journey log / Evolution Path.
function nmTypeToJourney(type) {
  switch (type) {
    case 'emotion':  return { kind: 'emotion',   layer: 'emotion' };
    case 'thought':  return { kind: 'thought',   layer: 'thought' };
    case 'area':     return { kind: 'sensation', layer: 'sensation' };
    case 'cause':    return { kind: 'event',     layer: 'event' };
    case 'event':    return { kind: 'event',     layer: 'event' };
    case 'practice': return { kind: 'practice',  layer: 'practice' };
    default:         return { kind: 'event',     layer: 'event' };
  }
}

async function awardXP(userId, amount, source, refId) {
  if (!userId || !amount) return null;
  await sql`INSERT INTO xp_events (user_id, amount, source, source_ref_id) VALUES (${userId}, ${amount}, ${source}, ${refId || null})`;
  // Journey log: every XP award is a point on the xp_gain layer of Evolution Path.
  await logJourney(userId, 'xp_gain', 'xp', { points: amount, reason: source || 'xp', ref_id: refId || null });
  const [t] = await sql`SELECT COALESCE(SUM(amount),0)::int AS total FROM xp_events WHERE user_id = ${userId}`;
  const total = parseInt(t.total) || 0;
  // quadratic levels: Lvl N requires total >= N*N*100. Level = floor(sqrt(total/100)) + 1, cap 50.
  const level = Math.min(50, Math.floor(Math.sqrt(total / 100)) + 1);
  await sql`UPDATE users SET total_xp = ${total}, current_level = ${level} WHERE id = ${userId}`;
  return { total_xp: total, current_level: level, awarded: amount };
}

// Single practice metadata (public)
app.get('/api/practices/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Bad id' });
    const [row] = await sql`SELECT id, slug, block_id, lang, name, description, audio_url, duration_seconds, order_idx, created_at FROM practices WHERE id = ${id}`;
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ practice: row });
  } catch (err) {
    console.error('GET /api/practices/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// List blocks of a practice (public read for users, full read for admins)
app.get('/api/practices/:id/blocks', async (req, res) => {
  try {
    const practiceId = parseInt(req.params.id);
    if (!practiceId) return res.status(400).json({ error: 'Bad practice id' });
    const blocks = await sql`SELECT id, practice_id, order_idx, type, payload, xp_reward FROM practice_blocks WHERE practice_id = ${practiceId} ORDER BY order_idx ASC`;
    res.json({ blocks });
  } catch (err) {
    console.error('GET /api/practices/:id/blocks:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: list blocks (alias)
app.get('/api/admin/practices/:id/blocks', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const practiceId = parseInt(req.params.id);
    const blocks = await sql`SELECT * FROM practice_blocks WHERE practice_id = ${practiceId} ORDER BY order_idx ASC`;
    res.json({ blocks });
  } catch (err) {
    console.error('GET /api/admin/practices/:id/blocks:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: create block
app.post('/api/admin/practices/:id/blocks', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const practiceId = parseInt(req.params.id);
    const { type, payload, xp_reward, order_idx } = req.body || {};
    const validTypes = ['audio_part','text','image','video','link','sensation_entry','comment_prompt','question_choice'];
    if (!validTypes.includes(type)) return res.status(400).json({ error: 'Invalid type' });
    // Default order_idx = max + 1
    let idx = order_idx;
    if (typeof idx !== 'number') {
      const [m] = await sql`SELECT COALESCE(MAX(order_idx), -1) + 1 AS next FROM practice_blocks WHERE practice_id = ${practiceId}`;
      idx = parseInt(m.next) || 0;
    }
    const xp = (typeof xp_reward === 'number') ? xp_reward : ({audio_part:100, sensation_entry:75, comment_prompt:50, question_choice:50, text:25, image:25, video:25, link:25}[type] || 25);
    const [row] = await sql`
      INSERT INTO practice_blocks (practice_id, order_idx, type, payload, xp_reward)
      VALUES (${practiceId}, ${idx}, ${type}, ${JSON.stringify(payload || {})}, ${xp})
      RETURNING *
    `;
    res.json({ block: row });
  } catch (err) {
    console.error('POST /api/admin/practices/:id/blocks:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: update block
app.patch('/api/admin/practices/:id/blocks/:blockId', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const blockId = parseInt(req.params.blockId);
    const { type, payload, xp_reward, order_idx } = req.body || {};
    const cur = await sql`SELECT * FROM practice_blocks WHERE id = ${blockId}`;
    if (!cur.length) return res.status(404).json({ error: 'Block not found' });
    const newType = type || cur[0].type;
    const newPayload = payload !== undefined ? payload : cur[0].payload;
    const newXp = (typeof xp_reward === 'number') ? xp_reward : cur[0].xp_reward;
    const newIdx = (typeof order_idx === 'number') ? order_idx : cur[0].order_idx;
    const [row] = await sql`
      UPDATE practice_blocks
      SET type = ${newType}, payload = ${JSON.stringify(newPayload)}, xp_reward = ${newXp}, order_idx = ${newIdx}, updated_at = now()
      WHERE id = ${blockId} RETURNING *
    `;
    res.json({ block: row });
  } catch (err) {
    console.error('PATCH /api/admin/practices/:id/blocks/:blockId:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: delete block
app.delete('/api/admin/practices/:id/blocks/:blockId', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const blockId = parseInt(req.params.blockId);
    await sql`DELETE FROM practice_blocks WHERE id = ${blockId}`;
    res.json({ ok: true, deleted: blockId });
  } catch (err) {
    console.error('DELETE /api/admin/practices/:id/blocks/:blockId:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: bulk reorder (body: {order: [blockId, blockId, ...]})
app.post('/api/admin/practices/:id/blocks/reorder', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const practiceId = parseInt(req.params.id);
    const { order } = req.body || {};
    if (!Array.isArray(order)) return res.status(400).json({ error: 'order must be array' });
    for (let i = 0; i < order.length; i++) {
      const id = parseInt(order[i]);
      if (!id) continue;
      await sql`UPDATE practice_blocks SET order_idx = ${i}, updated_at = now() WHERE id = ${id} AND practice_id = ${practiceId}`;
    }
    const blocks = await sql`SELECT * FROM practice_blocks WHERE practice_id = ${practiceId} ORDER BY order_idx ASC`;
    res.json({ ok: true, blocks });
  } catch (err) {
    console.error('POST .../reorder:', err);
    res.status(500).json({ error: err.message });
  }
});

// User: complete a block — saves response, awards XP, optionally adds to NeuroMap
app.post('/api/practices/:id/blocks/:blockId/complete', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const practiceId = parseInt(req.params.id);
    const blockId = parseInt(req.params.blockId);
    const { duration_seconds, payload_response } = req.body || {};
    // Load block
    const [blk] = await sql`SELECT * FROM practice_blocks WHERE id = ${blockId} AND practice_id = ${practiceId}`;
    if (!blk) return res.status(404).json({ error: 'Block not found' });
    // Idempotent insert: if already completed, return existing
    const existing = await sql`SELECT id FROM practice_block_completion WHERE user_id = ${userId} AND block_id = ${blockId}`;
    if (existing.length) {
      return res.json({ ok: true, alreadyCompleted: true });
    }
    await sql`
      INSERT INTO practice_block_completion (user_id, block_id, practice_id, duration_seconds, payload_response)
      VALUES (${userId}, ${blockId}, ${practiceId}, ${duration_seconds || null}, ${payload_response ? JSON.stringify(payload_response) : null})
    `;
    // Award XP (also logs an xp_gain journey event inside awardXP)
    const xp = await awardXP(userId, blk.xp_reward || 25, 'block_completion', blockId);

    // Journey log + Step 5: a completed practice becomes (a) a practice point on
    // the Evolution Path and (b) a real "event" node on the user's NeuroMap, so
    // sensations/emotions can later be bound to it as context.
    try {
      const [pr] = await sql`SELECT slug, name FROM practices WHERE id = ${practiceId}`;
      const prName = (pr && pr.name) || (blk.title_ru) || 'Практика';
      const journeyId = await logJourney(userId, 'practice', 'practice', {
        practice_id: practiceId, practice_slug: pr && pr.slug || null, practice_name: prName,
        block_id: blockId, duration: duration_seconds || null,
        completion_at: new Date().toISOString(), source: 'practice'
      }, null);
      // NeuroMap node: type 'event' so it shows on the personal map and is a
      // valid context-binding target for the sensation map.
      const evLabel = 'Практика: ' + prName;
      const normEv = normalizeLabel(evLabel);
      const nmRows = await sql`
        INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
        VALUES (${userId}, 'event', ${evLabel}, ${normEv}, 'positive', 1, now(),
                ${JSON.stringify({ practice_id: practiceId, source: 'practice', journey_id: journeyId })}::jsonb)
        ON CONFLICT (user_id, type, normalized_label, valence)
        DO UPDATE SET count = nm_nodes.count + 1, last_seen_at = now()
        RETURNING id`;
      if (journeyId && nmRows[0]) {
        await sql`UPDATE journey_events SET payload = payload || ${JSON.stringify({ nm_node_id: nmRows[0].id })}::jsonb WHERE id = ${journeyId}`;
      }
    } catch (jpErr) { console.warn('practice journey/nm log:', jpErr.message); }

    res.json({ ok: true, xp });
  } catch (err) {
    console.error('POST .../blocks/:blockId/complete:', err);
    res.status(500).json({ error: err.message });
  }
});

// User: save sensation-path entries to NeuroMap (called from sensation_entry block)
// payload: { sensations: [slug,...], body_locations: [slug,...], comment?: string, practice_block_id?: int }
app.post('/api/neuromap/sensation', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const { sensations = [], body_locations = [], comment, practice_block_id,
            intensity, occurred_at, link_to, session_id: requestedSession } = req.body || {};
    const session_id = String(requestedSession || crypto.randomUUID()).slice(0, 80);
    if (!Array.isArray(sensations) || !Array.isArray(body_locations)) {
      return res.status(400).json({ error: 'sensations and body_locations must be arrays' });
    }
    // Resolve labels
    const sensRows = sensations.length ? await sql`SELECT slug, label_ru FROM vocab_terms WHERE category = 'sensation' AND slug = ANY(${sensations}::text[])` : [];
    const locRows = body_locations.length ? await sql`SELECT slug, label_ru FROM vocab_terms WHERE category = 'body_location' AND slug = ANY(${body_locations}::text[])` : [];
    if (new Set(sensations).size !== sensRows.length) {
      return res.status(400).json({ error: 'unknown_sensation', message: 'Обновите список ощущений и повторите выбор.' });
    }
    sensRows.sort((a, b) => sensations.indexOf(a.slug) - sensations.indexOf(b.slug));
    // PR4 (4.3): accept detailed/custom body-location slugs (e.g. "right_leg__foot")
    // that aren't seeded in vocab_terms. Label comes from the client-sent loc_labels
    // map (the body-part hierarchy lives in the frontend) or a humanized slug.
    const knownLoc = new Set(locRows.map(r => r.slug));
    const locLabels = (req.body && req.body.loc_labels) || {};
    for (const slug of body_locations) {
      if (knownLoc.has(slug)) continue;
      knownLoc.add(slug);
      const lbl = (locLabels && locLabels[slug]) ? String(locLabels[slug]).slice(0, 80)
                : String(slug).replace(/__/g, ' › ').replace(/_/g, ' ');
      locRows.push({ slug, label_ru: lbl });
    }

    locRows.sort((a, b) => body_locations.indexOf(a.slug) - body_locations.indexOf(b.slug));

    // PR#106: Tahir wants a clean slate — NO whole_body fallback, NO orphan
    // sensations ever again. A sensation with no body location is rejected outright
    // so the map only ever holds sensations that glue to a real body part. (Reverses
    // the PR#105 «всё тело» auto-anchor, which Tahir disliked.) Frontends already
    // require a body location; this is the authoritative backstop.
    if (sensRows.length && locRows.length === 0) {
      return res.status(400).json({ error: 'body_part_required',
        message: 'Сохранение ощущения требует выбора части тела' });
    }

    // occurred_at supports back-dating; default to now. date_key follows it.
    let when = occurred_at ? new Date(occurred_at) : new Date();
    if (isNaN(when.getTime())) when = new Date();
    const dateKey = when.toISOString().slice(0, 10);

    // PR#99 (Phase 2B): "For: [child]" — a valid dependent_id routes this sensation
    // to the dependent's path only (one journey_event with dependent_id). Skip the
    // parent's diary record + NeuroMap graph so the child's entry stays scoped.
    const sensDepId = await resolveDependentId(userId, req.body && req.body.dependent_id);
    if (sensDepId) {
      const depJid = await logJourney(userId, 'sensation', 'sensation', {
        sensation_ids: sensRows.map(s => s.slug),
        sensation_labels: sensRows.map(s => s.label_ru),
        body_locations: locRows.map(l => l.label_ru),
        body_location_slugs: locRows.map(l => l.slug),
        intensity: (typeof intensity === 'number' ? intensity : (parseInt(intensity, 10) || null)),
        comment: comment || '', dependent: true, source: 'sensation'
      }, when.toISOString(), sensDepId);
      return res.json({ ok: true, dependent_id: sensDepId, journey_id: depJid,
                        sensations: sensRows.length, locations: locRows.length });
    }

    // Keep the freeform diary record (backward compat with existing recent-list UI)
    const text = `Sensation: ${sensRows.map(s => s.label_ru).join(', ')} @ ${locRows.map(l => l.label_ru).join(', ')}${comment ? ' — ' + comment : ''}`;
    await sql`INSERT INTO neuro_resource_diary (user_id, date_key, text, comment) VALUES (${userId}, ${dateKey}, ${text}, ${comment || ''})`;

    // NeuroMap nodes: body locations as 'area' nodes so they appear on the map.
    const nmNodeIds = [];
    for (const loc of locRows) {
      const norm = normalizeLabel(loc.label_ru);
      const r = await sql`
        INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
        VALUES (${userId}, 'area', ${loc.label_ru}, ${norm}, 'neutral', 1, ${when.toISOString()},
                ${JSON.stringify({ source: 'sensation', slug: loc.slug, area_kind: 'body' })}::jsonb)
        ON CONFLICT (user_id, type, normalized_label, valence)
        DO UPDATE SET count = nm_nodes.count + 1, last_seen_at = ${when.toISOString()},
          metadata = COALESCE(nm_nodes.metadata, '{}'::jsonb) || EXCLUDED.metadata
        RETURNING id`;
      if (r[0]) nmNodeIds.push(r[0].id);
    }

    // PR94 (#10): also create 'sensation'-type nodes for each FELT sensation word
    // (тепло, напряжение…) so the "Ощущения" layer (1) of the standalone NeuroMap
    // actually populates. Previously only body locations were stored (as 'area'),
    // and the sensation words were dropped entirely — so layer 1 was permanently
    // empty and read as "тёмный/невидимый". Link each sensation to the body
    // location(s) where it was felt (sensation ↔ where).
    const sensNodeIds = [];
    for (const s of sensRows) {
      const snorm = normalizeLabel(s.label_ru);
      const sr = await sql`
        INSERT INTO nm_nodes (user_id, type, label, normalized_label, valence, count, last_seen_at, metadata)
        VALUES (${userId}, 'sensation', ${s.label_ru}, ${snorm}, 'neutral', 1, ${when.toISOString()},
                ${JSON.stringify({ source: 'sensation', slug: s.slug })}::jsonb)
        ON CONFLICT (user_id, type, normalized_label, valence)
        DO UPDATE SET count = nm_nodes.count + 1, last_seen_at = ${when.toISOString()},
          metadata = COALESCE(nm_nodes.metadata, '{}'::jsonb) || EXCLUDED.metadata
        RETURNING id`;
      if (sr[0]) sensNodeIds.push(sr[0].id);
    }
    for (const sid of sensNodeIds) {
      for (const aid of nmNodeIds) {
        await sql`INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
                  VALUES (${userId}, ${sid}, ${aid}, 1, ${when.toISOString()})
                  ON CONFLICT (user_id, from_node_id, to_node_id)
                  DO UPDATE SET count = nm_links.count + 1, last_seen_at = ${when.toISOString()}`;
      }
    }

    // Journey log (PR#111 #3): the sensation map used to log ONE combined event with
    // everything mashed into the label ("sensation: мягкость @ позвоночник…"). On the
    // Personal Path that read as a single odd node and (paired with the diary mirror)
    // looked fragmented. Instead emit ONE journey event PER node — body locations as
    // blue 'area' (area_kind:'body') nodes, felt sensations as cyan 'sensation' nodes —
    // and chain them into a single sequence (body → … → sensation → …). All share the
    // session_id so the Path groups them as ONE chain, and the NeuroMap colours match
    // (body=синий, sensation=циан). The "Link to Emotion" bridge then continues the
    // SAME chain (sensation → emotion) via bridgeJourneySession.
    const linkTo = Array.isArray(link_to) ? link_to.filter(Boolean) : [];
    const intensityVal = (typeof intensity === 'number' ? intensity : (parseInt(intensity, 10) || null));
    const flowEventIds = [];
    for (let bi = 0; bi < locRows.length; bi++) {
      const loc = locRows[bi];
      const bid = await logJourney(userId, 'sensation', 'sensation', {
        label: loc.label_ru, nm_type: 'area', area_kind: 'body',
        body_locations: [loc.label_ru], body_location_slugs: [loc.slug],
        nm_node_id: nmNodeIds[bi], valence: 'neutral', source: 'sensation'
      }, when.toISOString(), null, session_id);
      if (bid) flowEventIds.push(bid);
    }
    for (let si = 0; si < sensRows.length; si++) {
      const s = sensRows[si];
      const sid2 = await logJourney(userId, 'sensation', 'sensation', {
        label: s.label_ru, nm_type: 'sensation',
        sensation_ids: [s.slug], sensation_labels: [s.label_ru],
        body_locations: locRows.map(l => l.label_ru),
        intensity: intensityVal, comment: comment || '',
        nm_node_id: sensNodeIds[si], valence: 'neutral', source: 'sensation'
      }, when.toISOString(), null, session_id);
      if (sid2) flowEventIds.push(sid2);
    }
    for (let k = 0; k < flowEventIds.length - 1; k++) {
      await linkJourney(flowEventIds[k], flowEventIds[k + 1], 'sequence', 1.0);
    }
    // The last sensation node is the chain's tail — context bindings + the emotion
    // bridge attach here so "Link to Emotion" continues sensation → emotion.
    const sensationEventId = flowEventIds.length ? flowEventIds[flowEventIds.length - 1] : null;
    // PR#109 (#3): if this sensation continues an existing session, stitch it on.
    await bridgeJourneySession(userId, session_id, flowEventIds);

    // Context binding: connect this sensation to the emotions/events/thoughts/
    // practices the user picked, in both the journey graph and (where possible)
    // the NeuroMap graph (thin ⚭ links between the area node and the target node).
    let linkedCount = 0;
    if (sensationEventId && linkTo.length) {
      const targets = await sql`SELECT id, payload FROM journey_events
                                WHERE user_id = ${userId} AND id = ANY(${linkTo}::bigint[])`;
      for (const tgt of targets) {
        await linkJourney(sensationEventId, tgt.id, 'correlation', 1.0);
        linkedCount++;
        // Mirror onto the NeuroMap graph if both sides have nm nodes
        const tgtNmId = tgt.payload && tgt.payload.nm_node_id;
        if (tgtNmId) {
          for (const areaId of nmNodeIds) {
            await sql`INSERT INTO nm_links (user_id, from_node_id, to_node_id, count, last_seen_at)
                      VALUES (${userId}, ${areaId}, ${tgtNmId}, 1, ${when.toISOString()})
                      ON CONFLICT (user_id, from_node_id, to_node_id)
                      DO UPDATE SET count = nm_links.count + 1, last_seen_at = ${when.toISOString()}`;
          }
        }
      }
    }

    // PR (custom context): free-text context the user typed (not from the
    // candidate list). Persist each as a 'thought' journey event so it binds now
    // and reappears as a candidate next time (deduped by label).
    let customContext = Array.isArray(req.body && req.body.custom_context) ? req.body.custom_context : [];
    customContext = customContext.map(s => String(s == null ? '' : s).trim().slice(0, 120)).filter(Boolean).slice(0, 10);
    if (sensationEventId && customContext.length) {
      for (const text of customContext) {
        const cid = await logJourney(userId, 'thought', 'thought', { label: text, source: 'custom_context' }, when.toISOString());
        if (cid) { await linkJourney(sensationEventId, cid, 'correlation', 1.0); linkedCount++; }
      }
    }

    // PR#96: cross-link bridge — chain these sensation/area nodes onto any other
    // nodes saved in the same cross-link session (e.g. an emotion walkthrough the
    // user is linking from/to).
    const sessionLinked = await nmBridgeSession(userId, session_id, nmNodeIds.concat(sensNodeIds), when.toISOString(), 'sensation');

    res.json({ ok: true, sensations: sensRows.length, locations: locRows.length,
               journey_id: sensationEventId, linked: linkedCount, session_linked: sessionLinked });
  } catch (err) {
    console.error('POST /api/neuromap/sensation:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/neuromap/context-candidates — recent emotions/events/thoughts/practices
// the user can bind a sensation to. Powers the "Связать с контекстом" step in the
// sensation map UI. ?days=7 (default), ?limit=40.
app.get('/api/neuromap/context-candidates', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const days = Math.min(366, Math.max(1, parseInt(req.query.days, 10) || 7));
    // PR (context dedup): default to a tight list of the most recent distinct
    // items (max 30). The same emotion/thought is logged many times — without
    // de-duplication the picker showed dozens of identical chips.
    const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    // One chip per distinct (kind, label): keep the newest occurrence, expose how
    // many times it appeared (freq) so the UI can hint at frequency, order by recency.
    const rows = await sql`
      WITH base AS (
        SELECT id, kind, layer, occurred_at,
               COALESCE(NULLIF(payload->>'label',''), NULLIF(payload->>'practice_name',''),
                        NULLIF(payload->>'title',''), kind) AS lbl,
               COALESCE(payload->>'valence','neutral') AS valence
        FROM journey_events
        WHERE user_id = ${userId}
          AND kind IN ('emotion','event','thought','practice')
          AND occurred_at >= ${since}
      ), ranked AS (
        SELECT *, COUNT(*) OVER (PARTITION BY kind, lbl) AS freq,
               ROW_NUMBER() OVER (PARTITION BY kind, lbl ORDER BY occurred_at DESC) AS rn
        FROM base
      )
      SELECT id, kind, layer, occurred_at, lbl, valence, freq
      FROM ranked WHERE rn = 1
      ORDER BY occurred_at DESC LIMIT ${limit}`;
    // Clean each label so the picker never shows raw slot dumps or mid-word cuts:
    //  · collapse whitespace
    //  · a "Sensation: a, b, c…" dump → just the first sensation type, flagged so
    //    the client can render it as a sensation chip ("🌊 <type> · <date>")
    //  · truncate long free text to a word boundary + ellipsis (never mid-word)
    //  · drop junk (1-char / punctuation-only labels)
    const SENS_RE = /^(?:sensation|ощущени[ея])\s*[:·—–-]\s*(.+)$/i;
    function cleanCtxLabel(raw) {
      let s = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
      let sensation = false;
      const m = s.match(SENS_RE);
      if (m) {
        sensation = true;
        const first = (m[1].split(/[,;·]/)[0] || '').trim();
        s = first || s;
      }
      const LIMIT = 42;
      if (s.length > LIMIT) {
        let cut = s.slice(0, LIMIT);
        const sp = cut.lastIndexOf(' ');
        if (sp >= 20) cut = cut.slice(0, sp);            // back off to last word boundary
        s = cut.replace(/[\s,.;:·—–-]+$/, '') + '…';
      }
      return { label: s, sensation };
    }
    const items = rows.map(r => {
      const c = cleanCtxLabel(r.lbl || r.kind);
      return {
        id: String(r.id), kind: r.kind, layer: r.layer, occurred_at: r.occurred_at,
        label: c.label, sensation: c.sensation,
        valence: r.valence || 'neutral', freq: Number(r.freq) || 1
      };
    }).filter(it => {
      const core = it.label.replace(/[…\s]/g, '');
      return core.length >= 2 && /[\p{L}\p{N}]/u.test(core); // keep only meaningful labels
    });
    res.json({ ok: true, items });
  } catch (err) {
    console.error('GET /api/neuromap/context-candidates:', err);
    res.status(500).json({ error: err.message });
  }
});

// PR#108 (item #4): personal vocabulary. Every custom value a user types into a
// chain step ("Other / Describe…") is saved as a normal nm_node tagged
// metadata.user_added=true, with the valence the user picked. Because nm_nodes
// already dedups per (user_id, type, normalized_label, valence) and increments
// `count`, the node table IS the personal library — no separate vocab table to
// keep in sync. This returns the user's custom terms per chain category so the
// frontend can merge them into future pickers, coloured by valence, busiest first.
app.get('/api/neuromap/user-vocab', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const rows = await sql`
      SELECT type, label, valence, count, last_seen_at
      FROM nm_nodes
      WHERE user_id = ${userId}
        AND type IN ('area','cause','thought','concept')
        AND COALESCE(metadata->>'user_added','') = 'true'
      ORDER BY count DESC, last_seen_at DESC`;
    const out = { area: [], cause: [], thought: [], concept: [] };
    for (const r of rows) {
      const bucket = out[r.type];
      if (bucket) bucket.push({ label: r.label, valence: r.valence || 'neutral', count: r.count || 1 });
    }
    res.json({ ok: true, vocab: out });
  } catch (err) {
    console.error('GET /api/neuromap/user-vocab:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PACK 20: Vocabulary (sensations / body locations / emotions) ──
// Public read by category
app.get('/api/vocab/:category', async (req, res) => {
  try {
    const cat = req.params.category;
    const rows = await sql`SELECT slug, label_ru, label_en, label_es, polarity_strength, icon, order_idx FROM vocab_terms WHERE category = ${cat} AND is_active = true ORDER BY order_idx ASC, label_ru ASC`;
    res.json({ category: cat, terms: rows });
  } catch (err) {
    console.error('GET /api/vocab/:category:', err);
    res.status(500).json({ error: err.message });
  }
});

// PR4 (4.1): authenticated user adds a new sensation/body_location term to the
// shared vocabulary. slug is auto-derived; icon is an optional icon-key resolved
// client-side. Added terms are active and appear in everyone's picker (single
// shared vocab is the existing model); created_by records the author.
app.post('/api/vocab/user', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    let { category, label_ru, label_en, label_es, icon } = req.body || {};
    category = (category === 'body_location') ? 'body_location' : 'sensation';
    label_ru = label_ru ? String(label_ru).trim().slice(0, 80) : '';
    label_en = label_en ? String(label_en).trim().slice(0, 80) : label_ru;
    label_es = label_es ? String(label_es).trim().slice(0, 80) : label_ru;
    icon = icon ? String(icon).trim().slice(0, 40) : null;
    if (!label_ru) return res.status(400).json({ error: 'label_ru required' });
    // slug from a transliteration-ish of the labels + short uniqueness suffix
    const base = (label_en || label_ru).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'custom';
    const suffix = userId.replace(/[^a-z0-9]/gi, '').slice(0, 4).toLowerCase();
    let slug = base + '_u' + suffix;
    const [maxOrder] = await sql`SELECT COALESCE(MAX(order_idx), 0) AS m FROM vocab_terms WHERE category = ${category}`;
    const [row] = await sql`
      INSERT INTO vocab_terms (category, slug, label_ru, label_en, label_es, icon, created_by, order_idx)
      VALUES (${category}, ${slug}, ${label_ru}, ${label_en}, ${label_es}, ${icon}, ${userId}, ${(maxOrder.m || 0) + 1})
      ON CONFLICT (category, slug) DO UPDATE SET label_ru = EXCLUDED.label_ru, label_en = EXCLUDED.label_en, label_es = EXCLUDED.label_es, icon = EXCLUDED.icon, is_active = true, updated_at = now()
      RETURNING slug, label_ru, label_en, label_es, icon, order_idx`;
    res.json({ ok: true, term: row });
  } catch (err) {
    console.error('POST /api/vocab/user:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: list all (or by category)
app.get('/api/admin/vocab', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const cat = req.query.category;
    const rows = cat
      ? await sql`SELECT * FROM vocab_terms WHERE category = ${cat} ORDER BY order_idx ASC, id ASC`
      : await sql`SELECT * FROM vocab_terms ORDER BY category ASC, order_idx ASC, id ASC`;
    res.json({ terms: rows });
  } catch (err) {
    console.error('GET /api/admin/vocab:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/vocab', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const { category, slug, label_ru, label_en, label_es, polarity_strength, order_idx } = req.body || {};
    if (!category || !slug || !label_ru || !label_en || !label_es) {
      return res.status(400).json({ error: 'category, slug, label_ru, label_en, label_es required' });
    }
    const [row] = await sql`
      INSERT INTO vocab_terms (category, slug, label_ru, label_en, label_es, polarity_strength, order_idx)
      VALUES (${category}, ${slug}, ${label_ru}, ${label_en}, ${label_es}, ${polarity_strength || null}, ${order_idx || 0})
      ON CONFLICT (category, slug) DO UPDATE SET label_ru = EXCLUDED.label_ru, label_en = EXCLUDED.label_en, label_es = EXCLUDED.label_es, updated_at = now()
      RETURNING *
    `;
    res.json({ term: row });
  } catch (err) {
    console.error('POST /api/admin/vocab:', err);
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/admin/vocab/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id);
    const { label_ru, label_en, label_es, polarity_strength, order_idx, is_active } = req.body || {};
    const [cur] = await sql`SELECT * FROM vocab_terms WHERE id = ${id}`;
    if (!cur) return res.status(404).json({ error: 'Term not found' });
    const [row] = await sql`
      UPDATE vocab_terms SET
        label_ru = ${label_ru ?? cur.label_ru},
        label_en = ${label_en ?? cur.label_en},
        label_es = ${label_es ?? cur.label_es},
        polarity_strength = ${polarity_strength ?? cur.polarity_strength},
        order_idx = ${order_idx ?? cur.order_idx},
        is_active = ${is_active ?? cur.is_active},
        updated_at = now()
      WHERE id = ${id} RETURNING *
    `;
    res.json({ term: row });
  } catch (err) {
    console.error('PATCH /api/admin/vocab/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/vocab/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id);
    // Soft delete (is_active = false) — preserves referential integrity for past completions
    await sql`UPDATE vocab_terms SET is_active = false, updated_at = now() WHERE id = ${id}`;
    res.json({ ok: true, deactivated: id });
  } catch (err) {
    console.error('DELETE /api/admin/vocab/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PACK 20: User XP & Level ──
app.get('/api/users/me/xp', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const [u] = await sql`SELECT total_xp, current_level FROM users WHERE id = ${userId}`;
    if (!u) return res.status(404).json({ error: 'Not found' });
    const total = parseInt(u.total_xp) || 0;
    const level = parseInt(u.current_level) || 1;
    const nextLevelAt = level * level * 100;
    const prevLevelAt = (level - 1) * (level - 1) * 100;
    res.json({ total_xp: total, current_level: level, next_level_at: nextLevelAt, prev_level_at: prevLevelAt, progress_pct: Math.min(100, Math.round(((total - prevLevelAt) / (nextLevelAt - prevLevelAt)) * 100)) });
  } catch (err) {
    console.error('GET /api/users/me/xp:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PACK 21: Post-purchase flow — list of user's paid programs ──
// Default activation window: 14 days from purchase
const ACTIVATION_DAYS = 14;
app.get('/api/users/me/purchases', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const [u] = await sql`SELECT email FROM users WHERE id = ${userId}`;
    if (!u) return res.status(404).json({ error: 'Not found' });
    const rows = await sql`
      SELECT id, product, payment_status, amount_total, currency, consent_timestamp, stripe_session_id
      FROM consent_log
      WHERE (user_id = ${userId} OR email = ${u.email})
        AND payment_status IN ('paid','completed')
      ORDER BY consent_timestamp DESC
    `;
    const purchases = rows.map(r => {
      const purchasedAt = r.consent_timestamp || new Date();
      const activationDate = new Date(new Date(purchasedAt).getTime() + ACTIVATION_DAYS * 24 * 60 * 60 * 1000);
      const now = Date.now();
      const isActivated = now >= activationDate.getTime();
      const daysLeft = Math.max(0, Math.ceil((activationDate.getTime() - now) / (24 * 60 * 60 * 1000)));
      return {
        id: r.id,
        product: r.product,
        purchased_at: purchasedAt,
        activation_date: activationDate.toISOString(),
        days_until_activation: daysLeft,
        is_activated: isActivated,
        amount_total: r.amount_total,
        currency: r.currency,
        stripe_session_id: r.stripe_session_id
      };
    });
    res.json({ purchases, has_active_purchase: purchases.length > 0 });
  } catch (err) {
    console.error('GET /api/users/me/purchases:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PACK 23: Diagnostic templates & sessions ──
async function callerHasSpecialistAccess(req) {
  const id = req.user?.sub || req.user?.id;
  if (!id) return false;
  const r = await sql`SELECT role FROM users WHERE id = ${id}`;
  return r.length && ['superadmin', 'founder', 'specialist', 'admin'].includes(r[0].role);
}

// List templates: default + caller's own
app.get('/api/admin/diagnostic/templates', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const rows = await sql`
      SELECT t.id, t.name, t.is_default, t.cloned_from, t.owner_user_id, t.created_at, t.updated_at,
             (SELECT COUNT(*) FROM diagnostic_items WHERE template_id = t.id) AS item_count
      FROM diagnostic_templates t
      WHERE t.is_default = true OR t.owner_user_id = ${userId}
      ORDER BY t.is_default DESC, t.updated_at DESC
    `;
    res.json({ templates: rows });
  } catch (err) {
    console.error('GET /api/admin/diagnostic/templates:', err);
    res.status(500).json({ error: err.message });
  }
});

// Get single template with items
app.get('/api/admin/diagnostic/templates/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const id = parseInt(req.params.id);
    const [tpl] = await sql`SELECT * FROM diagnostic_templates WHERE id = ${id} AND (is_default = true OR owner_user_id = ${userId})`;
    if (!tpl) return res.status(404).json({ error: 'Template not found or access denied' });
    const items = await sql`SELECT * FROM diagnostic_items WHERE template_id = ${id} ORDER BY order_idx ASC`;
    res.json({ template: tpl, items });
  } catch (err) {
    console.error('GET diagnostic template:', err);
    res.status(500).json({ error: err.message });
  }
});

// Clone default template into caller's own (so they can customize)
// Create blank template owned by the caller
app.post('/api/admin/diagnostic/templates', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const { name } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name required' });
    const [tpl] = await sql`
      INSERT INTO diagnostic_templates (owner_user_id, name, is_default)
      VALUES (${userId}, ${String(name).trim()}, false)
      RETURNING *
    `;
    res.json({ template: tpl });
  } catch (err) {
    console.error('POST diagnostic blank template:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/diagnostic/templates/clone', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const { from_id, template_id, name } = req.body || {};
    const sourceId = parseInt(from_id || template_id);
    const [src] = await sql`SELECT * FROM diagnostic_templates WHERE id = ${sourceId}`;
    if (!src) return res.status(404).json({ error: 'Source template not found' });
    const [newTpl] = await sql`
      INSERT INTO diagnostic_templates (owner_user_id, name, is_default, cloned_from)
      VALUES (${userId}, ${name || (src.name + ' (моя)')}, false, ${sourceId})
      RETURNING *
    `;
    // Copy items
    const items = await sql`SELECT * FROM diagnostic_items WHERE template_id = ${sourceId} ORDER BY order_idx ASC`;
    for (const it of items) {
      await sql`INSERT INTO diagnostic_items (template_id, order_idx, kind, response_type, label_ru, label_en, label_es, hint_ru, hint_en, hint_es, options, is_required)
                VALUES (${newTpl.id}, ${it.order_idx}, ${it.kind}, ${it.response_type}, ${it.label_ru}, ${it.label_en}, ${it.label_es}, ${it.hint_ru}, ${it.hint_en}, ${it.hint_es}, ${it.options ? JSON.stringify(it.options) : null}, ${it.is_required})`;
    }
    res.json({ template: newTpl, copied_items: items.length });
  } catch (err) {
    console.error('POST diagnostic clone:', err);
    res.status(500).json({ error: err.message });
  }
});

// Update template name
app.patch('/api/admin/diagnostic/templates/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const id = parseInt(req.params.id);
    const [tpl] = await sql`SELECT * FROM diagnostic_templates WHERE id = ${id}`;
    if (!tpl) return res.status(404).json({ error: 'Not found' });
    if (tpl.is_default && tpl.owner_user_id !== userId) {
      const [caller] = await sql`SELECT role FROM users WHERE id = ${userId}`;
      if (caller.role !== 'superadmin' && caller.role !== 'founder') return res.status(403).json({ error: 'Default template can only be edited by founder/superadmin' });
    } else if (tpl.owner_user_id !== userId) {
      return res.status(403).json({ error: 'Not your template' });
    }
    const { name } = req.body || {};
    const [updated] = await sql`UPDATE diagnostic_templates SET name = COALESCE(${name}, name), updated_at = now() WHERE id = ${id} RETURNING *`;
    res.json({ template: updated });
  } catch (err) {
    console.error('PATCH diagnostic template:', err);
    res.status(500).json({ error: err.message });
  }
});

// Delete template (only own, not default)
app.delete('/api/admin/diagnostic/templates/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const id = parseInt(req.params.id);
    const [tpl] = await sql`SELECT * FROM diagnostic_templates WHERE id = ${id}`;
    if (!tpl) return res.status(404).json({ error: 'Not found' });
    if (tpl.is_default) return res.status(400).json({ error: 'Cannot delete default template' });
    if (tpl.owner_user_id !== userId) {
      const [caller] = await sql`SELECT role FROM users WHERE id = ${userId}`;
      if (caller.role !== 'superadmin' && caller.role !== 'founder') return res.status(403).json({ error: 'Not your template' });
    }
    await sql`DELETE FROM diagnostic_templates WHERE id = ${id}`;
    res.json({ ok: true, deleted: id });
  } catch (err) {
    console.error('DELETE diagnostic template:', err);
    res.status(500).json({ error: err.message });
  }
});

// Add item to template
app.post('/api/admin/diagnostic/templates/:id/items', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const tplId = parseInt(req.params.id);
    const [tpl] = await sql`SELECT * FROM diagnostic_templates WHERE id = ${tplId}`;
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (tpl.is_default) {
      const [caller] = await sql`SELECT role FROM users WHERE id = ${userId}`;
      if (caller.role !== 'superadmin' && caller.role !== 'founder') return res.status(403).json({ error: 'Cannot edit default — clone first' });
    } else if (tpl.owner_user_id !== userId) {
      return res.status(403).json({ error: 'Not your template' });
    }
    const { kind = 'question', response_type = 'text', label_ru = '', label_en = '', label_es = '', hint_ru = '', hint_en = '', hint_es = '', options = null, is_required = false } = req.body || {};
    const [maxRow] = await sql`SELECT COALESCE(MAX(order_idx), -1) + 1 AS next FROM diagnostic_items WHERE template_id = ${tplId}`;
    const [row] = await sql`
      INSERT INTO diagnostic_items (template_id, order_idx, kind, response_type, label_ru, label_en, label_es, hint_ru, hint_en, hint_es, options, is_required)
      VALUES (${tplId}, ${parseInt(maxRow.next) || 0}, ${kind}, ${response_type}, ${label_ru}, ${label_en}, ${label_es}, ${hint_ru}, ${hint_en}, ${hint_es}, ${options ? JSON.stringify(options) : null}, ${!!is_required})
      RETURNING *
    `;
    res.json({ item: row });
  } catch (err) {
    console.error('POST diagnostic item:', err);
    res.status(500).json({ error: err.message });
  }
});

// Update item
app.patch('/api/admin/diagnostic/templates/:id/items/:itemId', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const itemId = parseInt(req.params.itemId);
    const [cur] = await sql`SELECT i.*, t.owner_user_id, t.is_default FROM diagnostic_items i JOIN diagnostic_templates t ON t.id = i.template_id WHERE i.id = ${itemId}`;
    if (!cur) return res.status(404).json({ error: 'Not found' });
    const userId = req.user.sub || req.user.id;
    if (cur.is_default) {
      const [caller] = await sql`SELECT role FROM users WHERE id = ${userId}`;
      if (caller.role !== 'superadmin' && caller.role !== 'founder') return res.status(403).json({ error: 'Cannot edit default' });
    } else if (cur.owner_user_id !== userId) return res.status(403).json({ error: 'Not your template' });
    const { kind, response_type, label_ru, label_en, label_es, hint_ru, hint_en, hint_es, options, is_required, order_idx } = req.body || {};
    const [updated] = await sql`UPDATE diagnostic_items SET
      kind = COALESCE(${kind}, kind),
      response_type = COALESCE(${response_type}, response_type),
      label_ru = COALESCE(${label_ru}, label_ru),
      label_en = COALESCE(${label_en}, label_en),
      label_es = COALESCE(${label_es}, label_es),
      hint_ru = COALESCE(${hint_ru}, hint_ru),
      hint_en = COALESCE(${hint_en}, hint_en),
      hint_es = COALESCE(${hint_es}, hint_es),
      options = COALESCE(${options !== undefined ? JSON.stringify(options) : null}::jsonb, options),
      is_required = COALESCE(${is_required}, is_required),
      order_idx = COALESCE(${order_idx}, order_idx)
      WHERE id = ${itemId} RETURNING *`;
    res.json({ item: updated });
  } catch (err) {
    console.error('PATCH diagnostic item:', err);
    res.status(500).json({ error: err.message });
  }
});

// Delete item
app.delete('/api/admin/diagnostic/templates/:id/items/:itemId', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const itemId = parseInt(req.params.itemId);
    const [cur] = await sql`SELECT i.*, t.owner_user_id, t.is_default FROM diagnostic_items i JOIN diagnostic_templates t ON t.id = i.template_id WHERE i.id = ${itemId}`;
    if (!cur) return res.status(404).json({ error: 'Not found' });
    const userId = req.user.sub || req.user.id;
    if (cur.is_default) {
      const [caller] = await sql`SELECT role FROM users WHERE id = ${userId}`;
      if (caller.role !== 'superadmin' && caller.role !== 'founder') return res.status(403).json({ error: 'Cannot edit default' });
    } else if (cur.owner_user_id !== userId) return res.status(403).json({ error: 'Not your template' });
    await sql`DELETE FROM diagnostic_items WHERE id = ${itemId}`;
    res.json({ ok: true, deleted: itemId });
  } catch (err) {
    console.error('DELETE diagnostic item:', err);
    res.status(500).json({ error: err.message });
  }
});

// Reorder items
// Atomic full-replace of all items in a template
app.put('/api/admin/diagnostic/templates/:id/items/replace', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const tplId = parseInt(req.params.id);
    const { items } = req.body || {};
    if (!Array.isArray(items)) return res.status(400).json({ error: 'items array required' });
    const [tpl] = await sql`SELECT * FROM diagnostic_templates WHERE id = ${tplId}`;
    if (!tpl) return res.status(404).json({ error: 'Template not found' });
    if (tpl.is_default) {
      const [caller] = await sql`SELECT role FROM users WHERE id = ${userId}`;
      if (!caller || (caller.role !== 'superadmin' && caller.role !== 'founder')) {
        return res.status(403).json({ error: 'Default template can only be edited by founder/superadmin' });
      }
    } else if (tpl.owner_user_id !== userId) {
      const [caller] = await sql`SELECT role FROM users WHERE id = ${userId}`;
      if (!caller || (caller.role !== 'superadmin' && caller.role !== 'founder')) {
        return res.status(403).json({ error: 'Not your template' });
      }
    }
    await sql`DELETE FROM diagnostic_items WHERE template_id = ${tplId}`;
    let inserted = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {};
      await sql`
        INSERT INTO diagnostic_items
          (template_id, order_idx, kind, response_type, label_ru, label_en, label_es, hint_ru, hint_en, hint_es, options, is_required)
        VALUES
          (${tplId}, ${i}, ${it.kind || 'question'}, ${it.response_type || 'text'},
           ${it.label_ru || ''}, ${it.label_en || ''}, ${it.label_es || ''},
           ${it.hint_ru || ''}, ${it.hint_en || ''}, ${it.hint_es || ''},
           ${it.options ? JSON.stringify(it.options) : null}, ${!!it.is_required})
      `;
      inserted++;
    }
    await sql`UPDATE diagnostic_templates SET updated_at = now() WHERE id = ${tplId}`;
    res.json({ ok: true, replaced: inserted });
  } catch (err) {
    console.error('PUT diagnostic items replace:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/diagnostic/templates/:id/items/reorder', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const tplId = parseInt(req.params.id);
    const { order } = req.body || {};
    if (!Array.isArray(order)) return res.status(400).json({ error: 'order array required' });
    for (let i = 0; i < order.length; i++) {
      const id = parseInt(order[i]);
      if (id) await sql`UPDATE diagnostic_items SET order_idx = ${i} WHERE id = ${id} AND template_id = ${tplId}`;
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('POST diagnostic reorder:', err);
    res.status(500).json({ error: err.message });
  }
});

// Sessions: list / create / save responses
app.get('/api/admin/diagnostic/sessions', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const rows = await sql`
      SELECT s.*, t.name AS template_name, c.email AS client_email_real, c.display_name AS client_name_real
      FROM diagnostic_sessions s
      LEFT JOIN diagnostic_templates t ON t.id = s.template_id
      LEFT JOIN users c ON c.id = s.client_id
      WHERE s.specialist_id = ${userId}
      ORDER BY s.started_at DESC LIMIT 100
    `;
    res.json({ sessions: rows });
  } catch (err) {
    console.error('GET diagnostic sessions:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/diagnostic/sessions', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const { template_id, client_id, client_email, client_name, responses, notes, completed } = req.body || {};
    if (!template_id) return res.status(400).json({ error: 'template_id required' });
    const hasResp = responses !== undefined && responses !== null;
    const completedAt = (completed || hasResp) ? new Date() : null;
    const [row] = await sql`
      INSERT INTO diagnostic_sessions
        (template_id, specialist_id, client_id, client_email, client_name, responses, notes, completed_at)
      VALUES
        (${parseInt(template_id)}, ${userId}, ${client_id || null}, ${client_email || null}, ${client_name || null},
         ${hasResp ? JSON.stringify(responses) : null}::jsonb, ${notes || null}, ${completedAt})
      RETURNING *
    `;
    res.json({ session: row });
  } catch (err) {
    console.error('POST diagnostic session:', err);
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/admin/diagnostic/sessions/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerHasSpecialistAccess(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const id = parseInt(req.params.id);
    const { responses, notes, completed } = req.body || {};
    const [updated] = await sql`UPDATE diagnostic_sessions SET
      responses = COALESCE(${responses !== undefined ? JSON.stringify(responses) : null}::jsonb, responses),
      notes = COALESCE(${notes}, notes),
      completed_at = CASE WHEN ${!!completed} THEN now() ELSE completed_at END
      WHERE id = ${id} AND specialist_id = ${userId} RETURNING *`;
    if (!updated) return res.status(404).json({ error: 'Not found' });
    res.json({ session: updated });
  } catch (err) {
    console.error('PATCH diagnostic session:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════
// ── PACK 24: Course Constructor (courses → blocks → branches) ──
// ══════════════════════════════════════════════════════════════════
async function callerIsAdmin(req) {
  const id = req.user?.sub || req.user?.id;
  if (!id) return false;
  const r = await sql`SELECT role FROM users WHERE id = ${id}`;
  return r.length && ['superadmin', 'founder', 'admin'].includes(r[0].role);
}

// GET /api/admin/courses — list all courses
app.get('/api/admin/courses', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const rows = await sql`
      SELECT c.*, (SELECT COUNT(*) FROM course_blocks WHERE course_id = c.id) AS block_count
      FROM courses c ORDER BY c.order_idx ASC, c.id DESC
    `;
    res.json({ courses: rows });
  } catch (err) { console.error('GET courses:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/admin/courses — create new course
app.post('/api/admin/courses', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const userId = req.user.sub || req.user.id;
    const { slug, name_ru, name_en, name_es, description_ru, description_en, description_es,
            cover_url, program_access, is_published, languages } = req.body || {};
    if (!slug || !String(slug).trim()) return res.status(400).json({ error: 'slug required' });
    // Sanitize slug
    function transliterate(s) {
      const map = { 'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya' };
      return String(s).toLowerCase().split('').map(c => map[c] !== undefined ? map[c] : c).join('').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80);
    }
    const cleanSlug = transliterate(slug);
    if (!cleanSlug) return res.status(400).json({ error: 'slug must contain letters/digits' });
    const accessArr = Array.isArray(program_access) ? program_access : [];
    const langArr = Array.isArray(languages) ? languages.filter(l => ['ru','en','es'].includes(l)) : [];
    const [row] = await sql`
      INSERT INTO courses (slug, name_ru, name_en, name_es, description_ru, description_en, description_es,
                           cover_url, program_access, is_published, languages, created_by)
      VALUES (${cleanSlug}, ${name_ru||''}, ${name_en||''}, ${name_es||''},
              ${description_ru||''}, ${description_en||''}, ${description_es||''},
              ${cover_url||''}, ${accessArr}::text[], ${!!is_published}, ${langArr}::text[], ${userId})
      RETURNING *
    `;
    res.status(201).json({ course: row });
  } catch (err) {
    console.error('POST course:', err);
    if (String(err.message).includes('duplicate')) return res.status(409).json({ error: 'Course with this slug already exists' });
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/courses/:id — get course with blocks
app.get('/api/admin/courses/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id, 10);
    const [course] = await sql`SELECT * FROM courses WHERE id = ${id}`;
    if (!course) return res.status(404).json({ error: 'Not found' });
    const blocks = await sql`SELECT * FROM course_blocks WHERE course_id = ${id} ORDER BY order_idx ASC, id ASC`;
    // #4: resolve practice audio so the admin preview player also plays.
    const practiceIds = [...new Set(blocks
      .filter(b => b.block_type === 'practice' && b.payload && b.payload.practice_id)
      .map(b => parseInt(b.payload.practice_id, 10))
      .filter(n => Number.isFinite(n)))];
    if (practiceIds.length) {
      const prRows = await sql`SELECT id, slug, lang, name, audio_url, duration_seconds FROM practices WHERE id = ANY(${practiceIds})`;
      const prMap = {};
      prRows.forEach(p => { prMap[p.id] = p; });
      blocks.forEach(b => {
        if (b.block_type === 'practice' && b.payload && b.payload.practice_id) {
          const pr = prMap[parseInt(b.payload.practice_id, 10)];
          if (pr) b.payload = Object.assign({}, b.payload, {
            audio_url: pr.audio_url || b.payload.audio_url || '',
            practice_slug: b.payload.practice_slug || pr.slug,
            practice_name: b.payload.practice_name || pr.name,
            practice_lang: b.payload.practice_lang || pr.lang,
            duration_seconds: pr.duration_seconds
          });
        }
      });
    }
    const branches = await sql`SELECT cb.* FROM course_branches cb JOIN course_blocks b ON b.id = cb.block_id WHERE b.course_id = ${id}`;
    res.json({ course, blocks, branches });
  } catch (err) { console.error('GET course:', err); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/courses/:id — update course meta
app.patch('/api/admin/courses/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id, 10);
    const b = req.body || {};
    const [updated] = await sql`UPDATE courses SET
      name_ru = COALESCE(${b.name_ru}, name_ru),
      name_en = COALESCE(${b.name_en}, name_en),
      name_es = COALESCE(${b.name_es}, name_es),
      description_ru = COALESCE(${b.description_ru}, description_ru),
      description_en = COALESCE(${b.description_en}, description_en),
      description_es = COALESCE(${b.description_es}, description_es),
      cover_url = COALESCE(${b.cover_url}, cover_url),
      program_access = COALESCE(${Array.isArray(b.program_access) ? b.program_access : null}::text[], program_access),
      languages = COALESCE(${Array.isArray(b.languages) ? b.languages.filter(l => ['ru','en','es'].includes(l)) : null}::text[], languages),
      is_published = COALESCE(${b.is_published !== undefined ? !!b.is_published : null}, is_published),
      order_idx = COALESCE(${b.order_idx !== undefined ? parseInt(b.order_idx,10) : null}, order_idx),
      updated_at = now()
      WHERE id = ${id} RETURNING *`;
    if (!updated) return res.status(404).json({ error: 'Not found' });
    res.json({ course: updated });
  } catch (err) { console.error('PATCH course:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/admin/courses/:id — delete course (cascades blocks, branches)
app.delete('/api/admin/courses/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id, 10);
    await sql`DELETE FROM courses WHERE id = ${id}`;
    res.json({ ok: true, deleted: id });
  } catch (err) { console.error('DELETE course:', err); res.status(500).json({ error: err.message }); }
});

// ── Course blocks CRUD ──

// POST /api/admin/courses/:id/blocks — append a new block
app.post('/api/admin/courses/:id/blocks', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const courseId = parseInt(req.params.id, 10);
    const { block_type, title_ru, title_en, title_es, payload, points, parent_block_id, tool_kind, tool_config } = req.body || {};
    if (!block_type) return res.status(400).json({ error: 'block_type required' });
    // order_idx scope: next-after-max within the SAME parent_block_id (or top-level if null)
    const parent = parent_block_id ? parseInt(parent_block_id, 10) : null;
    const maxRows = parent
      ? await sql`SELECT COALESCE(MAX(order_idx), -1) AS max_idx FROM course_blocks WHERE course_id = ${courseId} AND parent_block_id = ${parent}`
      : await sql`SELECT COALESCE(MAX(order_idx), -1) AS max_idx FROM course_blocks WHERE course_id = ${courseId} AND parent_block_id IS NULL`;
    const nextIdx = (maxRows[0]?.max_idx ?? -1) + 1;
    const [row] = await sql`
      INSERT INTO course_blocks (course_id, order_idx, block_type, title_ru, title_en, title_es, payload, points, parent_block_id, tool_kind, tool_config)
      VALUES (${courseId}, ${nextIdx}, ${block_type}, ${title_ru||''}, ${title_en||''}, ${title_es||''},
              ${JSON.stringify(payload || {})}::jsonb, ${parseInt(points, 10) || 0}, ${parent},
              ${tool_kind || null}, ${JSON.stringify(tool_config || {})}::jsonb)
      RETURNING *
    `;
    res.status(201).json({ block: row });
  } catch (err) { console.error('POST block:', err); res.status(500).json({ error: err.message }); }
});

// PATCH /api/admin/courses/:cid/blocks/:bid — edit block
app.patch('/api/admin/courses/:cid/blocks/:bid', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const bid = parseInt(req.params.bid, 10);
    const b = req.body || {};
    let updated;
    if (Object.prototype.hasOwnProperty.call(b, 'parent_block_id')) {
      // Explicit parent change (null clears it, integer sets it)
      const newParent = b.parent_block_id === null ? null : parseInt(b.parent_block_id, 10);
      [updated] = await sql`UPDATE course_blocks SET
        block_type = COALESCE(${b.block_type}, block_type),
        title_ru = COALESCE(${b.title_ru}, title_ru),
        title_en = COALESCE(${b.title_en}, title_en),
        title_es = COALESCE(${b.title_es}, title_es),
        payload = COALESCE(${b.payload !== undefined ? JSON.stringify(b.payload) : null}::jsonb, payload),
        points = COALESCE(${b.points !== undefined ? parseInt(b.points, 10) : null}, points),
        unlock_condition = COALESCE(${b.unlock_condition !== undefined ? JSON.stringify(b.unlock_condition) : null}::jsonb, unlock_condition),
        tool_kind = COALESCE(${b.tool_kind !== undefined ? b.tool_kind : null}, tool_kind),
        tool_config = COALESCE(${b.tool_config !== undefined ? JSON.stringify(b.tool_config) : null}::jsonb, tool_config),
        parent_block_id = ${newParent}
        WHERE id = ${bid} RETURNING *`;
    } else {
      [updated] = await sql`UPDATE course_blocks SET
        block_type = COALESCE(${b.block_type}, block_type),
        title_ru = COALESCE(${b.title_ru}, title_ru),
        title_en = COALESCE(${b.title_en}, title_en),
        title_es = COALESCE(${b.title_es}, title_es),
        payload = COALESCE(${b.payload !== undefined ? JSON.stringify(b.payload) : null}::jsonb, payload),
        points = COALESCE(${b.points !== undefined ? parseInt(b.points, 10) : null}, points),
        unlock_condition = COALESCE(${b.unlock_condition !== undefined ? JSON.stringify(b.unlock_condition) : null}::jsonb, unlock_condition),
        tool_kind = COALESCE(${b.tool_kind !== undefined ? b.tool_kind : null}, tool_kind),
        tool_config = COALESCE(${b.tool_config !== undefined ? JSON.stringify(b.tool_config) : null}::jsonb, tool_config)
        WHERE id = ${bid} RETURNING *`;
    }
    if (!updated) return res.status(404).json({ error: 'Not found' });
    res.json({ block: updated });
  } catch (err) { console.error('PATCH block:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/admin/courses/:cid/blocks/:bid — remove a block
app.delete('/api/admin/courses/:cid/blocks/:bid', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const bid = parseInt(req.params.bid, 10);
    await sql`DELETE FROM course_blocks WHERE id = ${bid}`;
    res.json({ ok: true, deleted: bid });
  } catch (err) { console.error('DELETE block:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/admin/courses/:id/blocks/reorder — set order_idx for each id in given array
app.post('/api/admin/courses/:id/blocks/reorder', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const courseId = parseInt(req.params.id, 10);
    const order = Array.isArray(req.body?.order) ? req.body.order : null;
    if (!order) return res.status(400).json({ error: 'order array required' });
    for (let i = 0; i < order.length; i++) {
      const bid = parseInt(order[i], 10);
      if (bid) await sql`UPDATE course_blocks SET order_idx = ${i} WHERE id = ${bid} AND course_id = ${courseId}`;
    }
    res.json({ ok: true, reordered: order.length });
  } catch (err) { console.error('reorder blocks:', err); res.status(500).json({ error: err.message }); }
});

// ── Course branches (for question_branch blocks) ──
app.post('/api/admin/courses/:cid/blocks/:bid/branches', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const bid = parseInt(req.params.bid, 10);
    const { answer_key, next_block_id, label_ru, label_en, label_es } = req.body || {};
    if (!answer_key) return res.status(400).json({ error: 'answer_key required' });
    const [row] = await sql`
      INSERT INTO course_branches (block_id, answer_key, next_block_id, label_ru, label_en, label_es)
      VALUES (${bid}, ${answer_key}, ${next_block_id ? parseInt(next_block_id,10) : null},
              ${label_ru||''}, ${label_en||''}, ${label_es||''})
      RETURNING *
    `;
    res.status(201).json({ branch: row });
  } catch (err) { console.error('POST branch:', err); res.status(500).json({ error: err.message }); }
});

app.delete('/api/admin/courses/:cid/blocks/:bid/branches/:brid', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const brid = parseInt(req.params.brid, 10);
    await sql`DELETE FROM course_branches WHERE id = ${brid}`;
    res.json({ ok: true });
  } catch (err) { console.error('DELETE branch:', err); res.status(500).json({ error: err.message }); }
});

// ── Course assets (upload audio/image/video for sound cues, covers, inline media) ──
app.post('/api/admin/courses/:id/assets', requireAuth, uploadAudio.single('file'), async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const courseId = parseInt(req.params.id, 10);
    const { asset_type, filename } = req.body || {};
    if (!req.file || !req.file.buffer) return res.status(400).json({ error: 'file required (multipart "file")' });
    const safeName = String(filename || req.file.originalname || 'asset').toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
    const ext = (safeName.split('.').pop() || 'bin').slice(0, 8);
    const stamp = Date.now();
    const objectKey = `assets/audio/courses/${courseId}/${stamp}-${safeName}`;
    const stored = await storeMediaAsset(objectKey, req.file.buffer, req.file.mimetype || 'application/octet-stream',
                                          `[course ${courseId}] add asset: ${safeName}`);
    const url = stored.url;
    const [row] = await sql`
      INSERT INTO course_assets (course_id, filename, asset_type, github_url, size_bytes)
      VALUES (${courseId}, ${safeName}, ${asset_type || ext}, ${url}, ${req.file.size || 0})
      RETURNING *
    `;
    res.status(201).json({ asset: row });
  } catch (err) { console.error('POST asset:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/courses/:id/assets — list assets for a course
app.get('/api/admin/courses/:id/assets', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const courseId = parseInt(req.params.id, 10);
    const rows = await sql`SELECT * FROM course_assets WHERE course_id = ${courseId} ORDER BY uploaded_at DESC`;
    res.json({ assets: rows });
  } catch (err) { console.error('GET assets:', err); res.status(500).json({ error: err.message }); }
});

// ──────────────────────────────────────────────────────────────────
// PACK 24 phase 3 — student-side: list, fetch, complete blocks
// ──────────────────────────────────────────────────────────────────

// Resolve the set of program access keys for a given user.
// Returns a string[] like ['self','rehab'] — admins/founders always get all.
async function getUserAccessTags(userId) {
  if (!userId) return [];
  const [user] = await sql`SELECT role FROM users WHERE id = ${userId}`;
  if (!user) return [];
  if (['superadmin', 'founder', 'admin'].includes(user.role)) return ['self','guided','group','rehab'];
  // Purchases via consent_log (Pack 21 schema): map product → access tag
  // product values seen: 'lab' (Self-Guided), 'rehab' (Rehabilitation), 'guided', 'group'
  const rows = await sql`SELECT DISTINCT product FROM consent_log
    WHERE user_id = ${userId} AND payment_status IN ('paid','completed')`;
  const map = { lab: 'self', rehab: 'rehab', guided: 'guided', group: 'group' };
  const tags = new Set();
  for (const r of rows) if (map[r.product]) tags.add(map[r.product]);
  return Array.from(tags);
}

// ── Tool access (017) ──────────────────────────────────────────────────────
// A tool is available to a user when it is free-by-default, or when the user
// has access to ≥1 published course that includes it (course access reuses the
// same program_access ∩ user-access-tags rule as /api/courses). Admins: all.
async function getUserToolAccess(userId) {
  const out = {}; // code -> { unlocked, free, unlock_course:{name_ru,...}|null }
  const tools = await sql`SELECT * FROM tools ORDER BY order_idx ASC, id ASC`;
  const [me] = await sql`SELECT role FROM users WHERE id = ${userId}`;
  const isAdmin = me && ['superadmin', 'founder', 'admin'].includes(me.role);
  const access = await getUserAccessTags(userId);
  // courses the user can access (published + program_access gate)
  const courses = await sql`
    SELECT id, name_ru, name_en, name_es, program_access FROM courses WHERE is_published = true`;
  const accessibleCourseIds = new Set();
  courses.forEach(c => {
    const pa = c.program_access || [];
    if (isAdmin || pa.length === 0 || pa.some(t => access.includes(t))) accessibleCourseIds.add(c.id);
  });
  // course_tools map: tool_id -> [course rows]
  const links = await sql`SELECT ct.tool_id, c.id, c.name_ru, c.name_en, c.name_es, c.program_access, c.is_published
    FROM course_tools ct JOIN courses c ON c.id = ct.course_id`;
  const byTool = {};
  links.forEach(l => { (byTool[l.tool_id] = byTool[l.tool_id] || []).push(l); });
  tools.forEach(t => {
    let unlocked = isAdmin || !!t.is_free_default;
    let unlockCourse = null;
    const linked = byTool[t.id] || [];
    for (const l of linked) {
      if (accessibleCourseIds.has(l.id)) { unlocked = true; break; }
      if (l.is_published && !unlockCourse) unlockCourse = { name_ru: l.name_ru, name_en: l.name_en, name_es: l.name_es };
    }
    out[t.code] = { unlocked, free: !!t.is_free_default, unlock_course: unlocked ? null : unlockCourse, tool: t };
  });
  return out;
}
// Express gate helper for tool-specific endpoints → 403 if locked.
async function requireToolAccess(req, res, toolCode) {
  const userId = req.user.sub || req.user.id;
  const acc = await getUserToolAccess(userId);
  if (acc[toolCode] && acc[toolCode].unlocked) return true;
  res.status(403).json({ error: 'tool_locked', tool: toolCode, unlock_course: acc[toolCode] ? acc[toolCode].unlock_course : null });
  return false;
}

// GET /api/tools — user-facing catalogue with unlocked flags
app.get('/api/tools', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const acc = await getUserToolAccess(userId);
    const tools = Object.keys(acc).map(code => ({
      code,
      name_ru: acc[code].tool.name_ru, name_en: acc[code].tool.name_en, name_es: acc[code].tool.name_es,
      description_ru: acc[code].tool.description_ru, description_en: acc[code].tool.description_en, description_es: acc[code].tool.description_es,
      icon_url: acc[code].tool.icon_url, order_idx: acc[code].tool.order_idx,
      unlocked: acc[code].unlocked, free: acc[code].free, unlock_course: acc[code].unlock_course
    })).sort((a, b) => (a.order_idx - b.order_idx));
    res.json({ tools });
  } catch (err) { console.error('GET /api/tools:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/tools/:code/access — single-tool gate check (used by client before opening)
app.get('/api/tools/:code/access', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const acc = await getUserToolAccess(userId);
    const t = acc[req.params.code];
    if (!t) return res.status(404).json({ error: 'unknown_tool' });
    res.json({ code: req.params.code, unlocked: t.unlocked, free: t.free, unlock_course: t.unlock_course });
  } catch (err) { console.error('GET tool access:', err); res.status(500).json({ error: err.message }); }
});

// ── Admin: tools catalogue + per-course grants ──
app.get('/api/admin/tools', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const tools = await sql`SELECT * FROM tools ORDER BY order_idx ASC, id ASC`;
    res.json({ tools });
  } catch (err) { console.error('GET admin tools:', err); res.status(500).json({ error: err.message }); }
});

app.patch('/api/admin/tools/:id', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id, 10);
    const b = req.body || {};
    const [row] = await sql`UPDATE tools SET
      is_free_default = COALESCE(${b.is_free_default !== undefined ? !!b.is_free_default : null}, is_free_default),
      name_ru = COALESCE(${b.name_ru ?? null}, name_ru),
      name_en = COALESCE(${b.name_en ?? null}, name_en),
      name_es = COALESCE(${b.name_es ?? null}, name_es)
      WHERE id = ${id} RETURNING *`;
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ tool: row });
  } catch (err) { console.error('PATCH tool:', err); res.status(500).json({ error: err.message }); }
});

// GET tool ids attached to a course
app.get('/api/admin/courses/:id/tools', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id, 10);
    const rows = await sql`SELECT tool_id FROM course_tools WHERE course_id = ${id}`;
    res.json({ tool_ids: rows.map(r => r.tool_id) });
  } catch (err) { console.error('GET course tools:', err); res.status(500).json({ error: err.message }); }
});

// PUT — replace the set of tools attached to a course
app.put('/api/admin/courses/:id/tools', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const id = parseInt(req.params.id, 10);
    const ids = Array.isArray(req.body && req.body.tool_ids) ? req.body.tool_ids.map(n => parseInt(n, 10)).filter(Number.isFinite) : [];
    await sql`DELETE FROM course_tools WHERE course_id = ${id}`;
    for (const tid of ids) {
      await sql`INSERT INTO course_tools (course_id, tool_id) VALUES (${id}, ${tid}) ON CONFLICT DO NOTHING`;
    }
    res.json({ ok: true, tool_ids: ids });
  } catch (err) { console.error('PUT course tools:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/courses — list published courses available to the caller (gated by their access tags)
app.get('/api/courses', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    // Admin override: superadmin/founder/admin see EVERY course — published AND
    // drafts — with access-tag and language gating bypassed entirely. Each course
    // is flagged `_admin_override: true` so the UI may show an "admin access" badge.
    const [me] = await sql`SELECT role FROM users WHERE id = ${userId}`;
    if (me && ['superadmin', 'founder', 'admin'].includes(me.role)) {
      const all = await sql`
        SELECT id, slug, name_ru, name_en, name_es, description_ru, description_en, description_es,
               cover_url, program_access, languages, is_published,
               (SELECT COUNT(*) FROM course_blocks WHERE course_id = courses.id) AS block_count
        FROM courses
        ORDER BY order_idx ASC, id DESC
      `;
      const courses = all.map(c => ({ ...c, _admin_override: true }));
      return res.json({ courses, access: ['self','guided','group','rehab'], filtered_lang: null, admin_override: true });
    }
    const access = await getUserAccessTags(userId);
    // Language gate: if ?lang= is passed (current site language), show only
    // courses with that lang in their `languages` array, or with no langs set
    // (= available everywhere). Defaults to RU if absent.
    const lang = ['ru','en','es'].includes(String(req.query.lang||'').toLowerCase())
      ? String(req.query.lang).toLowerCase() : 'ru';
    const rows = await sql`
      SELECT id, slug, name_ru, name_en, name_es, description_ru, description_en, description_es,
             cover_url, program_access, languages,
             (SELECT COUNT(*) FROM course_blocks WHERE course_id = courses.id) AS block_count
      FROM courses
      WHERE is_published = true
        AND (program_access = '{}' OR program_access && ${access}::text[])
        AND (COALESCE(languages, '{}') = '{}' OR ${lang} = ANY(COALESCE(languages, '{}')))
      ORDER BY order_idx ASC, id DESC
    `;
    res.json({ courses: rows, access, filtered_lang: lang });
  } catch (err) { console.error('GET /api/courses:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/users/me/resume — P8d "Continue where you stopped".
// Returns the course the user most recently made progress in but has NOT finished
// (some completed blocks, but fewer than the course's total). The client opens it
// with cpOpenCourse(slug) which auto-resumes at the first incomplete block.
app.get('/api/users/me/resume', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const rows = await sql`
      SELECT c.id, c.slug, c.name_ru, c.name_en, c.name_es, c.cover_url,
             COUNT(cbp.id)::int AS done_blocks,
             (SELECT COUNT(*) FROM course_blocks cb WHERE cb.course_id = c.id)::int AS total_blocks,
             MAX(cbp.completed_at) AS last_at
      FROM courses c
      JOIN course_block_progress cbp ON cbp.course_id = c.id AND cbp.user_id = ${userId}
      WHERE c.is_published = true
      GROUP BY c.id
      HAVING COUNT(cbp.id) < (SELECT COUNT(*) FROM course_blocks cb WHERE cb.course_id = c.id)
      ORDER BY MAX(cbp.completed_at) DESC
      LIMIT 1`;
    res.json({ ok: true, resume: rows[0] || null });
  } catch (err) { console.error('GET /api/users/me/resume:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/courses/:slug — get full course (with blocks) for the student
app.get('/api/courses/:slug', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const access = await getUserAccessTags(userId);
    const [me] = await sql`SELECT role FROM users WHERE id = ${userId}`;
    const isAdmin = me && ['superadmin', 'founder', 'admin'].includes(me.role);
    // Admin override: load the course even if it's a draft (is_published = false)
    // and skip the access-tag + language gates below.
    const [course] = isAdmin
      ? await sql`SELECT * FROM courses WHERE slug = ${req.params.slug}`
      : await sql`SELECT * FROM courses WHERE slug = ${req.params.slug} AND is_published = true`;
    if (!course) return res.status(404).json({ error: 'Course not found' });
    if (isAdmin) {
      course._admin_override = true;
    } else {
      // Access check
      const courseAccess = course.program_access || [];
      const hasAccess = courseAccess.length === 0 || courseAccess.some(t => access.includes(t));
      if (!hasAccess) return res.status(403).json({ error: 'No access to this course' });
      // Language check (advisory — block at the listing level but allow direct link
      // if user explicitly navigates to a course for another lang)
      const langPref = ['ru','en','es'].includes(String(req.query.lang||'').toLowerCase()) ? String(req.query.lang).toLowerCase() : null;
      if (langPref && Array.isArray(course.languages) && course.languages.length > 0 && !course.languages.includes(langPref)) {
        return res.status(404).json({ error: 'Course not available in this language' });
      }
    }
    const blocks = await sql`SELECT id, course_id, order_idx, block_type, title_ru, title_en, title_es, payload, points, parent_block_id, unlock_condition, tool_kind, tool_config
                              FROM course_blocks WHERE course_id = ${course.id} ORDER BY order_idx ASC`;
    // #4: practice blocks reference a library practice by practice_id; their audio
    // lives in the practices table, not in the block payload. Resolve audio_url
    // (+ duration) here so the player can actually render a working <audio> element.
    const practiceIds = [...new Set(blocks
      .filter(b => b.block_type === 'practice' && b.payload && b.payload.practice_id)
      .map(b => parseInt(b.payload.practice_id, 10))
      .filter(n => Number.isFinite(n)))];
    if (practiceIds.length) {
      const prRows = await sql`SELECT id, slug, lang, name, audio_url, duration_seconds FROM practices WHERE id = ANY(${practiceIds})`;
      const prMap = {};
      prRows.forEach(p => { prMap[p.id] = p; });
      blocks.forEach(b => {
        if (b.block_type === 'practice' && b.payload && b.payload.practice_id) {
          const pr = prMap[parseInt(b.payload.practice_id, 10)];
          if (pr) {
            b.payload = Object.assign({}, b.payload, {
              audio_url: pr.audio_url || b.payload.audio_url || '',
              practice_slug: b.payload.practice_slug || pr.slug,
              practice_name: b.payload.practice_name || pr.name,
              practice_lang: b.payload.practice_lang || pr.lang,
              duration_seconds: pr.duration_seconds
            });
          }
        }
      });
    }
    const progress = await sql`SELECT block_id, response, points_earned, completed_at FROM course_block_progress
                                WHERE user_id = ${userId} AND course_id = ${course.id}`;
    res.json({ course, blocks, progress });
  } catch (err) { console.error('GET /api/courses/:slug:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/courses/:id/blocks/:bid/complete — mark block complete, save response, award points
app.post('/api/courses/:id/blocks/:bid/complete', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const courseId = parseInt(req.params.id, 10);
    const blockId = parseInt(req.params.bid, 10);
    const [actor]=await sql`SELECT role FROM users WHERE id=${userId}`;
    const [course]=await sql`SELECT is_published,program_access FROM courses WHERE id=${courseId}`;
    if(!course)return res.status(404).json({error:'Course not found'});
    if(!actor||!['superadmin','founder','admin'].includes(actor.role)){
      if(!course.is_published)return res.status(404).json({error:'Course not found'});
      const access=await getUserAccessTags(userId);
      if((course.program_access||[]).length&&!course.program_access.some(tag=>access.includes(tag)))return res.status(403).json({error:'No access to this course'});
    }
    const { response } = req.body || {};
    const [block] = await sql`SELECT * FROM course_blocks WHERE id = ${blockId} AND course_id = ${courseId}`;
    if (!block) return res.status(404).json({ error: 'Block not found' });
    const points = parseInt(block.points, 10) || 0;
    await sql`
      INSERT INTO course_block_progress (user_id, course_id, block_id, response, points_earned)
      VALUES (${userId}, ${courseId}, ${blockId}, ${response !== undefined ? JSON.stringify(response) : null}::jsonb, ${points})
      ON CONFLICT (user_id, block_id) DO UPDATE
        SET response = EXCLUDED.response, points_earned = EXCLUDED.points_earned, completed_at = now()
    `;
    // Determine next block: if question_branch, look up answer→next_block_id; else next by order_idx
    let nextId = null;
    if (block.block_type === 'question_branch' && response && (block.payload?.options || []).length) {
      const ans = String(response.answer || response).trim();
      const match = (block.payload.options || []).find(o =>
        (o.label && String(o.label).trim() === ans) || (o.key && String(o.key).trim() === ans)
      );
      if (match && match.next_block_id) nextId = match.next_block_id;
    }
    if (!nextId) {
      const [next] = await sql`SELECT id FROM course_blocks
        WHERE course_id = ${courseId} AND order_idx > ${block.order_idx}
        ORDER BY order_idx ASC LIMIT 1`;
      nextId = next ? next.id : null;
    }

    // ── Achievements check (Pack 26) ──
    const earnedNow = [];
    try {
      // first_block: any block ever completed
      const totalDone = await sql`SELECT COUNT(*)::int AS n FROM course_block_progress WHERE user_id = ${userId}`;
      if (totalDone[0].n >= 1) await tryAwardAchievement(userId, 'first_steps', earnedNow);
      // course_done: nextId === null means we just finished the last block
      if (!nextId) await tryAwardAchievement(userId, 'course_done', earnedNow);
      // weekly_streak: 7+ blocks completed in last 7 days
      const recent = await sql`SELECT COUNT(*)::int AS n FROM course_block_progress
                               WHERE user_id = ${userId} AND completed_at > now() - interval '7 days'`;
      if (recent[0].n >= 7) await tryAwardAchievement(userId, 'focused_streak', earnedNow);
    } catch(achErr) { console.warn('achievement check:', achErr.message); }

    // ── Team broadcasts + journey event log (Pack 30/31) ──
    try {
      await sql`INSERT INTO journey_events (user_id, kind, layer, payload, occurred_at)
                VALUES (${userId}, 'block_done', 'practice', ${JSON.stringify({
                  course_id: courseId, block_id: blockId,
                  block_type: block.block_type, points: points
                })}::jsonb, now())`;
    } catch (jeErr) { console.warn('journey log:', jeErr.message); }

    // 🅱 tool_task: persist the instrument result onto the unified timeline so it
    // surfaces in the right Evolution Path layer (and the path map) exactly like a
    // standalone instrument entry. Mapping kind → {journey kind, layer}.
    if (block.block_type === 'tool_task' && block.tool_kind) {
      const TOOL_JOURNEY = {
        sensation_map:    { kind: 'sensation', layer: 'sensation' },
        point_ab:         { kind: 'event',     layer: 'event' },
        diary:            { kind: 'insight',   layer: 'insight' },
        neuromap_emotion: { kind: 'emotion',   layer: 'emotion' },
        neuromap_event:   { kind: 'event',     layer: 'event' },
        neuromap_thought: { kind: 'thought',   layer: 'thought' }
      };
      const map = TOOL_JOURNEY[block.tool_kind];
      if (map) {
        try {
          // cap the label to a word boundary so it never lands as mid-word junk
          var rawLabel = (response && (response.label || response.text)) || block.title_ru || '';
          rawLabel = String(rawLabel).replace(/\s+/g, ' ').trim();
          if (rawLabel.length > 80) {
            var sp = rawLabel.slice(0, 80).lastIndexOf(' ');
            rawLabel = rawLabel.slice(0, sp >= 40 ? sp : 80).replace(/[\s,.;:—–-]+$/, '');
          }
          await logJourney(userId, map.kind, map.layer, {
            source: 'course_tool_task', tool_kind: block.tool_kind,
            course_id: courseId, block_id: blockId,
            label: rawLabel,
            valence: (response && response.valence) || 'neutral',
            comment: (response && (response.comment || response.text)) || '',
            response: response || {}
          }, null);
        } catch (ttErr) { console.warn('tool_task journey:', ttErr.message); }
      }
    }

    const teamPayload = {
      user_id: userId,
      course_id: courseId,
      block_id: blockId,
      block_title: block.title_ru || block.block_type,
      points: points
    };
    await broadcastToTeams(userId, 'block_done', teamPayload);
    if (!nextId) {
      await broadcastToTeams(userId, 'course_done', { user_id: userId, course_id: courseId });
    }

    // ── Peer progress broadcast (Pack 29) ──
    // Notify other users with public profile that this user just finished
    // a block / a course. Receivers can react with «делать вместе» or just
    // see it as a 'X прошёл блок Y' card.
    try {
      const [actor] = await sql`SELECT display_name, profile_public FROM users WHERE id = ${userId}`;
      const [course] = await sql`SELECT name_ru, slug FROM courses WHERE id = ${courseId}`;
      if (actor && actor.profile_public !== false) {
        const isCourseDone = !nextId;
        const kind = isCourseDone ? 'peer_course_done' : 'peer_progress';
        const payload = {
          user_id: userId,
          user_name: actor.display_name || null,
          course_id: courseId,
          course_name: course?.name_ru || course?.slug || null,
          block_id: blockId,
          block_title: block.title_ru || block.block_type,
          completed_at: new Date().toISOString()
        };
        await sql`INSERT INTO notifications (user_id, kind, payload)
                  SELECT id, ${kind}, ${JSON.stringify(payload)}::jsonb
                  FROM users
                  WHERE notifications_enabled = true AND deleted_at IS NULL AND id <> ${userId}
                    AND NOT (${kind} = ANY(COALESCE(notif_mute, '{}'::text[])))`;
      }
    } catch (peerErr) { console.warn('peer broadcast:', peerErr.message); }

    res.json({ ok: true, next_block_id: nextId, points_earned: points, earned_achievements: earnedNow });
  } catch (err) { console.error('POST complete:', err); res.status(500).json({ error: err.message }); }
});

// ── Pack 30: Teams — owner-configurable broadcasts ──
// Sends a per-team notification (kind='team_X') to each team-mate when this
// event kind is enabled in the team's broadcast_kinds array.
async function broadcastToTeams(actorUserId, kind, payload) {
  try {
    const teams = await sql`
      SELECT t.id, t.name, t.broadcast_kinds
      FROM teams t
      JOIN team_members m ON m.team_id = t.id
      WHERE m.user_id = ${actorUserId} AND ${kind} = ANY(COALESCE(t.broadcast_kinds, '{}'::text[]))`;
    if (!teams.length) return;
    for (const t of teams) {
      const enriched = Object.assign({}, payload, { team_id: t.id, team_name: t.name });
      await sql`
        INSERT INTO notifications (user_id, kind, payload)
        SELECT m.user_id, ${'team_' + kind}, ${JSON.stringify(enriched)}::jsonb
        FROM team_members m
        JOIN users u ON u.id = m.user_id
        WHERE m.team_id = ${t.id} AND m.user_id <> ${actorUserId}
          AND u.notifications_enabled = true AND u.deleted_at IS NULL
          AND NOT (${'team_' + kind} = ANY(COALESCE(u.notif_mute, '{}'::text[])))`;
    }
  } catch (e) { console.warn('broadcastToTeams:', e.message); }
}

// GET /api/teams — teams I'm in (any role)
app.get('/api/teams', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rows = await sql`
      SELECT t.*, m.role AS my_role,
             (SELECT COUNT(*) FROM team_members WHERE team_id = t.id) AS member_count
      FROM teams t JOIN team_members m ON m.team_id = t.id AND m.user_id = ${me}
      ORDER BY t.created_at DESC`;
    res.json({ teams: rows });
  } catch (err) { console.error('GET teams:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/teams/search?q=… — discover public teams to join. Returns only
// public, non-family teams. MUST be registered before /api/teams/:id so the
// literal 'search' segment isn't captured as an :id. (PR91)
app.get('/api/teams/search', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const q = String(req.query.q || '').trim().toLowerCase();
    if (q.length < 2) return res.json({ teams: [] });
    const like = '%' + q + '%';
    const rows = await sql`
      SELECT t.id, t.name, t.description, t.slug,
             (SELECT COUNT(*) FROM team_members WHERE team_id = t.id) AS member_count,
             EXISTS(SELECT 1 FROM team_members WHERE team_id = t.id AND user_id = ${me}) AS is_member
      FROM teams t
      WHERE t.kind = 'team' AND t.is_public = TRUE
        AND (lower(t.name) LIKE ${like} OR lower(coalesce(t.description,'')) LIKE ${like})
      ORDER BY member_count DESC, t.created_at DESC
      LIMIT 25`;
    res.json({ teams: rows });
  } catch (err) { console.error('GET teams/search:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/teams/:id — team detail with members
app.get('/api/teams/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT * FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Team not found' });
    const [member] = await sql`SELECT role FROM team_members WHERE team_id = ${tid} AND user_id = ${me}`;
    if (!member && !t.is_public) return res.status(403).json({ error: 'Not a member' });
    const members = await sql`
      SELECT tm.role, tm.joined_at, u.id, u.display_name, u.email
      FROM team_members tm JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = ${tid} ORDER BY tm.joined_at ASC`;
    res.json({ team: t, members, my_role: member?.role || null });
  } catch (err) { console.error('GET team:', err); res.status(500).json({ error: err.message }); }
});

// Kin roles a family member can hold (validated server-side).
const FAMILY_ROLES = ['mother','father','spouse','partner','son','daughter','brother','sister','grandmother','grandfather','grandchild','aunt','uncle','cousin','other'];
// POST /api/teams — create a team OR a family (creator = owner). For a family,
// kind='family', the creator's kin role comes in my_role, and members[] may carry
// per-member {email|user_id, role} so the whole family can be set up at once.
app.post('/api/teams', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const { name, description, broadcast_kinds, is_public, kind, my_role, members } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'name required' });
    const teamKind = kind === 'family' ? 'family' : 'team';
    const slug = String(name).toLowerCase().replace(/[^a-z0-9а-я]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40) + '-' + Date.now();
    const kinds = Array.isArray(broadcast_kinds) ? broadcast_kinds : ['block_done','course_done','achievement_earned'];
    const [t] = await sql`INSERT INTO teams (slug, name, description, owner_user_id, broadcast_kinds, is_public, kind)
                          VALUES (${slug}, ${name.trim()}, ${description||''}, ${me}, ${kinds}::text[], ${!!is_public}, ${teamKind})
                          RETURNING *`;
    // owner row — for a family keep the kin role too (still the structural owner)
    const ownerRole = (teamKind === 'family' && FAMILY_ROLES.includes(my_role)) ? my_role : 'owner';
    await sql`INSERT INTO team_members (team_id, user_id, role) VALUES (${t.id}, ${me}, ${ownerRole})`;
    // inline members (best-effort; unknown emails are skipped, not fatal)
    let added = 0;
    if (Array.isArray(members)) {
      for (const m of members.slice(0, 40)) {
        let uid = m && m.user_id ? m.user_id : null;
        if (!uid && m && m.email) { const [u] = await sql`SELECT id FROM users WHERE LOWER(email) = LOWER(${String(m.email)})`; if (u) uid = u.id; }
        if (!uid || String(uid) === String(me)) continue;
        const role = (teamKind === 'family' && FAMILY_ROLES.includes(m && m.role)) ? m.role : 'member';
        await sql`INSERT INTO team_members (team_id, user_id, role) VALUES (${t.id}, ${uid}, ${role}) ON CONFLICT DO NOTHING`;
        try { await notifyUser(uid, 'team_invite', { team_id: t.id, team_name: t.name, inviter: me }); } catch (e) {}
        added++;
      }
    }
    res.status(201).json({ team: t, members_added: added });
  } catch (err) { console.error('POST team:', err); res.status(500).json({ error: err.message }); }
});

// PATCH /api/teams/:id — owner edits team settings (incl. broadcast kinds)
app.patch('/api/teams/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT owner_user_id FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Not found' });
    if (t.owner_user_id !== me) return res.status(403).json({ error: 'Owner only' });
    const b = req.body || {};
    const [updated] = await sql`UPDATE teams SET
      name = COALESCE(${b.name}, name),
      description = COALESCE(${b.description}, description),
      broadcast_kinds = COALESCE(${Array.isArray(b.broadcast_kinds) ? b.broadcast_kinds : null}::text[], broadcast_kinds),
      is_public = COALESCE(${b.is_public !== undefined ? !!b.is_public : null}, is_public),
      updated_at = now()
      WHERE id = ${tid} RETURNING *`;
    res.json({ team: updated });
  } catch (err) { console.error('PATCH team:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/teams/:id — owner disbands team
app.delete('/api/teams/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT owner_user_id FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Not found' });
    if (t.owner_user_id !== me) return res.status(403).json({ error: 'Owner only' });
    await sql`DELETE FROM teams WHERE id = ${tid}`;
    res.json({ ok: true });
  } catch (err) { console.error('DELETE team:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/teams/:id/members — owner adds member by email
app.post('/api/teams/:id/members', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT owner_user_id, name FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Not found' });
    if (t.owner_user_id !== me) return res.status(403).json({ error: 'Owner only' });
    const { email, user_id } = req.body || {};
    let uid = user_id || null;
    if (!uid && email) {
      const [u] = await sql`SELECT id FROM users WHERE LOWER(email) = LOWER(${email})`;
      if (!u) return res.status(404).json({ error: 'User not found' });
      uid = u.id;
    }
    if (!uid) return res.status(400).json({ error: 'email or user_id required' });
    const role = FAMILY_ROLES.includes(req.body && req.body.role) ? req.body.role : 'member';
    await sql`INSERT INTO team_members (team_id, user_id, role) VALUES (${tid}, ${uid}, ${role}) ON CONFLICT DO NOTHING`;
    await notifyUser(uid, 'team_invite', { team_id: tid, team_name: t.name, inviter: me });
    res.json({ ok: true });
  } catch (err) { console.error('add member:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/teams/:id/members/:uid — owner removes a member
app.delete('/api/teams/:id/members/:uid', requireAuth, async (req, res) => {
  try {
    const me = String(req.user.sub || req.user.id);
    const tid = parseInt(req.params.id, 10);
    const target = String(req.params.uid);
    const [t] = await sql`SELECT owner_user_id, kind FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Not found' });
    const owner = String(t.owner_user_id);
    const isOwner = owner === me;
    const isSelf = target === me;
    // PR94 (#3): on a FAMILY, any member may remove another NON-owner member — this
    // is how a legacy "сын" card gets cleared even when the caller isn't the
    // structural owner (old families can have owner_user_id set to someone else).
    // The owner can never be removed by others. On work TEAMS keep owner-or-self.
    let allowed = isOwner || isSelf;
    if (!allowed && t.kind === 'family' && target !== owner) {
      const [mem] = await sql`SELECT 1 FROM team_members WHERE team_id = ${tid} AND user_id = ${me}`;
      if (mem) allowed = true;
    }
    if (!allowed) return res.status(403).json({ error: 'Not permitted' });
    await sql`DELETE FROM team_members WHERE team_id = ${tid} AND user_id = ${target}`;
    res.json({ ok: true });
  } catch (err) { console.error('rm member:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/teams/:id/announce — owner posts an announcement to team (notification fanout)
app.post('/api/teams/:id/announce', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT owner_user_id, name, broadcast_kinds FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Not found' });
    if (t.owner_user_id !== me) return res.status(403).json({ error: 'Owner only' });
    const { body } = req.body || {};
    if (!body || !String(body).trim()) return res.status(400).json({ error: 'body required' });
    await sql`
      INSERT INTO notifications (user_id, kind, payload)
      SELECT m.user_id, 'team_announcement', ${JSON.stringify({ team_id: tid, team_name: t.name, body: String(body).slice(0, 500), from: me })}::jsonb
      FROM team_members m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = ${tid} AND m.user_id <> ${me}
        AND u.notifications_enabled = true AND u.deleted_at IS NULL
        AND NOT ('team_announcement' = ANY(COALESCE(u.notif_mute, '{}'::text[])))`;
    res.json({ ok: true });
  } catch (err) { console.error('team announce:', err); res.status(500).json({ error: err.message }); }
});

// PATCH /api/teams/:id/leader — transfer leadership (🅵 п.29). Only the current
// owner may transfer; the new leader must already be a member. Enforces a single
// leader: the old owner becomes a normal member, the target becomes owner.
app.patch('/api/teams/:id/leader', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const newLeader = req.body && req.body.user_id;
    if (!newLeader) return res.status(400).json({ error: 'user_id required' });
    const [t] = await sql`SELECT owner_user_id FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Team not found' });
    if (String(t.owner_user_id) !== String(me)) return res.status(403).json({ error: 'Only the current leader can transfer leadership' });
    const [mem] = await sql`SELECT 1 FROM team_members WHERE team_id = ${tid} AND user_id = ${newLeader}`;
    if (!mem) return res.status(400).json({ error: 'New leader must be a team member' });
    await sql`UPDATE teams SET owner_user_id = ${newLeader}, updated_at = now() WHERE id = ${tid}`;
    // reflect roles in team_members (single owner)
    await sql`UPDATE team_members SET role = 'member' WHERE team_id = ${tid} AND role = 'owner'`;
    await sql`UPDATE team_members SET role = 'owner' WHERE team_id = ${tid} AND user_id = ${newLeader}`;
    res.json({ ok: true, owner_user_id: newLeader });
  } catch (err) { console.error('team leader transfer:', err); res.status(500).json({ error: err.message }); }
});

// ───────────────────────────────────────────────────────────────────────────
// PR91 — Family & Team (Phase 2A). Invite links (family + team), team search,
// dependent profiles (children/etc. who are not platform users).
// ───────────────────────────────────────────────────────────────────────────

// POST /api/teams/:id/invite — owner generates a shareable invite token/link.
// Works for both family and team. Body: { role?, max_uses?, expires_in_days? }.
app.post('/api/teams/:id/invite', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT owner_user_id, kind FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Not found' });
    if (String(t.owner_user_id) !== String(me)) return res.status(403).json({ error: 'Owner only' });
    const b = req.body || {};
    const role = (t.kind === 'family' && FAMILY_ROLES.includes(b.role)) ? b.role : 'member';
    const maxUses = (b.max_uses != null && !isNaN(parseInt(b.max_uses, 10))) ? Math.max(1, parseInt(b.max_uses, 10)) : null;
    const days = (b.expires_in_days != null && !isNaN(parseInt(b.expires_in_days, 10))) ? parseInt(b.expires_in_days, 10) : 30;
    const expiresAt = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null;
    const token = crypto.randomBytes(18).toString('base64url');
    await sql`INSERT INTO team_invites (token, team_id, created_by, role, max_uses, expires_at)
              VALUES (${token}, ${tid}, ${me}, ${role}, ${maxUses}, ${expiresAt})`;
    res.status(201).json({ ok: true, token, team_id: tid, kind: t.kind, role, expires_at: expiresAt });
  } catch (err) { console.error('POST team invite:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/teams/join/:token — preview an invite (no membership change yet).
app.get('/api/teams/join/:token', requireAuth, async (req, res) => {
  try {
    const [inv] = await sql`SELECT i.*, t.name AS team_name, t.kind AS team_kind, t.description
                            FROM team_invites i JOIN teams t ON t.id = i.team_id
                            WHERE i.token = ${req.params.token}`;
    if (!inv) return res.status(404).json({ error: 'Invite not found' });
    const expired = inv.expires_at && new Date(inv.expires_at) < new Date();
    const exhausted = inv.max_uses != null && inv.use_count >= inv.max_uses;
    res.json({ ok: true, valid: !expired && !exhausted, expired: !!expired, exhausted: !!exhausted,
               team_id: inv.team_id, team_name: inv.team_name, kind: inv.team_kind, description: inv.description, role: inv.role });
  } catch (err) { console.error('GET join preview:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/teams/join/:token — accept an invite and become a member.
app.post('/api/teams/join/:token', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [inv] = await sql`SELECT * FROM team_invites WHERE token = ${req.params.token}`;
    if (!inv) return res.status(404).json({ error: 'Invite not found' });
    if (inv.expires_at && new Date(inv.expires_at) < new Date()) return res.status(410).json({ error: 'Invite expired' });
    if (inv.max_uses != null && inv.use_count >= inv.max_uses) return res.status(410).json({ error: 'Invite already used up' });
    const [t] = await sql`SELECT id, name FROM teams WHERE id = ${inv.team_id}`;
    if (!t) return res.status(404).json({ error: 'Team no longer exists' });
    const [already] = await sql`SELECT 1 FROM team_members WHERE team_id = ${inv.team_id} AND user_id = ${me}`;
    if (!already) {
      await sql`INSERT INTO team_members (team_id, user_id, role) VALUES (${inv.team_id}, ${me}, ${inv.role}) ON CONFLICT DO NOTHING`;
      await sql`UPDATE team_invites SET use_count = use_count + 1 WHERE token = ${inv.token}`;
      try { await notifyUser(inv.created_by, 'team_joined', { team_id: inv.team_id, team_name: t.name, joiner: me }); } catch (e) {}
    }
    res.json({ ok: true, team_id: inv.team_id, already_member: !!already });
  } catch (err) { console.error('POST join:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/teams/:id/join — directly join a PUBLIC team (no invite needed).
// Public teams are discoverable via /api/teams/search and open to join. Families
// and private teams still require an invite link or owner add.
app.post('/api/teams/:id/join', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT id, name, kind, is_public, owner_user_id FROM teams WHERE id = ${tid}`;
    if (!t) return res.status(404).json({ error: 'Not found' });
    if (t.kind === 'family' || !t.is_public) return res.status(403).json({ error: 'This team requires an invite' });
    const [already] = await sql`SELECT 1 FROM team_members WHERE team_id = ${tid} AND user_id = ${me}`;
    if (!already) {
      await sql`INSERT INTO team_members (team_id, user_id, role) VALUES (${tid}, ${me}, 'member') ON CONFLICT DO NOTHING`;
      try { await notifyUser(t.owner_user_id, 'team_joined', { team_id: tid, team_name: t.name, joiner: me }); } catch (e) {}
    }
    res.json({ ok: true, team_id: tid, already_member: !!already });
  } catch (err) { console.error('POST team join:', err); res.status(500).json({ error: err.message }); }
});

// ── Dependent profiles (children / family members without their own account) ──

// Compute a life phase from birth_date / expected_due_date. Returns the phase
// label plus, for the prenatal case, the gestational age in weeks.
function dependentPhase(dep) {
  const now = Date.now();
  if (!dep.birth_date && dep.expected_due_date) {
    const due = new Date(dep.expected_due_date).getTime();
    const weeks = Math.max(0, Math.min(42, Math.round(40 - (due - now) / (7 * 86400000))));
    return { phase: 'prenatal', gestation_weeks: weeks };
  }
  if (!dep.birth_date) return { phase: 'unknown' };
  const ageYears = (now - new Date(dep.birth_date).getTime()) / (365.25 * 86400000);
  let phase = 'adult';
  if (ageYears < 1) phase = 'infant';
  else if (ageYears < 3) phase = 'toddler';
  else if (ageYears < 12) phase = 'child';
  else if (ageYears < 18) phase = 'adolescent';
  return { phase, age_years: Math.floor(ageYears) };
}
function shapeDependent(dep) {
  return Object.assign({}, dep, dependentPhase(dep));
}

// POST /api/dependents — create a child/dependent owned by the caller.
app.post('/api/dependents', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name required' });
    const sex = ['male', 'female', 'other'].includes(b.sex) ? b.sex : null;
    const birthDate = b.birth_date ? String(b.birth_date).slice(0, 10) : null;
    const dueDate = b.expected_due_date ? String(b.expected_due_date).slice(0, 10) : null;
    if (!birthDate && !dueDate) return res.status(400).json({ error: 'birth_date or expected_due_date required' });
    const trackFrom = b.track_from ? String(b.track_from).slice(0, 10) : null;
    const relation = b.relation ? String(b.relation).slice(0, 40) : null;
    const diagnoses = Array.isArray(b.diagnoses_ids) ? b.diagnoses_ids.map(n => parseInt(n, 10)).filter(n => !isNaN(n)) : [];
    // family_id: validate the caller owns/belongs to that family team
    let familyId = null;
    if (b.family_id != null) {
      const fid = parseInt(b.family_id, 10);
      const [fm] = await sql`SELECT 1 FROM team_members WHERE team_id = ${fid} AND user_id = ${me}`;
      if (fm) familyId = fid;
    }
    const [dep] = await sql`INSERT INTO dependent_profiles
      (owner_user_id, family_id, name, sex, birth_date, expected_due_date, track_from, relation, diagnoses_ids)
      VALUES (${me}, ${familyId}, ${name}, ${sex}, ${birthDate}, ${dueDate}, ${trackFrom}, ${relation}, ${diagnoses}::int[])
      RETURNING *`;
    res.status(201).json({ ok: true, dependent: shapeDependent(dep) });
  } catch (err) { console.error('POST dependents:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/dependents — list the caller's dependents.
app.get('/api/dependents', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rows = await sql`SELECT * FROM dependent_profiles
      WHERE owner_user_id = ${me} AND deleted_at IS NULL ORDER BY created_at ASC`;
    res.json({ ok: true, dependents: rows.map(shapeDependent) });
  } catch (err) { console.error('GET dependents:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/dependents/:id — one dependent (owner only).
app.get('/api/dependents/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [dep] = await sql`SELECT * FROM dependent_profiles
      WHERE id = ${parseInt(req.params.id, 10)} AND owner_user_id = ${me} AND deleted_at IS NULL`;
    if (!dep) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, dependent: shapeDependent(dep) });
  } catch (err) { console.error('GET dependent:', err); res.status(500).json({ error: err.message }); }
});

// PATCH /api/dependents/:id — update fields (owner only).
app.patch('/api/dependents/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const id = parseInt(req.params.id, 10);
    const [dep] = await sql`SELECT * FROM dependent_profiles WHERE id = ${id} AND owner_user_id = ${me} AND deleted_at IS NULL`;
    if (!dep) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    const name = b.name != null ? String(b.name).trim() : null;
    const sex = (b.sex != null) ? (['male', 'female', 'other'].includes(b.sex) ? b.sex : null) : undefined;
    const birthDate = b.birth_date !== undefined ? (b.birth_date ? String(b.birth_date).slice(0, 10) : null) : undefined;
    const dueDate = b.expected_due_date !== undefined ? (b.expected_due_date ? String(b.expected_due_date).slice(0, 10) : null) : undefined;
    const trackFrom = b.track_from !== undefined ? (b.track_from ? String(b.track_from).slice(0, 10) : null) : undefined;
    const relation = b.relation !== undefined ? (b.relation ? String(b.relation).slice(0, 40) : null) : undefined;
    const diagnoses = Array.isArray(b.diagnoses_ids) ? b.diagnoses_ids.map(n => parseInt(n, 10)).filter(n => !isNaN(n)) : undefined;
    const [updated] = await sql`UPDATE dependent_profiles SET
      name = COALESCE(${name}, name),
      sex = ${sex === undefined ? dep.sex : sex},
      birth_date = ${birthDate === undefined ? dep.birth_date : birthDate}::date,
      expected_due_date = ${dueDate === undefined ? dep.expected_due_date : dueDate}::date,
      track_from = ${trackFrom === undefined ? dep.track_from : trackFrom}::date,
      relation = ${relation === undefined ? dep.relation : relation},
      diagnoses_ids = ${diagnoses === undefined ? dep.diagnoses_ids : diagnoses}::int[],
      updated_at = now()
      WHERE id = ${id} RETURNING *`;
    res.json({ ok: true, dependent: shapeDependent(updated) });
  } catch (err) { console.error('PATCH dependent:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/dependents/:id — soft-delete (owner only).
app.delete('/api/dependents/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const id = parseInt(req.params.id, 10);
    const [dep] = await sql`SELECT 1 FROM dependent_profiles WHERE id = ${id} AND owner_user_id = ${me} AND deleted_at IS NULL`;
    if (!dep) return res.status(404).json({ error: 'Not found' });
    await sql`UPDATE dependent_profiles SET deleted_at = now() WHERE id = ${id}`;
    res.json({ ok: true });
  } catch (err) { console.error('DELETE dependent:', err); res.status(500).json({ error: err.message }); }
});

// ── Pack 29: User journey + admin path-map grid ──

// GET /api/users/me/journey — full progress + XP for the calling user
app.get('/api/users/me/journey', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const courses = await sql`
      SELECT c.id, c.slug, c.name_ru, c.name_en, c.name_es, c.cover_url,
             (SELECT COUNT(*) FROM course_blocks WHERE course_id = c.id) AS total_blocks,
             (SELECT COUNT(*) FROM course_block_progress WHERE user_id = ${me} AND course_id = c.id) AS done_blocks
      FROM courses c
      WHERE c.is_published = true
      ORDER BY c.order_idx ASC, c.id DESC
    `;
    const xpRow = await sql`
      SELECT COALESCE(SUM(points_earned),0)::int AS xp_blocks FROM course_block_progress WHERE user_id = ${me}
    `;
    const achRow = await sql`
      SELECT COALESCE(SUM(a.xp_reward),0)::int AS xp_ach
      FROM user_achievements ua JOIN achievements a ON a.id = ua.achievement_id
      WHERE ua.user_id = ${me}
    `;
    const recent = await sql`
      SELECT cbp.course_id, cbp.block_id, cbp.points_earned, cbp.completed_at,
             cb.title_ru AS block_title, cb.block_type, c.slug AS course_slug, c.name_ru AS course_name
      FROM course_block_progress cbp
      LEFT JOIN course_blocks cb ON cb.id = cbp.block_id
      LEFT JOIN courses c ON c.id = cbp.course_id
      WHERE cbp.user_id = ${me}
      ORDER BY cbp.completed_at DESC LIMIT 25
    `;
    res.json({
      total_xp: (xpRow[0].xp_blocks||0) + (achRow[0].xp_ach||0),
      xp_breakdown: { blocks: xpRow[0].xp_blocks, achievements: achRow[0].xp_ach },
      courses,
      recent
    });
  } catch (err) { console.error('GET me/journey:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/users/me/evolution — Mycelium Stage 2 (Personal Evolution Path).
// Event-centric, read-only aggregation of the user's journey.
//
// PRIMARY source is journey_events (Pack 31.5): every emotion / event / thought /
// sensation / practice / insight / xp_gain the user logs in ANY instrument lands
// here as a real, time-accurate row with a stable id + payload. Each returned
// item carries { id, kind, layer, occurred_at, t, label, valence, weight,
// source, payload, links } so the frontend can render a clickable detail card
// and draw the journey_links between related events.
//
// LEGACY fallbacks (nm_nodes aggregate, calendar_events, neuro_resource_diary,
// course_block_progress) fill a layer ONLY when journey_events has nothing for
// it — so pre-Pack-31.5 data still shows, but is never double-counted.
//
// Filtering: ?from=<ISO>&to=<ISO> takes precedence; otherwise ?period=
// day|week|month|3months|year|all. Every query is fault-tolerant.

// PR FIX #2: per-layer significance threshold for Path-of-Development overlays.
// Only meaningful events get through; returns { pass, color: yellow|orange|red }.
function overlayThreshold(r) {
  const layer = r.layer, et = r.event_type || '', sev = String(r.severity || ''), title = String(r.title || ''), desc = String(r.description || '');
  const num = (re) => { const m = sev.match(re) || title.match(re); return m ? parseFloat(m[1]) : null; };
  if (layer === 'sun') {
    if (et === 'flare') {
      const cm = sev.match(/([BCMX])\s*[\d.]*/i) || title.match(/([BCMX])\s*[\d.]*/i);
      if (!cm) return { pass: false };
      const C = cm[1].toUpperCase();
      if (C === 'B') return { pass: false };                 // skip B-class flares
      return { pass: true, color: C === 'X' ? 'red' : C === 'M' ? 'orange' : 'yellow' };
    }
    if (et === 'geomagnetic_storm' || et === 'kp_index') {
      const kp = num(/Kp\s*([\d.]+)/i);
      if (kp != null && kp >= 5) return { pass: true, color: kp >= 9 ? 'red' : kp >= 7 ? 'orange' : 'yellow' };
    }
    return { pass: false };                                   // skip solar_wind / f107 / xray / cme noise
  }
  if (layer === 'earth') {
    if (et === 'earthquake') { const mag = num(/M\s*([\d.]+)/i); if (mag != null && mag >= 5) return { pass: true, color: mag >= 7 ? 'red' : mag >= 6 ? 'orange' : 'yellow' }; }
    if (et === 'geomagnetic_storm' || et === 'kp_index') { const kp = num(/Kp\s*([\d.]+)/i); if (kp != null && kp >= 5) return { pass: true, color: kp >= 9 ? 'red' : kp >= 7 ? 'orange' : 'yellow' }; }
    return { pass: false };
  }
  if (layer === 'moon') {
    const isNF = /\b(new|full)\b/i.test(title + ' ' + sev) || /полнолун|новолун/i.test(title);
    return isNF ? { pass: true, color: 'yellow' } : { pass: false };
  }
  if (layer === 'weather') {
    const uv = num(/UV\s*([\d.]+)/i); if (uv != null && uv >= 9) return { pass: true, color: uv >= 11 ? 'red' : 'yellow' };
    const aqi = num(/AQI\s*([\d.]+)/i); if (aqi != null && aqi >= 150) return { pass: true, color: aqi >= 300 ? 'red' : 'orange' };
    const tmp = num(/(-?[\d.]+)\s*°?\s*C/i); if (tmp != null && (tmp > 35 || tmp < -20)) return { pass: true, color: 'orange' };
    if (/high|severe|extreme/i.test(sev)) return { pass: true, color: 'red' };
    return { pass: false };
  }
  if (layer === 'cosmos') return { pass: false }; // Cosmos layer retired (Nick P6-final)
  if (layer === 'social') {
    if (/crisis|disaster|war|conflict|election|emergency|attack|flood|wildfire/i.test(title + ' ' + desc)) return { pass: true, color: 'orange' };
    return { pass: false };
  }
  if (layer === 'experimental') {
    const hz = num(/([\d.]+)\s*Hz/i); if (hz != null && Math.abs(hz - 7.83) >= 1) return { pass: true, color: 'orange' };
    return { pass: false };
  }
  return { pass: true, color: 'yellow' };
}

app.get('/api/users/me/evolution', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const period = ['day','week','month','3months','year','all'].includes(String(req.query.period||'').toLowerCase())
      ? String(req.query.period).toLowerCase() : 'month';
    const days = { day:1, week:7, month:30, '3months':90, year:365, all:36500 }[period];

    // from/to override period when valid
    let fromD = new Date(Date.now() - days*24*60*60*1000);
    let toD = new Date();
    if (req.query.from) { const d = new Date(req.query.from); if (!isNaN(d.getTime())) fromD = d; }
    if (req.query.to)   { const d = new Date(req.query.to);   if (!isNaN(d.getTime())) toD = d; }
    if (toD <= fromD) toD = new Date(fromD.getTime() + 1000);
    const fromIso = fromD.toISOString(), toIso = toD.toISOString();
    const spanDays = Math.max(1, (toD - fromD) / (24*60*60*1000));

    const safe = (p) => p.then(r => r).catch(() => []);
    const clamp01 = (n) => Math.max(0, Math.min(1, n));

    // PR91: ?subject=dependent:<id> | team:<id> — read another scope's path (GET
    // only; events are still WRITTEN against the authenticated user). Default
    // scope is the caller's own journey. dependent → journey_events attributed to
    // that dependent_id (owner-gated); team → all members' events. Legacy fallback
    // sources (neuromap/calendar/diary/course-blocks) are user-only so they're
    // skipped for non-self scopes.
    let depId = null, teamUserIds = null, scopeValid = true;
    const subject = String(req.query.subject || '').trim();
    if (subject.startsWith('dependent:')) {
      const id = parseInt(subject.slice(10), 10);
      if (!isNaN(id)) {
        const [dep] = await safe(sql`SELECT id FROM dependent_profiles WHERE id = ${id} AND owner_user_id = ${me} AND deleted_at IS NULL`).then(r => [r[0]]).catch(() => [null]);
        if (dep) depId = id; else scopeValid = false;
      } else scopeValid = false;
    } else if (subject.startsWith('team:')) {
      const id = parseInt(subject.slice(5), 10);
      if (!isNaN(id)) {
        const mem = await safe(sql`SELECT 1 FROM team_members WHERE team_id = ${id} AND user_id = ${me}`);
        if (mem.length) {
          const rows = await safe(sql`SELECT user_id FROM team_members WHERE team_id = ${id}`);
          teamUserIds = rows.map(r => r.user_id);
        } else scopeValid = false;
      } else scopeValid = false;
    }
    if (!scopeValid) return res.status(403).json({ error: 'Subject not accessible' });

    const selfScope = !depId && !teamUserIds;
    let je;
    if (depId) {
      je = await safe(sql`SELECT id, kind, layer, payload, occurred_at, session_id FROM journey_events
                          WHERE dependent_id = ${depId} AND occurred_at >= ${fromIso} AND occurred_at <= ${toIso}
                          ORDER BY occurred_at ASC`);
    } else if (teamUserIds) {
      je = await safe(sql`SELECT id, kind, layer, payload, occurred_at, session_id FROM journey_events
                          WHERE user_id = ANY(${teamUserIds}::uuid[]) AND dependent_id IS NULL
                            AND occurred_at >= ${fromIso} AND occurred_at <= ${toIso}
                          ORDER BY occurred_at ASC`);
    } else {
      je = await safe(sql`SELECT id, kind, layer, payload, occurred_at, session_id FROM journey_events
                          WHERE user_id = ${me} AND dependent_id IS NULL
                            AND occurred_at >= ${fromIso} AND occurred_at <= ${toIso}
                          ORDER BY occurred_at ASC`);
    }
    // PR#123 D1: the chain POSITION of each event (from nm_chain_nodes, resolved via the
    // event's session_id → nm_chains and payload.nm_node_id → the node). journey_events
    // share one occurred_at across a whole modal flow, so ordering the Path by occurred_at
    // tie-broke arbitrarily (Nick saw sensation before emotion, dupes out of order). Position
    // is the authoritative "order it was felt". MIN() collapses a node that recurs in the
    // chain to its earliest slot. Wrapped so a pre-migration DB just falls back to time order.
    const posByEvent = {};
    if (je.length) {
      try {
        const posRows = await sql`
          SELECT je2.id AS ev_id, MIN(cn.position) AS pos
          FROM journey_events je2
          JOIN nm_chains ch ON ch.user_id = je2.user_id AND ch.session_id = je2.session_id
          JOIN nm_chain_nodes cn ON cn.chain_id = ch.id AND cn.node_id::text = je2.payload->>'nm_node_id'
          WHERE je2.id = ANY(${je.map(e => e.id)}::bigint[])
          GROUP BY je2.id`;
        posRows.forEach(r => { if (r.pos != null) posByEvent[String(r.ev_id)] = Number(r.pos); });
      } catch (e) { /* nm_chains not migrated yet → Path keeps time order */ }
    }
    je.forEach(e => { e._pos = posByEvent[String(e.id)]; });

    const [cbp, nm, cal, diary] = selfScope ? await Promise.all([
      safe(sql`SELECT cbp.points_earned, cbp.completed_at, cb.block_type
               FROM course_block_progress cbp LEFT JOIN course_blocks cb ON cb.id = cbp.block_id
               WHERE cbp.user_id = ${me} AND cbp.completed_at >= ${fromIso} AND cbp.completed_at <= ${toIso}
               ORDER BY cbp.completed_at ASC`),
      safe(sql`SELECT id, type, label, valence, count, last_seen_at FROM nm_nodes
               WHERE user_id = ${me} AND last_seen_at >= ${fromIso} AND last_seen_at <= ${toIso}
               ORDER BY last_seen_at ASC`),
      safe(sql`SELECT id, title, event_type, date_key, done, done_at, created_at FROM calendar_events
               WHERE user_id = ${me} AND created_at >= ${fromIso} AND created_at <= ${toIso}
               ORDER BY created_at ASC`),
      safe(sql`SELECT id, text, comment, plus_count, minus_count, date_key, created_at FROM neuro_resource_diary
               WHERE user_id = ${me} AND created_at >= ${fromIso} AND created_at <= ${toIso}
               ORDER BY created_at ASC`)
    ]) : [[], [], [], []];

    // journey_links among the in-range events → per-event link list + flat list
    const idSet = new Set(je.map(e => String(e.id)));
    let rawLinks = [];
    if (je.length) {
      const ids = je.map(e => e.id);
      rawLinks = await safe(sql`SELECT event_a, event_b, kind, weight FROM journey_links
                                WHERE event_a = ANY(${ids}::bigint[]) OR event_b = ANY(${ids}::bigint[])`);
    }
    const linksByEvent = {};
    const flatLinks = [];
    rawLinks.forEach(l => {
      const a = String(l.event_a), b = String(l.event_b);
      if (!idSet.has(a) || !idSet.has(b)) return; // only links fully inside the window
      flatLinks.push({ a, b, kind: l.kind, weight: l.weight });
      (linksByEvent[a] = linksByEvent[a] || []).push({ to: b, kind: l.kind, weight: l.weight });
      (linksByEvent[b] = linksByEvent[b] || []).push({ to: a, kind: l.kind, weight: l.weight });
    });

    const layers = { practice:[], emotion:[], event:[], thought:[], sensation:[], insight:[], xp_gain:[], exercise:[] };

    // PR93: resolve course/block titles for course-linked events (block_done +
    // tool_task) so the timeline never shows a raw 'block_done' id. Caller's UI
    // language picks which title column to use.
    const uiLang = ['ru','en','es'].includes(String(req.query.lang || '')) ? String(req.query.lang) : 'ru';
    const pick = (ru, en, es) => (uiLang === 'en' ? (en || ru) : uiLang === 'es' ? (es || ru) : ru) || en || es || '';
    let blockMap = {};
    const blockIds = [...new Set(je.map(e => e.payload && e.payload.block_id).filter(v => v != null))];
    if (blockIds.length) {
      const brows = await safe(sql`SELECT b.id, b.order_idx, b.title_ru, b.title_en, b.title_es,
                                          c.name_ru, c.name_en, c.name_es
                                   FROM course_blocks b LEFT JOIN courses c ON c.id = b.course_id
                                   WHERE b.id = ANY(${blockIds}::bigint[])`);
      brows.forEach(b => { blockMap[String(b.id)] = b; });
    }
    function courseCtx(p) {
      const b = p && p.block_id != null ? blockMap[String(p.block_id)] : null;
      if (!b) return null;
      return {
        course: pick(b.name_ru, b.name_en, b.name_es),
        block: pick(b.title_ru, b.title_en, b.title_es),
        index: (b.order_idx != null ? b.order_idx + 1 : null)
      };
    }

    // Derive a human label for a journey event from its payload + kind.
    function jeLabel(e) {
      const p = e.payload || {};
      if (e.kind === 'sensation') {
        // PR#109 (#3): clean label like NeuroMap — just the sensation word(s), no
        // "@ грудь" mash and no comma pile-up. The body location lives in payload for
        // the tooltip. A neuromap 'area' node still falls back to its own label.
        const s = (p.sensation_labels || []).filter(Boolean).join(' · ') || p.label || '';
        return s || (p.body_locations || [])[0] || 'ощущение';
      }
      if (e.kind === 'practice') return p.practice_name || p.label || ('Практика' + (p.block_type ? ': ' + p.block_type : ''));
      if (e.kind === 'insight') return String(p.text || p.label || 'инсайт').slice(0, 90);
      if (e.kind === 'xp_gain') return '+' + (p.points || 0) + ' XP';
      if (e.kind === 'achievement') return p.title || 'достижение';
      if (e.kind === 'block_done') {
        // PR93: prefer the real block/course title; empty → frontend renders the
        // i18n meta-label ("Завершён блок курса"), never the raw kind.
        const ctx = courseCtx(p);
        if (ctx && ctx.block) return ctx.block;
        if (ctx && ctx.course) return ctx.course;
        return p.label || p.title || '';
      }
      return p.label || p.title || e.kind;
    }
    function jeItem(e) {
      const p = e.payload || {};
      const ctx = courseCtx(p);
      // PR94 (#4): standalone NeuroMap 'area' nodes are LIFE AREAS (сфера жизни /
      // Образы: relationships, work, health…), NOT body sensations. They were mapped
      // onto the sensation layer purely for the cyan colour, so the UI mislabelled
      // "отношения" as "Ощущение". Re-tag the KIND to 'life_area' (frontend shows
      // "Сфера жизни") while keeping the cyan layer. Real sensations arrive via
      // /api/neuromap/sensation (source 'sensation', sensation_labels) — untouched.
      // PR#109 (#3): only a LIFE-SPHERE area is «Сфера жизни». A body-location area
      // (area_kind:'body', e.g. грудная клетка) stays a body sensation, not "life area".
      const kind = (e.kind === 'sensation' && p.nm_type === 'area' && p.area_kind !== 'body') ? 'life_area' : e.kind;
      return {
        id: String(e.id), kind, layer: e.layer, source: p.source || e.kind,
        occurred_at: e.occurred_at, t: e.occurred_at,
        label: jeLabel(e), valence: p.valence || 'neutral',
        weight: p.weight || p.count || p.points || p.intensity || 1,
        session_id: e.session_id || null, // PR#109 (#3): group one flow as one chain
        position: e._pos != null ? e._pos : null, // PR#123 D1: authoritative order-it-was-felt
        nm_type: p.nm_type || null, area_kind: p.area_kind || null, // PR#109 (#4): NeuroMap colours
        payload: ctx ? Object.assign({}, p, { course_ctx: ctx }) : p,
        links: linksByEvent[String(e.id)] || []
      };
    }

    // Route journey events into layers by their `layer` field.
    const haveJE = { practice:false, emotion:false, event:false, thought:false, sensation:false, insight:false };
    je.forEach(e => {
      const layer = e.layer || nmTypeToJourney('').layer;
      if (e.kind === 'xp_gain' || e.layer === 'xp') return;            // xp handled below
      // PR#112 (#4): defensive — never surface a "Sensation: … @ …" mirror as an
      // insight node on the Path. Migration 042 deletes the backfilled ones, but this
      // also covers any that slip through (the genuine sensation already has its own
      // cyan node + blue body node, so the insight copy is always a duplicate).
      if (e.kind === 'insight' && /^\s*sensation\s*:/i.test(String((e.payload && e.payload.text) || ''))) return;
      if (e.kind === 'achievement') { layers.practice.push(jeItem(e)); haveJE.practice = true; return; }
      if (e.kind === 'block_done')  { layers.practice.push(jeItem(e)); haveJE.practice = true; return; }
      if (layers[layer]) { layers[layer].push(jeItem(e)); haveJE[layer] = true; }
    });

    // xp_gain — cumulative timeline. Prefer journey xp_gain/achievement events;
    // fall back to raw block points when the journey log has no xp yet.
    const xpItems = [];
    const jeXp = je.filter(e => e.kind === 'xp_gain' || e.layer === 'xp');
    const jeAch = je.filter(e => e.kind === 'achievement');
    if (jeXp.length) {
      jeXp.forEach(e => xpItems.push({ t: e.occurred_at, amount: (e.payload && e.payload.points) || 0 }));
    } else {
      cbp.forEach(r => xpItems.push({ t: r.completed_at, amount: r.points_earned || 0 }));
      jeAch.forEach(e => xpItems.push({ t: e.occurred_at, amount: (e.payload && e.payload.xp) || 0 }));
    }
    xpItems.sort((a, b) => new Date(a.t) - new Date(b.t));
    let cum = 0;
    xpItems.forEach(x => { cum += x.amount; layers.xp_gain.push({ t: x.t, amount: x.amount, cumulative: cum }); });

    // ── Legacy fallbacks (only when a layer has no journey events) ──
    if (!haveJE.practice) {
      cbp.forEach(r => layers.practice.push({ id: 'cbp_' + (r.block_id||r.completed_at), kind:'block_done', layer:'practice', source:'course_block', t: r.completed_at, occurred_at: r.completed_at, label: r.block_type || 'practice', valence:'neutral', weight: r.points_earned || 1, payload: r, links: [] }));
    }
    nm.forEach(n => {
      const map = { emotion:'emotion', thought:'thought', area:'sensation', cause:'event', event:'event' };
      const lyr = map[n.type]; if (!lyr) return;
      if (haveJE[lyr]) return; // journey already covers this layer
      // PR94 (#4): legacy 'area' nodes are life areas, not sensations — same re-tag.
      const kind = (n.type === 'area') ? 'life_area' : lyr;
      layers[lyr].push({ id: 'nm_' + n.id, kind, layer: lyr, source:'neuromap_legacy', t: n.last_seen_at, occurred_at: n.last_seen_at, label: n.label, valence: n.valence, weight: n.count || 1, payload: { label: n.label, valence: n.valence, nm_type: n.type, legacy: true }, links: [] });
    });
    // calendar — separate instrument, always include (not mirrored to journey)
    cal.forEach(c => layers.event.push({ id: 'cal_' + c.id, kind:'event', layer:'event', source:'calendar', t: c.created_at, occurred_at: c.created_at, label: c.title, valence:'neutral', weight: 1, payload: { title: c.title, event_type: c.event_type, date_key: c.date_key }, links: [] }));
    if (!haveJE.insight) {
      diary.forEach(d => {
        // PR#111 (#3): /api/neuromap/sensation also writes a "Sensation: … @ …" diary
        // row (kept for the recent-list UI). It used to surface here as a duplicate
        // INSIGHT star ("inside layer") on top of the real sensation/body nodes —
        // exactly the fragmentation Tahir saw. The sensation already has its own
        // journey events; skip its diary mirror so the path shows ONE chain.
        if (/^sensation\s*:/i.test(String(d.text || ''))) return;
        layers.insight.push({ id: 'diary_' + d.id, kind:'insight', layer:'insight', source:'diary_legacy', t: d.created_at, occurred_at: d.created_at, label: String(d.text || '').slice(0, 90), valence: (d.plus_count > d.minus_count ? 'positive' : (d.minus_count > d.plus_count ? 'negative' : 'neutral')), weight: ((d.plus_count || 0) + (d.minus_count || 0)) || 1, payload: { text: d.text, comment: d.comment }, links: [] });
      });
    }

    // Keep every layer chronological
    Object.keys(layers).forEach(k => layers[k].sort((a, b) => new Date(a.t) - new Date(b.t)));

    // Flat chronological event stream (everything except the xp curve) — used by
    // the tunnel/field views and the click-to-detail logic on the frontend.
    const events = [];
    ['practice','emotion','event','thought','sensation','insight','exercise'].forEach(k => {
      layers[k].forEach(it => events.push(Object.assign({ layer: k }, it)));
    });
    events.sort((a, b) => new Date(a.t) - new Date(b.t));

    // state aggregates → MVP visual rule (amplitude / density / brightness / spread)
    const emo = layers.emotion;
    const emoTotal = emo.length || 1;
    const positivity = emo.length ? emo.filter(e => e.valence === 'positive').length / emoTotal : 0.5;
    const turbulence = emo.length ? emo.filter(e => e.valence === 'negative').length / emoTotal : 0;
    const activity = layers.practice.length + layers.event.length + emo.length + layers.insight.length;
    const pracDays = new Set(layers.practice.map(p => String(p.t).slice(0, 10))).size;
    const consistency = clamp01(pracDays / Math.min(spanDays, 14));

    const aggregates = {
      positivity: +positivity.toFixed(3),
      turbulence: +turbulence.toFixed(3),
      activity,
      consistency: +consistency.toFixed(3),
      brightness: +clamp01(0.35 + 0.40 * positivity + 0.25 * consistency - 0.30 * turbulence).toFixed(3),
      amplitude:  +clamp01(0.20 + Math.min(1, activity / 40)).toFixed(3),
      density:    +clamp01(0.25 + 0.50 * turbulence + 0.30 * Math.min(1, activity / 60)).toFixed(3),
      spread:     +clamp01(0.30 + 0.50 * positivity - 0.40 * turbulence + 0.20 * consistency).toFixed(3)
    };

    // External Field overlays (PR5): thin-track markers on the same time axis,
    // ONLY for layers the user marked showOnPath, and ONLY events that pass the
    // per-layer significance threshold (PR FIX #2) — so the Path isn't buried in
    // constant solar-wind/phase noise. Each kept event carries a severity_color.
    let overlays = {};
    try {
      const subRows = await safe(sql`SELECT config FROM external_field_subscriptions WHERE user_id = ${me}`);
      const cfg = (subRows[0] && subRows[0].config) || {};
      const onPath = Object.keys(cfg).filter(k => cfg[k] && cfg[k].showOnPath && cfg[k].enabled !== false);
      if (onPath.length) {
        const ovRows = await safe(sql`SELECT id, layer, event_type, title, description, timestamp, severity, source, source_url, location_scope, raw_payload
                                      FROM external_signal_events
                                      WHERE (user_id IS NULL OR user_id = ${me})
                                        AND layer = ANY(${onPath}::text[])
                                        AND timestamp >= ${fromIso} AND timestamp <= ${toIso}
                                      ORDER BY timestamp ASC`);
        // BUG-28: seed empty arrays for every subscribed layer so Path toggles appear
        // even when the current window has zero passing events.
        onPath.forEach(k => { overlays[k] = overlays[k] || []; });
        ovRows.forEach(r => {
          const th = overlayThreshold(r);
          if (!th.pass) return;
          (overlays[r.layer] = overlays[r.layer] || []).push({
            id: String(r.id), layer: r.layer, event_type: r.event_type,
            title: r.title, description: r.description,
            timestamp: r.timestamp, t: r.timestamp,
            severity: r.severity, severity_color: th.color, source: r.source, source_url: r.source_url, scope: r.location_scope
          });
        });
      }
    } catch (e) { overlays = {}; }

    res.json({
      ok: true,
      range: { from: fromIso, to: toIso, period },
      layers,
      events,
      links: flatLinks,
      overlays,
      aggregates,
      totals: {
        xp_total: cum,
        practices: layers.practice.length,
        emotions: layers.emotion.length,
        events: layers.event.length,
        thoughts: layers.thought.length,
        sensations: layers.sensation.length,
        insights: layers.insight.length
      }
    });
  } catch (err) { console.error('GET me/evolution:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/users/me/evolution/backfill — one-time, idempotent seeding of the
// journey_events log from data the user created BEFORE Pack 31.5 hooks existed
// (NeuroMap nodes, sensation/diary entries). Without this, history added earlier
// stays invisible on the Evolution Path until the user re-enters it. Safe to run
// repeatedly: it only inserts journey_events that don't already exist (matched by
// nm_node_id / diary_id / block_id in payload).
app.post('/api/users/me/evolution/backfill', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const existing = await sql`SELECT kind, payload FROM journey_events WHERE user_id = ${me}`;
    const haveNm = new Set(), haveDiary = new Set(), haveBlock = new Set();
    existing.forEach(e => {
      const p = e.payload || {};
      if (p.nm_node_id != null) haveNm.add(String(p.nm_node_id));
      if (p.diary_id != null) haveDiary.add(String(p.diary_id));
      if (e.kind === 'block_done' && p.block_id != null) haveBlock.add(String(p.block_id));
    });

    let nmCount = 0, diaryCount = 0, blockCount = 0;

    // NeuroMap nodes → one event each at last_seen_at (best available timestamp)
    const nodes = await sql`SELECT id, type, label, valence, last_seen_at, metadata FROM nm_nodes WHERE user_id = ${me}`;
    for (const n of nodes) {
      if (haveNm.has(String(n.id))) continue;
      const { kind, layer } = nmTypeToJourney(n.type);
      // PR#111 (#3): carry area_kind so a body location (area_kind:'body') backfills
      // as a BLUE body node, not a lavender "life area". Without this the path
      // mislabelled позвоночник etc. as «Сфера жизни».
      const ak = (n.metadata && n.metadata.area_kind) || (n.type === 'area' ? 'sphere' : null);
      await logJourney(me, kind, layer, {
        label: n.label, valence: n.valence, nm_node_id: n.id, nm_type: n.type,
        area_kind: ak, source: 'backfill_neuromap'
      }, n.last_seen_at);
      nmCount++;
    }

    // Diary → insight events at their date_key
    const diary = await sql`SELECT id, text, comment, plus_count, minus_count, date_key, time, created_at FROM neuro_resource_diary WHERE user_id = ${me}`;
    for (const d of diary) {
      if (haveDiary.has(String(d.id))) continue;
      // PR#112 (#4): the "Sensation: … @ …" rows are mirrors of /api/neuromap/sensation
      // (kept only for the recent-list UI). They already have their own sensation +
      // body journey events, so backfilling them as `insight` events created a phantom
      // duplicate node on the Personal Path. Never backfill a sensation mirror.
      if (/^\s*sensation\s*:/i.test(String(d.text || ''))) continue;
      const occAt = d.date_key ? (d.date_key + (d.time && /^\d{2}:\d{2}/.test(d.time) ? 'T' + d.time : 'T12:00')) : d.created_at;
      const valence = (d.plus_count || 0) > (d.minus_count || 0) ? 'positive'
                    : ((d.minus_count || 0) > (d.plus_count || 0) ? 'negative' : 'neutral');
      await logJourney(me, 'insight', 'insight', {
        text: String(d.text || '').slice(0, 280), comment: d.comment || '',
        plus_count: d.plus_count || 0, minus_count: d.minus_count || 0,
        valence, date_key: d.date_key, diary_id: d.id, source: 'backfill_diary'
      }, occAt);
      diaryCount++;
    }

    // Course block completions → block_done events
    let blocks = [];
    try { blocks = await sql`SELECT block_id, course_id, points_earned, completed_at FROM course_block_progress WHERE user_id = ${me}`; } catch (e) { blocks = []; }
    for (const b of blocks) {
      if (haveBlock.has(String(b.block_id))) continue;
      await logJourney(me, 'block_done', 'practice', {
        course_id: b.course_id, block_id: b.block_id, points: b.points_earned || 1,
        source: 'backfill_course'
      }, b.completed_at);
      blockCount++;
    }

    res.json({ ok: true, backfilled: { neuromap: nmCount, diary: diaryCount, blocks: blockCount } });
  } catch (err) { console.error('POST evolution/backfill:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/admin/wipe-day?user_id=…&date=YYYY-MM-DD — superadmin tool to dispose
// of a tester's data for a single day (PR#112 #5: Tahir uses his own account as a test
// rig and wants today's NeuroMap/Path entries cleared after each round). Removes the
// day's journey_events, nm_nodes (+ orphaned nm_links), nm_session_nodes and the
// neuro_resource_diary rows for that user, so GET /api/neuromap and the Path come back
// empty for the date. Idempotent. Day is matched on both occurred/created time and the
// node freshness (last_seen) so a node re-touched that day is swept too.
app.delete('/api/admin/wipe-day', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    if (!caller || !['superadmin', 'founder'].includes(caller.role)) {
      return res.status(403).json({ error: 'superadmin only' });
    }
    // Target by user_id OR email (email saves the caller a uuid lookup).
    const qId = String(req.query.user_id || '').trim();
    const qEmail = String(req.query.email || '').trim().toLowerCase();
    const date = String(req.query.date || '').trim();
    if (!qId && !qEmail) return res.status(400).json({ error: 'user_id or email required' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
    const [tu] = qId
      ? await sql`SELECT id, email FROM users WHERE id = ${qId}`
      : await sql`SELECT id, email FROM users WHERE lower(email) = ${qEmail}`;
    if (!tu) return res.status(404).json({ error: 'user not found' });
    const targetId = tu.id;

    // nm_session_nodes created that day
    const sn = await sql`DELETE FROM nm_session_nodes
      WHERE user_id = ${targetId} AND created_at::date = ${date}::date RETURNING node_id`;
    // nm_nodes created OR last-seen that day, then sweep any nm_links that now dangle
    const nn = await sql`DELETE FROM nm_nodes
      WHERE user_id = ${targetId}
        AND (created_at::date = ${date}::date OR last_seen_at::date = ${date}::date) RETURNING id`;
    const ll = await sql`DELETE FROM nm_links l
      WHERE l.user_id = ${targetId}
        AND ( l.last_seen_at::date = ${date}::date
           OR NOT EXISTS (SELECT 1 FROM nm_nodes n WHERE n.id = l.from_node_id)
           OR NOT EXISTS (SELECT 1 FROM nm_nodes n WHERE n.id = l.to_node_id) ) RETURNING id`;
    // journey_events for that day (occurred OR created), then orphaned journey_links
    const je = await sql`DELETE FROM journey_events
      WHERE user_id = ${targetId}
        AND (occurred_at::date = ${date}::date OR created_at::date = ${date}::date) RETURNING id`;
    const jl = await sql`DELETE FROM journey_links jl
      WHERE NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_a)
         OR NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_b) RETURNING event_a`;
    // diary rows for that day
    const dr = await sql`DELETE FROM neuro_resource_diary
      WHERE user_id = ${targetId}
        AND (created_at::date = ${date}::date OR date_key = ${date}) RETURNING id`;
    // PR#114: chains that started that day, plus any chain emptied by the node sweep
    // above (nm_chain_nodes cascades on nm_nodes delete, leaving the chain orphaned).
    const ch = await sql`DELETE FROM nm_chains
      WHERE user_id = ${targetId}
        AND ( started_at::date = ${date}::date
           OR NOT EXISTS (SELECT 1 FROM nm_chain_nodes cn WHERE cn.chain_id = nm_chains.id) ) RETURNING id`;

    const counts = { nm_session_nodes: sn.length, nm_nodes: nn.length, nm_links: ll.length,
                     nm_chains: ch.length,
                     journey_events: je.length, journey_links: jl.length, neuro_resource_diary: dr.length };
    console.log('wipe-day', tu.email, date, JSON.stringify(counts));
    res.json({ ok: true, user: tu.email, date, deleted: counts });
  } catch (err) { console.error('DELETE /api/admin/wipe-day:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/admin/nm-node/:id/delete — superadmin tool to surgically remove ONE
// NeuroMap node and everything that hangs off it (PR#113 #4). Used from the node
// info popup to prune a junk/test concept without wiping a whole day. Deletes:
// the nm_nodes row, every nm_link touching it, its nm_session_nodes memberships,
// the journey_events that point at it (payload.nm_node_id) + any orphaned
// journey_links. Scoped to the node's OWNER (which, with ?email=, lets a superadmin
// clean another user's map — same gate as the v2/graph read). nm_node ids are uuids.
app.post('/api/admin/nm-node/:id/delete', requireAuth, async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  try {
    const nodeId = String(req.params.id || '').trim();
    if (!nodeId) return res.status(400).json({ error: 'node id required' });
    // Resolve the node + its owner (superadmin may target any user's node).
    const node = await sql`SELECT id, user_id, label, type FROM nm_nodes WHERE id = ${nodeId}::uuid`;
    if (!node.length) return res.status(404).json({ error: 'node not found' });
    const ownerId = node[0].user_id;
    // journey_events that reference this node (payload.nm_node_id is stored as text).
    // PR#125 (Issue 2): ALSO catch the legacy `nm_node_ids` ARRAY shape — but only drop
    // an array-event when this node is its LAST surviving member (excluding this node,
    // no other array element still exists), so deleting one node of a multi-node legacy
    // entry never erases an event whose other nodes remain. Mirrors migration 052.
    const je = await sql`DELETE FROM journey_events
      WHERE user_id = ${ownerId}
        AND (
          payload->>'nm_node_id' = ${nodeId}
          OR (
            payload ? 'nm_node_ids'
            AND payload->'nm_node_ids' @> ${JSON.stringify(nodeId)}::jsonb
            AND NOT EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(payload->'nm_node_ids') AS elem
              JOIN nm_nodes n ON n.id::text = elem WHERE elem <> ${nodeId}
            )
          )
        )
      RETURNING id`;
    const jl = je.length ? await sql`DELETE FROM journey_links jl
      WHERE NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_a)
         OR NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_b) RETURNING event_a` : [];
    const sn = await sql`DELETE FROM nm_session_nodes WHERE user_id = ${ownerId} AND node_id = ${nodeId}::uuid RETURNING node_id`;
    const ll = await sql`DELETE FROM nm_links WHERE user_id = ${ownerId}
      AND (from_node_id = ${nodeId}::uuid OR to_node_id = ${nodeId}::uuid) RETURNING id`;
    // PR#114: drop the node's chain memberships, then prune any chain it emptied.
    const cnd = await sql`DELETE FROM nm_chain_nodes WHERE node_id = ${nodeId}::uuid RETURNING chain_id`;
    const ocd = await sql`DELETE FROM nm_chains WHERE user_id = ${ownerId}
      AND NOT EXISTS (SELECT 1 FROM nm_chain_nodes cn WHERE cn.chain_id = nm_chains.id) RETURNING id`;
    const nn = await sql`DELETE FROM nm_nodes WHERE id = ${nodeId}::uuid RETURNING id`;
    const deleted = { nm_nodes: nn.length, nm_links: ll.length, nm_session_nodes: sn.length,
                      nm_chain_nodes: cnd.length, nm_chains_pruned: ocd.length,
                      journey_events: je.length, journey_links: jl.length };
    console.log('nm-node-delete', caller.id, '→', nodeId, node[0].label, JSON.stringify(deleted));
    res.json({ ok: true, node_id: nodeId, label: node[0].label, deleted });
  } catch (err) { console.error('POST /api/admin/nm-node/:id/delete:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/me/journey-event/:id/delete — delete ONE Personal-Path event (PR#123 D3).
// The owner may delete their own event; a superadmin may delete anyone's. Removes the
// journey_event + any journey_links it dangles, and — when the event's NeuroMap node is
// now referenced by NO other event (truly orphaned) — cascades that node off nm_nodes/
// nm_links/nm_session_nodes/nm_chain_nodes (+ prunes a chain it empties) so the Path AND
// the NeuroMap both lose it. A node still shared by other events (a recurring concept) is
// kept — deleting one occurrence must not erase the whole gestalt.
app.post('/api/me/journey-event/:id/delete', requireAuth, async (req, res) => {
  try {
    const eid = parseInt(req.params.id, 10);
    if (!eid) return res.status(400).json({ error: 'event id required' });
    const rows = await sql`SELECT id, user_id, payload FROM journey_events WHERE id = ${eid}`;
    if (!rows.length) return res.status(404).json({ error: 'event not found' });
    const ev = rows[0];
    // authz: owner OR superadmin (checked inline so we never pre-write a 403 for the owner)
    if (String(ev.user_id) !== String(req.user.id)) {
      const sa = await sql`SELECT 1 FROM users WHERE id = ${req.user.id} AND role = 'superadmin'`;
      if (!sa.length) return res.status(403).json({ error: 'Forbidden' });
    }
    const owner = ev.user_id;
    const nmNodeId = ev.payload && ev.payload.nm_node_id != null ? String(ev.payload.nm_node_id) : null;
    await sql`DELETE FROM journey_events WHERE id = ${eid}`;
    await sql`DELETE FROM journey_links jl
      WHERE NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_a)
         OR NOT EXISTS (SELECT 1 FROM journey_events e WHERE e.id = jl.event_b)`;
    let nodeDeleted = false;
    if (nmNodeId && /^[0-9a-f-]{36}$/i.test(nmNodeId)) {   // real uuid + no other event refs it
      try {
        const still = await sql`SELECT 1 FROM journey_events WHERE payload->>'nm_node_id' = ${nmNodeId} LIMIT 1`;
        if (!still.length) {
          await sql`DELETE FROM nm_session_nodes WHERE node_id = ${nmNodeId}::uuid`;
          await sql`DELETE FROM nm_links WHERE from_node_id = ${nmNodeId}::uuid OR to_node_id = ${nmNodeId}::uuid`;
          await sql`DELETE FROM nm_chain_nodes WHERE node_id = ${nmNodeId}::uuid`;
          await sql`DELETE FROM nm_chains WHERE user_id = ${owner}
            AND NOT EXISTS (SELECT 1 FROM nm_chain_nodes cn WHERE cn.chain_id = nm_chains.id)`;
          await sql`DELETE FROM nm_nodes WHERE id = ${nmNodeId}::uuid`;
          nodeDeleted = true;
        }
      } catch (e) { /* node cascade is best-effort; the event itself is already gone */ }
    }
    res.json({ ok: true, deleted_event: eid, node_deleted: nodeDeleted });
  } catch (err) { console.error('POST /api/me/journey-event/:id/delete:', err); res.status(500).json({ error: err.message }); }
});

// ── PR7: Collective Path of Development ──────────────────────────────────────
// Every user as a parallel "spine" on a shared time axis, starting at their
// registration. Superadmin always sees it; regular users only once published.
async function getCollectivePublished() {
  try {
    const rows = await sql`SELECT value FROM system_settings WHERE key = 'collective_path_published'`;
    return !!(rows[0] && rows[0].value && rows[0].value.published);
  } catch (e) { return false; }
}
// GET /api/admin/collective-path?from=&to=&overlay=sun,earth
app.get('/api/admin/collective-path', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    const isSuper = !!caller && ['superadmin', 'founder'].includes(caller.role);
    const published = await getCollectivePublished();
    if (!isSuper && !published) return res.status(403).json({ error: 'Not published' });

    let toD = new Date(); let fromD = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    if (req.query.from) { const d = new Date(req.query.from); if (!isNaN(d.getTime())) fromD = d; }
    if (req.query.to)   { const d = new Date(req.query.to);   if (!isNaN(d.getTime())) toD = d; }
    const fromIso = fromD.toISOString(), toIso = toD.toISOString();
    const safe = (p) => p.then(r => r).catch(() => []);

    // users (bounded). Active accounts with a registration date.
    const users = await safe(sql`SELECT id, COALESCE(display_name, split_part(email,'@',1)) AS name,
        created_at, location_lat AS lat, location_lon AS lon, location_city AS city, location_country AS country
      FROM users WHERE created_at IS NOT NULL AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 200`);
    const uids = users.map(u => u.id);
    let evRows = [], linkRows = [], teamRows = [];
    if (uids.length) {
      // cap total events for safety; newest within window per the index order
      evRows = await safe(sql`SELECT id, user_id, kind, layer, payload, occurred_at FROM journey_events
        WHERE user_id = ANY(${uids}::uuid[]) AND occurred_at >= ${fromIso} AND occurred_at <= ${toIso}
        ORDER BY occurred_at ASC LIMIT 8000`);
      const eids = evRows.map(e => e.id);
      if (eids.length) {
        linkRows = await safe(sql`SELECT event_a, event_b, kind, weight FROM journey_links
          WHERE event_a = ANY(${eids}::bigint[]) OR event_b = ANY(${eids}::bigint[])`);
      }
      teamRows = await safe(sql`SELECT t.id, t.name, t.kind, tm.user_id, tm.role
        FROM teams t JOIN team_members tm ON tm.team_id = t.id
        WHERE tm.user_id = ANY(${uids}::uuid[])`);
    }
    function jeLabel(e) {
      const p = e.payload || {};
      // PR94 (#4): area-origin "sensation" rows carry their content in p.label
      // ("отношения"); fall back to it instead of the bare "ощущение" placeholder.
      if (e.kind === 'sensation') return ((p.sensation_labels || []).join(', ') || p.label || 'ощущение');
      if (e.kind === 'practice') return p.practice_name || p.label || 'practice';
      if (e.kind === 'insight') return String(p.text || p.label || 'insight').slice(0, 60);
      if (e.kind === 'xp_gain') return '+' + (p.points || 0) + ' XP';
      return p.label || p.title || e.kind;
    }
    const evByUser = {};
    evRows.forEach(e => {
      const k = String(e.user_id);
      const p = e.payload || {};
      // PR#109 (#3): only a LIFE-SPHERE area is «Сфера жизни». A body-location area
      // (area_kind:'body', e.g. грудная клетка) stays a body sensation, not "life area".
      const kind = (e.kind === 'sensation' && p.nm_type === 'area' && p.area_kind !== 'body') ? 'life_area' : e.kind;
      (evByUser[k] = evByUser[k] || []).push({ id: String(e.id), kind, layer: e.layer,
        t: e.occurred_at, occurred_at: e.occurred_at, label: jeLabel(e),
        valence: (e.payload && e.payload.valence) || 'neutral' });
    });
    const idSet = new Set(evRows.map(e => String(e.id)));
    const links = [];
    linkRows.forEach(l => { const a = String(l.event_a), b = String(l.event_b); if (idSet.has(a) && idSet.has(b)) links.push({ a, b, kind: l.kind, weight: l.weight }); });
    const teams = {};
    teamRows.forEach(r => {
      const id = String(r.id);
      if (!teams[id]) teams[id] = { id, name: r.name, kind: r.kind || 'team', members: [] };
      teams[id].members.push({ user_id: String(r.user_id), role: r.role || 'member' });
    });

    // External Field overlays for the layers requested (global signals only here).
    const layers = String(req.query.overlay || '').split(',').map(s => s.trim()).filter(s => /^[a-z]+$/.test(s));
    let external_overlays = {};
    if (layers.length) {
      const ovRows = await safe(sql`SELECT id, layer, event_type, title, description, timestamp, severity, source, source_url
        FROM external_signal_events WHERE user_id IS NULL AND layer = ANY(${layers}::text[])
          AND timestamp >= ${fromIso} AND timestamp <= ${toIso} ORDER BY timestamp ASC LIMIT 2000`);
      ovRows.forEach(r => { const th = overlayThreshold(r); if (!th.pass) return; (external_overlays[r.layer] = external_overlays[r.layer] || []).push({
        id: String(r.id), layer: r.layer, event_type: r.event_type, title: r.title,
        t: r.timestamp, timestamp: r.timestamp, severity: r.severity, severity_color: th.color, source: r.source, source_url: r.source_url }); });
    }

    // PR10: geo distance (km) of every user to the CALLER, so the client layout
    // can order family/team blocks and loners by real-world proximity (Haversine).
    function haversineKm(la1, lo1, la2, lo2) {
      if (la1 == null || lo1 == null || la2 == null || lo2 == null) return null;
      const R = 6371, toR = Math.PI / 180;
      const dLa = (la2 - la1) * toR, dLo = (lo2 - lo1) * toR;
      const a = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * toR) * Math.cos(la2 * toR) * Math.sin(dLo / 2) ** 2;
      return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
    }
    const anchor = users.find(u => String(u.id) === String(me)) || null;
    const aLat = anchor ? anchor.lat : null, aLon = anchor ? anchor.lon : null;

    res.json({
      ok: true, published, is_superadmin: isSuper,
      range: { from: fromIso, to: toIso },
      users: users.map(u => ({ id: String(u.id), name: u.name, created_at: u.created_at,
        lat: u.lat, lon: u.lon, city: u.city, country: u.country,
        dist: haversineKm(aLat, aLon, u.lat, u.lon),
        events: evByUser[String(u.id)] || [] })),
      links, teams: Object.values(teams), external_overlays
    });
  } catch (err) { console.error('GET /api/admin/collective-path:', err); res.status(500).json({ error: err.message }); }
});
// POST /api/admin/collective-path/publish { published: bool } — superadmin only
app.post('/api/admin/collective-path/publish', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    if (!caller || !['superadmin', 'founder'].includes(caller.role)) return res.status(403).json({ error: 'Forbidden' });
    const published = !!(req.body && req.body.published);
    await sql`INSERT INTO system_settings (key, value, updated_at)
      VALUES ('collective_path_published', ${JSON.stringify({ published })}::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET value = ${JSON.stringify({ published })}::jsonb, updated_at = now()`;
    res.json({ ok: true, published });
  } catch (err) { console.error('POST collective-path/publish:', err); res.status(500).json({ error: err.message }); }
});
// GET /api/collective-path/status — is the collective path published? (for subtab gating)
app.get('/api/collective-path/status', async (req, res) => {
  try { res.json({ ok: true, published: await getCollectivePublished() }); }
  catch (err) { res.json({ ok: true, published: false }); }
});

// GET /api/admin/journeys — list all users with progress summary (admin only)
app.get('/api/admin/journeys', requireAuth, async (req, res) => {
  try {
    const callerId = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${callerId}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const rows = await sql`
      SELECT u.id, u.display_name, u.email, u.role, u.created_at, u.profile_public,
             (SELECT COALESCE(SUM(points_earned),0)::int FROM course_block_progress WHERE user_id = u.id) AS xp_blocks,
             (SELECT COALESCE(SUM(a.xp_reward),0)::int FROM user_achievements ua JOIN achievements a ON a.id = ua.achievement_id WHERE ua.user_id = u.id) AS xp_ach,
             (SELECT COUNT(*)::int FROM course_block_progress WHERE user_id = u.id) AS blocks_done,
             (SELECT COUNT(DISTINCT course_id)::int FROM course_block_progress WHERE user_id = u.id) AS courses_touched,
             (SELECT MAX(completed_at) FROM course_block_progress WHERE user_id = u.id) AS last_active,
             (SELECT COUNT(*)::int FROM user_achievements WHERE user_id = u.id) AS badges_count
      FROM users u
      WHERE u.deleted_at IS NULL
      ORDER BY (
        (SELECT COALESCE(SUM(points_earned),0) FROM course_block_progress WHERE user_id = u.id) +
        (SELECT COALESCE(SUM(a.xp_reward),0) FROM user_achievements ua JOIN achievements a ON a.id = ua.achievement_id WHERE ua.user_id = u.id)
      ) DESC, u.created_at DESC
      LIMIT 500
    `;
    res.json({ users: rows.map(r => ({ ...r, total_xp: (r.xp_blocks||0) + (r.xp_ach||0) })) });
  } catch (err) { console.error('GET admin/journeys:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/admin/journeys/:userId — detailed view of one user's journey
app.get('/api/admin/journeys/:userId', requireAuth, async (req, res) => {
  try {
    const callerId = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${callerId}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const uid = req.params.userId;
    const courses = await sql`
      SELECT c.id, c.slug, c.name_ru, c.name_en, c.name_es,
             (SELECT COUNT(*) FROM course_blocks WHERE course_id = c.id) AS total_blocks,
             (SELECT COUNT(*) FROM course_block_progress WHERE user_id = ${uid} AND course_id = c.id) AS done_blocks
      FROM courses c
      WHERE c.is_published = true OR EXISTS (SELECT 1 FROM course_block_progress WHERE user_id = ${uid} AND course_id = c.id)
      ORDER BY c.order_idx ASC, c.id DESC
    `;
    const recent = await sql`
      SELECT cbp.*, cb.title_ru AS block_title, cb.block_type
      FROM course_block_progress cbp
      LEFT JOIN course_blocks cb ON cb.id = cbp.block_id
      WHERE cbp.user_id = ${uid}
      ORDER BY cbp.completed_at DESC LIMIT 50
    `;
    const badges = await sql`
      SELECT a.* FROM user_achievements ua JOIN achievements a ON a.id = ua.achievement_id
      WHERE ua.user_id = ${uid} ORDER BY ua.earned_at DESC
    `;
    res.json({ courses, recent, badges });
  } catch (err) { console.error('GET journey detail:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/admin/users/:id/xp — grant manual XP bonus (admin only)
// Records as a synthetic course_block_progress row with block_id = NULL would
// fail FK; we instead use a dedicated bonus achievement on the fly.
app.post('/api/admin/users/:id/xp', requireAuth, async (req, res) => {
  try {
    const callerId = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${callerId}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const targetId = req.params.id;
    const amount = parseInt(req.body?.amount, 10) || 0;
    const reason = String(req.body?.reason || 'manual bonus');
    if (!amount || amount < 1) return res.status(400).json({ error: 'amount must be > 0' });
    // Ensure a one-off bonus achievement record per grant
    const slug = 'bonus_' + Date.now() + '_' + Math.floor(Math.random()*1000);
    const [ach] = await sql`INSERT INTO achievements
      (slug, title_ru, title_en, title_es, description_ru, badge_emoji, xp_reward, condition_kind, author_id)
      VALUES (${slug}, ${'⭐ ' + reason}, ${'⭐ ' + reason}, ${'⭐ ' + reason},
              ${'Бонус от админа: ' + reason}, '⭐', ${amount}, 'admin_bonus', ${callerId})
      RETURNING *`;
    await sql`INSERT INTO user_achievements (user_id, achievement_id) VALUES (${targetId}, ${ach.id})
              ON CONFLICT DO NOTHING`;
    await notifyUser(targetId, 'achievement', { slug, title: ach.title_ru, emoji: '⭐', xp: amount });
    res.json({ ok: true, granted_xp: amount, achievement_id: ach.id });
  } catch (err) { console.error('grant xp:', err); res.status(500).json({ error: err.message }); }
});

// ── 🅴 Admin: mark course-block completion for any user (or self) ────────────
// Resolve ':userId' — the literal 'me' (or the caller's own id) maps to the admin.
function resolveTargetUser(req) {
  const callerId = req.user.sub || req.user.id;
  const raw = req.params.userId;
  return (raw === 'me' || raw === callerId) ? callerId : raw;
}

// GET /api/admin/users/:userId/courses/:courseId/completions — the user's
// per-block completion state for a course (admin only). Powers the checkbox grid.
app.get('/api/admin/users/:userId/courses/:courseId/completions', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const targetId = resolveTargetUser(req);
    const courseId = parseInt(req.params.courseId, 10);
    const blocks = await sql`SELECT id, order_idx, block_type, title_ru, title_en, title_es, points, parent_block_id, tool_kind
                             FROM course_blocks WHERE course_id = ${courseId} ORDER BY order_idx ASC, id ASC`;
    const progress = await sql`SELECT block_id, points_earned, completed_at, response
                               FROM course_block_progress WHERE user_id = ${targetId} AND course_id = ${courseId}`;
    res.json({ blocks, progress });
  } catch (err) { console.error('GET completions:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/admin/users/:userId/blocks/:blockId/completion — set/clear completion.
// body { completed: bool, completed_at?: iso, note?: string }. Awards XP + logs a
// back-dated journey event so it surfaces in Evolution Path + the Path Map.
app.post('/api/admin/users/:userId/blocks/:blockId/completion', requireAuth, async (req, res) => {
  try {
    if (!await callerIsAdmin(req)) return res.status(403).json({ error: 'Forbidden' });
    const targetId = resolveTargetUser(req);
    const blockId = parseInt(req.params.blockId, 10);
    const { completed, completed_at, note } = req.body || {};
    const [block] = await sql`SELECT * FROM course_blocks WHERE id = ${blockId}`;
    if (!block) return res.status(404).json({ error: 'Block not found' });
    const courseId = block.course_id;
    const points = parseInt(block.points, 10) || 0;

    if (completed === false) {
      await sql`DELETE FROM course_block_progress WHERE user_id = ${targetId} AND block_id = ${blockId}`;
      return res.json({ ok: true, completed: false, block_id: blockId });
    }

    // Validate/normalise an optional back-date; default to now().
    let whenIso = null;
    if (completed_at) { const d = new Date(completed_at); if (!isNaN(d.getTime())) whenIso = d.toISOString(); }
    const resp = { admin_marked: true, marked_by: req.user.sub || req.user.id, note: note || '' };

    if (whenIso) {
      await sql`INSERT INTO course_block_progress (user_id, course_id, block_id, response, points_earned, completed_at)
                VALUES (${targetId}, ${courseId}, ${blockId}, ${JSON.stringify(resp)}::jsonb, ${points}, ${whenIso})
                ON CONFLICT (user_id, block_id) DO UPDATE
                  SET response = EXCLUDED.response, points_earned = EXCLUDED.points_earned, completed_at = EXCLUDED.completed_at`;
    } else {
      await sql`INSERT INTO course_block_progress (user_id, course_id, block_id, response, points_earned)
                VALUES (${targetId}, ${courseId}, ${blockId}, ${JSON.stringify(resp)}::jsonb, ${points})
                ON CONFLICT (user_id, block_id) DO UPDATE
                  SET response = EXCLUDED.response, points_earned = EXCLUDED.points_earned, completed_at = now()`;
    }

    // Journey event (back-dated) so XP + the timeline reflect the admin mark.
    try {
      await logJourney(targetId, 'block_done', 'practice', {
        course_id: courseId, block_id: blockId, block_type: block.block_type,
        points: points, admin_marked: true, note: note || ''
      }, whenIso);
    } catch (jeErr) { console.warn('admin completion journey:', jeErr.message); }

    res.json({ ok: true, completed: true, block_id: blockId, points_earned: points, completed_at: whenIso });
  } catch (err) { console.error('POST completion:', err); res.status(500).json({ error: err.message }); }
});

// Helper: insert a notification but respect the recipient's per-kind mute list.
// Returns true if inserted, false if user has muted this kind.
async function notifyUser(userId, kind, payload) {
  try {
    const [u] = await sql`SELECT notifications_enabled, notif_mute FROM users WHERE id = ${userId}`;
    if (!u) return false;
    if (u.notifications_enabled === false) return false;
    if (Array.isArray(u.notif_mute) && u.notif_mute.includes(kind)) return false;
    await sql`INSERT INTO notifications (user_id, kind, payload) VALUES (${userId}, ${kind}, ${JSON.stringify(payload)}::jsonb)`;
    return true;
  } catch (e) { console.warn('notifyUser:', e.message); return false; }
}

// Helper: award an achievement by slug if user doesn't have it yet.
// Pushes the slug into `out` if granted (so the caller can return it).
async function tryAwardAchievement(userId, slug, out) {
  const [ach] = await sql`SELECT id, badge_emoji, title_ru, xp_reward FROM achievements WHERE slug = ${slug}`;
  if (!ach) return;
  const [existing] = await sql`SELECT 1 FROM user_achievements WHERE user_id = ${userId} AND achievement_id = ${ach.id}`;
  if (existing) return;
  await sql`INSERT INTO user_achievements (user_id, achievement_id) VALUES (${userId}, ${ach.id}) ON CONFLICT DO NOTHING`;
  await notifyUser(userId, 'achievement', { slug, title: ach.title_ru, emoji: ach.badge_emoji, xp: ach.xp_reward });
  // Journey + team broadcast
  try {
    await sql`INSERT INTO journey_events (user_id, kind, layer, payload, occurred_at)
              VALUES (${userId}, 'achievement', 'practice',
                      ${JSON.stringify({ slug, title: ach.title_ru, emoji: ach.badge_emoji, xp: ach.xp_reward })}::jsonb, now())`;
  } catch (e) { console.warn('journey log ach:', e.message); }
  await broadcastToTeams(userId, 'achievement_earned',
    { user_id: userId, slug, title: ach.title_ru, emoji: ach.badge_emoji });
  // Broadcast peer_achievement (respects each recipient's notif_mute)
  const [usr] = await sql`SELECT display_name, profile_public FROM users WHERE id = ${userId}`;
  if (usr && usr.profile_public) {
    await sql`INSERT INTO notifications (user_id, kind, payload)
              SELECT id, 'peer_achievement', ${JSON.stringify({ user_id: userId, user_name: usr.display_name, slug, title: ach.title_ru, emoji: ach.badge_emoji })}::jsonb
              FROM users WHERE notifications_enabled = true AND deleted_at IS NULL AND id <> ${userId}
                AND NOT ('peer_achievement' = ANY(COALESCE(notif_mute, '{}'::text[])))`;
  }
  if (out) out.push(slug);
}

// ══════════════════════════════════════════════════════════════════
// PACK 25: DOMunity — community layer (DMs, feed, notifications, profiles)
// ══════════════════════════════════════════════════════════════════

// User search / profile lookup
app.get('/api/users/search', requireAuth, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (q.length < 2) return res.json({ users: [] });
    const rows = await sql`
      SELECT id, display_name, role, profile_public
      FROM users
      WHERE deleted_at IS NULL
        AND LOWER(display_name) LIKE ${'%' + q + '%'}
        AND id <> ${req.user.sub || req.user.id}
        AND profile_public = true
      LIMIT 25
    `;
    res.json({ users: rows });
  } catch (err) { console.error('user search:', err); res.status(500).json({ error: err.message }); }
});

app.get('/api/users/:id/profile', requireAuth, async (req, res) => {
  try {
    const [u] = await sql`SELECT id, display_name, role, bio, profile_public, created_at FROM users WHERE id = ${req.params.id}`;
    if (!u) return res.status(404).json({ error: 'Not found' });
    const isAdmin = false; // Account management does not grant private profile access.
    const isSelf = (req.user.sub || req.user.id) === req.params.id;
    if (!u.profile_public && !isAdmin && !isSelf) {
      return res.json({ user: { id: u.id, display_name: u.display_name, profile_public: false } });
    }
    res.json({ user: u });
  } catch (err) { console.error('GET profile:', err); res.status(500).json({ error: err.message }); }
});

app.patch('/api/users/me/profile', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const { display_name, bio, profile_public, notifications_enabled } = req.body || {};
    const [updated] = await sql`UPDATE users SET
      display_name = COALESCE(${display_name}, display_name),
      bio = COALESCE(${bio}, bio),
      profile_public = COALESCE(${profile_public !== undefined ? !!profile_public : null}, profile_public),
      notifications_enabled = COALESCE(${notifications_enabled !== undefined ? !!notifications_enabled : null}, notifications_enabled),
      updated_at = now()
      WHERE id = ${userId} RETURNING id, display_name, email, role, bio, profile_public, notifications_enabled`;
    res.json({ user: updated });
  } catch (err) { console.error('PATCH profile:', err); res.status(500).json({ error: err.message }); }
});

// ── DM threads + messages ──
function orderedPair(a, b) { return a < b ? [a, b] : [b, a]; }

app.get('/api/dm/threads', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rows = await sql`
      SELECT t.*,
        ua.display_name AS user_a_name, ub.display_name AS user_b_name,
        settings.folder_id, COALESCE(settings.hidden,false) AS hidden,
        (SELECT body FROM dm_messages m WHERE thread_id = t.id AND deleted_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM dom_hidden_messages h WHERE h.user_id=${me} AND h.kind='dm'
            AND h.conversation_id=t.id AND h.message_id=m.id::text) ORDER BY created_at DESC LIMIT 1) AS last_body,
        (SELECT COUNT(*) FROM dm_messages WHERE thread_id = t.id AND sender_id <> ${me} AND read_at IS NULL AND deleted_at IS NULL) AS unread
      FROM dm_threads t
      JOIN users ua ON ua.id = t.user_a
      JOIN users ub ON ub.id = t.user_b
      LEFT JOIN dom_conversation_settings settings ON settings.kind='dm' AND settings.conversation_id=t.id AND settings.user_id=${me}
      WHERE t.user_a = ${me} OR t.user_b = ${me}
      ORDER BY t.last_message_at DESC
    `;
    res.json({ threads: rows });
  } catch (err) { console.error('GET dm threads:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/dm/threads', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const { peer_id } = req.body || {};
    if (!peer_id || peer_id === me) return res.status(400).json({ error: 'valid peer_id required' });
    const [a, b] = orderedPair(me, peer_id);
    const [existing] = await sql`SELECT id FROM dm_threads WHERE user_a = ${a} AND user_b = ${b}`;
    if (existing) return res.json({ thread_id: existing.id, created: false });
    const [row] = await sql`INSERT INTO dm_threads (user_a, user_b) VALUES (${a}, ${b}) RETURNING id`;
    res.json({ thread_id: row.id, created: true });
  } catch (err) { console.error('POST dm thread:', err); res.status(500).json({ error: err.message }); }
});

// An opt-in agent in a direct conversation uses the existing room transport.
app.post('/api/dm/threads/:id/agent-room', requireAuth, async (req,res) => {
  if(req.monadReadonly)return res.status(403).json({error:'Forbidden'});
  const me=req.user.sub||req.user.id;
  const tid=Number(req.params.id);
  if(!Number.isSafeInteger(tid)||tid<1)return res.status(400).json({error:'Invalid thread'});
  try{
    const [thread]=await sql`SELECT id,user_a,user_b FROM dm_threads WHERE id=${tid} AND (user_a=${me} OR user_b=${me})`;
    if(!thread)return res.status(404).json({error:'Thread not found'});
    const [room]=await sql`INSERT INTO chat_rooms(slug,name,created_by,dm_thread_id)
      VALUES (${'direct-conversation-'+tid},'Direct conversation',${me},${tid})
      ON CONFLICT(dm_thread_id) DO UPDATE SET dm_thread_id=EXCLUDED.dm_thread_id RETURNING id`;
    await sql`INSERT INTO chat_room_members(room_id,user_id,role)
      VALUES (${room.id},${thread.user_a},'admin'),(${room.id},${thread.user_b},'admin') ON CONFLICT DO NOTHING`;
    res.json({room_id:room.id});
  }catch(error){console.error('[dm agent room]',error.code||'unavailable');res.status(500).json({error:'Agent room unavailable'});}
});

app.get('/api/dm/threads/:id/messages', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const [t] = await sql`SELECT * FROM dm_threads WHERE id = ${tid} AND (user_a = ${me} OR user_b = ${me})`;
    if (!t) return res.status(404).json({ error: 'Thread not found or no access' });
    const msgs = await sql`SELECT id,thread_id,sender_id,body,attachments,read_at,created_at,edited_at
      FROM dm_messages m WHERE thread_id = ${tid} AND deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM dom_hidden_messages h WHERE h.user_id=${me} AND h.kind='dm'
          AND h.conversation_id=${tid} AND h.message_id=m.id::text) ORDER BY created_at DESC, id DESC LIMIT 200`;
    // Mark incoming as read
    await sql`UPDATE dm_messages SET read_at = now() WHERE thread_id = ${tid} AND sender_id <> ${me} AND read_at IS NULL`;
    const [room]=await sql`SELECT id FROM chat_rooms WHERE dm_thread_id=${tid}`;
    const agentReplies=room?await domMonadV07.roomReplies({sql,roomId:room.id}).catch(()=>[]):[];
    res.json({thread:t,agent_room_id:room?.id||null,messages:msgs.concat(await domChatControls.hidePersonalMessages(sql,me,'dm',tid,agentReplies)).sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)).slice(-200)});
  } catch (err) { console.error('GET dm messages:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/dm/threads/:id/messages', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const tid = parseInt(req.params.id, 10);
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    let attachment;
    try { attachment=domChatControls.parseAttachment(req.body?.attachment); }
    catch (error) { return res.status(400).json({error:error.message}); }
    if ((!body && !attachment) || body.length>8000) return res.status(400).json({error:'Invalid message'});
    const attachments=attachment ? [{name:attachment.name,size:attachment.size}] : [];
    const [t] = await sql`SELECT * FROM dm_threads WHERE id = ${tid} AND (user_a = ${me} OR user_b = ${me})`;
    if (!t) return res.status(404).json({ error: 'Thread not found or no access' });
    const [row] = await sql`INSERT INTO dm_messages (thread_id,sender_id,body,attachments,attachment_data)
      VALUES (${tid},${me},${body},${JSON.stringify(attachments)}::jsonb,${attachment?.base64||null})
      RETURNING id,thread_id,sender_id,body,attachments,read_at,created_at,edited_at`;
    await sql`UPDATE dm_threads SET last_message_at = now() WHERE id = ${tid}`;
    // Only explicit mentions typed after the invitation enter the agent transport.
    if(req.body?.forwarded!==true && /(?:^|\s)@[a-z0-9_]+/i.test(String(body))){
      try{
        const [room]=await sql`SELECT id FROM chat_rooms WHERE dm_thread_id=${tid}`;
        if(room){
          const [entry]=await sql`INSERT INTO chat_room_messages(room_id,sender_id,body)
            VALUES(${room.id},${me},${String(body)}) RETURNING id`;
          await domMonadV07.recordRoomMessage({sql,roomId:room.id,messageId:entry.id,body:String(body)});
        }
      }catch(error){console.warn('[dm agent dispatch]',error.code||'unavailable');}
    }
    // Notification for recipient
    const recipient = t.user_a === me ? t.user_b : t.user_a;
    await notifyUser(recipient, 'dm', { thread_id: tid, from: me, preview: (body || attachment?.name || '').slice(0,80) });
    res.status(201).json({ message: row });
  } catch (err) { console.error('POST dm message:', err); res.status(500).json({ error: err.message }); }
});

// ── Feed posts ──
app.get('/api/feed/posts', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT p.*, u.display_name AS author_name,
        (SELECT COUNT(*) FROM feed_reactions WHERE target_type = 'post' AND target_id = p.id) AS reaction_count,
        (SELECT COUNT(*) FROM feed_comments WHERE post_id = p.id) AS comment_count
      FROM feed_posts p
      LEFT JOIN users u ON u.id = p.author_id
      ORDER BY p.is_pinned DESC, p.created_at DESC LIMIT 100
    `;
    res.json({ posts: rows });
  } catch (err) { console.error('GET feed:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/feed/posts', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const [user] = await sql`SELECT role FROM users WHERE id = ${userId}`;
    if (!user || !['superadmin','founder','admin'].includes(user.role)) return res.status(403).json({ error: 'Admin only' });
    const { title, body, cover_url, is_pinned } = req.body || {};
    if (!body || !String(body).trim()) return res.status(400).json({ error: 'body required' });
    const [row] = await sql`INSERT INTO feed_posts (author_id, title, body, cover_url, is_pinned)
                            VALUES (${userId}, ${title||''}, ${body}, ${cover_url||''}, ${!!is_pinned}) RETURNING *`;
    // Broadcast notification to all users with notifications enabled
    await sql`INSERT INTO notifications (user_id, kind, payload)
              SELECT id, 'feed_post', ${JSON.stringify({ post_id: row.id, title: title||'', preview: String(body).slice(0, 100) })}::jsonb
              FROM users WHERE notifications_enabled = true AND deleted_at IS NULL AND id <> ${userId}
                AND NOT ('feed_post' = ANY(COALESCE(notif_mute, '{}'::text[])))`;
    res.status(201).json({ post: row });
  } catch (err) { console.error('POST feed:', err); res.status(500).json({ error: err.message }); }
});

// PATCH /api/feed/posts/:id — edit own post (author-only)
app.patch('/api/feed/posts/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const postId = parseInt(req.params.id, 10);
    const [existing] = await sql`SELECT author_id FROM feed_posts WHERE id = ${postId}`;
    if (!existing) return res.status(404).json({ error: 'Not found' });
    // Server-side guard: only the author who is still an admin can edit
    const [me] = await sql`SELECT role FROM users WHERE id = ${userId}`;
    if (existing.author_id !== userId || !me || !['superadmin','founder','admin'].includes(me.role)) {
      return res.status(403).json({ error: 'You can only edit your own posts' });
    }
    const { title, body, cover_url, is_pinned } = req.body || {};
    const [updated] = await sql`UPDATE feed_posts SET
      title = COALESCE(${title}, title),
      body = COALESCE(${body}, body),
      cover_url = COALESCE(${cover_url}, cover_url),
      is_pinned = COALESCE(${is_pinned !== undefined ? !!is_pinned : null}, is_pinned),
      updated_at = now()
      WHERE id = ${postId} RETURNING *`;
    res.json({ post: updated });
  } catch (err) { console.error('PATCH feed:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/feed/posts/:id — author-only delete
app.delete('/api/feed/posts/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const postId = parseInt(req.params.id, 10);
    const [existing] = await sql`SELECT author_id FROM feed_posts WHERE id = ${postId}`;
    if (!existing) return res.status(404).json({ error: 'Not found' });
    const [me] = await sql`SELECT role FROM users WHERE id = ${userId}`;
    if (existing.author_id !== userId || !me || !['superadmin','founder','admin'].includes(me.role)) {
      return res.status(403).json({ error: 'You can only delete your own posts' });
    }
    await sql`DELETE FROM feed_posts WHERE id = ${postId}`;
    res.json({ ok: true, deleted: postId });
  } catch (err) { console.error('DELETE feed:', err); res.status(500).json({ error: err.message }); }
});

// ── Notification mute preferences ──
app.patch('/api/users/me/notif-mute', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const { mute } = req.body || {};
    if (!Array.isArray(mute)) return res.status(400).json({ error: 'mute must be array of kinds' });
    const allowed = ['dm','feed_post','achievement','peer_achievement','joint_invite'];
    const clean = mute.filter(k => allowed.includes(k));
    await sql`UPDATE users SET notif_mute = ${clean}::text[] WHERE id = ${me}`;
    res.json({ ok: true, mute: clean });
  } catch (err) { console.error('mute:', err); res.status(500).json({ error: err.message }); }
});

// ── Pack 26: Admin manages custom achievements ──
app.post('/api/admin/achievements', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const { slug, title_ru, title_en, title_es, description_ru, description_en, description_es, badge_emoji, xp_reward, condition_kind } = req.body || {};
    if (!slug || !title_ru) return res.status(400).json({ error: 'slug + title_ru required' });
    const cleanSlug = String(slug).toLowerCase().replace(/[^a-z0-9_-]+/g,'_').slice(0,40);
    const [row] = await sql`INSERT INTO achievements
      (slug, title_ru, title_en, title_es, description_ru, description_en, description_es, badge_emoji, xp_reward, condition_kind, author_id)
      VALUES (${cleanSlug}, ${title_ru}, ${title_en||title_ru}, ${title_es||title_ru},
              ${description_ru||''}, ${description_en||''}, ${description_es||''},
              ${badge_emoji||'🏅'}, ${parseInt(xp_reward,10)||0}, ${condition_kind||'manual'}, ${me})
      RETURNING *`;
    res.status(201).json({ achievement: row });
  } catch (err) {
    if (String(err.message).includes('duplicate')) return res.status(409).json({ error: 'Achievement with this slug already exists' });
    console.error('POST achievement:', err); res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/achievements/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const id = parseInt(req.params.id, 10);
    const [a] = await sql`SELECT author_id FROM achievements WHERE id = ${id}`;
    if (!a) return res.status(404).json({ error: 'Not found' });
    if (a.author_id !== me && !['superadmin','founder'].includes(caller.role)) {
      return res.status(403).json({ error: 'Only the author or a founder can delete' });
    }
    await sql`DELETE FROM achievements WHERE id = ${id}`;
    res.json({ ok: true });
  } catch (err) { console.error('DELETE achievement:', err); res.status(500).json({ error: err.message }); }
});

// Award an achievement to a user by email (manual badge granting)
app.post('/api/admin/achievements/:id/award', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const id = parseInt(req.params.id, 10);
    const { email } = req.body || {};
    if (!email) return res.status(400).json({ error: 'email required' });
    const [target] = await sql`SELECT id FROM users WHERE LOWER(email) = LOWER(${email})`;
    if (!target) return res.status(404).json({ error: 'User not found' });
    const [a] = await sql`SELECT slug FROM achievements WHERE id = ${id}`;
    if (!a) return res.status(404).json({ error: 'Achievement not found' });
    await tryAwardAchievement(target.id, a.slug, []);
    res.json({ ok: true });
  } catch (err) { console.error('award achievement:', err); res.status(500).json({ error: err.message }); }
});

// ── WebRTC signaling for LIVE rooms (Pack 27 minimal) ──
// Tiny polling-based signaling: clients POST offers/answers/ICE; receivers
// long-poll via GET. Once the peer connection is established WebRTC carries
// the media stream directly between admin and viewers. No TURN — works on
// most networks; strict NATs will silently fail.
async function canUseRtcRoom(roomId,userId){
 const [member]=await sql`SELECT 1 FROM chat_room_members WHERE room_id=${roomId} AND user_id=${userId}
  UNION SELECT 1 FROM chat_rooms WHERE id=${roomId} AND created_by=${userId} LIMIT 1`;
 return !!member;
}
app.post('/api/rtc/:roomId/signal', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rid = Number(req.params.roomId);
    if(!Number.isSafeInteger(rid)||rid<1||!await canUseRtcRoom(rid,me))return res.status(403).json({error:'Room access required'});
    const { kind, payload, to_id } = req.body || {};
    if(to_id&&!await canUseRtcRoom(rid,to_id))return res.status(403).json({error:'Recipient is not in this room'});
    if (!kind || !payload) return res.status(400).json({ error: 'kind and payload required' });
    await sql`INSERT INTO rtc_signals (room_id, from_id, to_id, kind, payload)
              VALUES (${rid}, ${me}, ${to_id || null}, ${kind}, ${JSON.stringify(payload)}::jsonb)`;
    res.json({ ok: true });
  } catch (err) { console.error('rtc signal:', err); res.status(500).json({ error: err.message }); }
});

app.get('/api/rtc/:roomId/signals', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rid = Number(req.params.roomId);
    if(!Number.isSafeInteger(rid)||rid<1||!await canUseRtcRoom(rid,me))return res.status(403).json({error:'Room access required'});
    const since = req.query.since ? new Date(req.query.since) : new Date(Date.now() - 30000);
    if(!Number.isFinite(+since))return res.status(400).json({error:'Invalid time'});
    const rows = await sql`SELECT * FROM rtc_signals
      WHERE room_id = ${rid} AND (to_id = ${me} OR to_id IS NULL) AND from_id <> ${me} AND created_at > ${since}
      ORDER BY created_at ASC LIMIT 100`;
    res.json({ signals: rows });
  } catch (err) { console.error('rtc fetch:', err); res.status(500).json({ error: err.message }); }
});

// Lightweight badge endpoint — returns unread counts only (cheap; safe to poll often)
app.get('/api/badges', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [n] = await sql`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = ${me} AND seen_at IS NULL`;
    const [dm] = await sql`SELECT COUNT(*)::int AS n FROM dm_messages m
      JOIN dm_threads t ON t.id = m.thread_id
      WHERE (t.user_a = ${me} OR t.user_b = ${me}) AND m.sender_id <> ${me} AND m.read_at IS NULL`;
    const [latest] = await sql`SELECT id, created_at FROM feed_posts ORDER BY created_at DESC LIMIT 1`;
    res.json({
      unseen_notifs: n.n,
      unread_dms: dm.n,
      latest_feed_post_id: latest ? latest.id : 0,
      latest_feed_post_at: latest ? latest.created_at : null
    });
  } catch (err) { console.error('GET badges:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/feed/posts/:id/react', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const postId = parseInt(req.params.id, 10);
    const emoji = (req.body && req.body.emoji) || '❤';
    // Toggle: if exists, delete; else insert
    const existing = await sql`SELECT id FROM feed_reactions WHERE target_type='post' AND target_id=${postId} AND user_id=${userId} AND emoji=${emoji}`;
    if (existing.length) {
      await sql`DELETE FROM feed_reactions WHERE id = ${existing[0].id}`;
      return res.json({ reacted: false });
    }
    await sql`INSERT INTO feed_reactions (target_type, target_id, user_id, emoji) VALUES ('post', ${postId}, ${userId}, ${emoji})`;
    res.json({ reacted: true });
  } catch (err) { console.error('react:', err); res.status(500).json({ error: err.message }); }
});

app.get('/api/feed/posts/:id/comments', requireAuth, async (req, res) => {
  try {
    const postId = parseInt(req.params.id, 10);
    const rows = await sql`SELECT c.*, u.display_name AS author_name FROM feed_comments c
                           LEFT JOIN users u ON u.id = c.author_id
                           WHERE c.post_id = ${postId} ORDER BY c.created_at ASC LIMIT 500`;
    res.json({ comments: rows });
  } catch (err) { console.error('GET comments:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/feed/posts/:id/comments', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const postId = parseInt(req.params.id, 10);
    const { body, parent_id } = req.body || {};
    if (!body || !String(body).trim()) return res.status(400).json({ error: 'body required' });
    const [row] = await sql`INSERT INTO feed_comments (post_id, parent_id, author_id, body)
                            VALUES (${postId}, ${parent_id ? parseInt(parent_id, 10) : null}, ${userId}, ${body}) RETURNING *`;
    res.status(201).json({ comment: row });
  } catch (err) { console.error('POST comment:', err); res.status(500).json({ error: err.message }); }
});

// ── DOMunity: Group chat rooms (admin-managed) ──
app.get('/api/chat/rooms', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rows = await sql`
      SELECT r.*, settings.folder_id, COALESCE(settings.hidden,false) AS hidden,
             (SELECT COUNT(*) FROM chat_room_members WHERE room_id = r.id) AS member_count,
             (SELECT body FROM chat_room_messages m WHERE room_id = r.id AND deleted_at IS NULL
               AND NOT EXISTS(SELECT 1 FROM dom_hidden_messages h WHERE h.user_id=${me} AND h.kind='group'
                 AND h.conversation_id=r.id AND h.message_id=m.id::text) ORDER BY created_at DESC LIMIT 1) AS last_body
      FROM chat_rooms r
      LEFT JOIN dom_conversation_settings settings ON settings.kind='group' AND settings.conversation_id=r.id AND settings.user_id=${me}
      WHERE r.dm_thread_id IS NULL AND
        (EXISTS (SELECT 1 FROM chat_room_members m WHERE m.room_id = r.id AND m.user_id = ${me})
         OR ${(['superadmin','founder','admin'].includes(req.user.role||''))})
      ORDER BY r.created_at DESC
    `;
    res.json({ rooms: rows });
  } catch (err) { console.error('GET rooms:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/admin/chat/rooms', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const [user] = await sql`SELECT role FROM users WHERE id = ${me}`;
    if (!user || !['superadmin','founder','admin'].includes(user.role)) return res.status(403).json({ error: 'Admin only' });
    const { slug, name, description, course_id, member_ids } = req.body || {};
    if (!slug || !name || String(slug).startsWith('direct-conversation-')) return res.status(400).json({ error: 'valid slug and name required' });
    const [room] = await sql`INSERT INTO chat_rooms (slug, name, description, course_id, created_by)
                              VALUES (${slug}, ${name}, ${description||''}, ${course_id ? parseInt(course_id,10) : null}, ${me}) RETURNING *`;
    // Add creator as admin member
    await sql`INSERT INTO chat_room_members (room_id, user_id, role) VALUES (${room.id}, ${me}, 'admin')`;
    // Add other members
    if (Array.isArray(member_ids)) {
      for (const uid of member_ids) {
        if (uid !== me) await sql`INSERT INTO chat_room_members (room_id, user_id) VALUES (${room.id}, ${uid}) ON CONFLICT DO NOTHING`;
      }
    }
    res.status(201).json({ room });
  } catch (err) { console.error('POST room:', err); res.status(500).json({ error: err.message }); }
});

app.get('/api/chat/rooms/:id/messages', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rid = parseInt(req.params.id, 10);
    const [directRoom]=await sql`SELECT dm_thread_id FROM chat_rooms WHERE id=${rid}`;
    if(directRoom?.dm_thread_id)return res.status(404).json({error:'Room not found'});
    // Access check
    const [member] = await sql`SELECT 1 FROM chat_room_members WHERE room_id = ${rid} AND user_id = ${me}`;
    const isAdmin = ['superadmin','founder','admin'].includes(req.user.role || '');
    if (!member) return res.status(403).json({ error: 'Not a member' });
    const rows = await sql`SELECT m.id,m.room_id,m.sender_id,m.body,m.attachments,m.is_announcement,m.created_at,m.edited_at,
                           u.display_name AS sender_name FROM chat_room_messages m
                           LEFT JOIN users u ON u.id = m.sender_id
                           WHERE m.room_id = ${rid} AND m.deleted_at IS NULL
                             AND NOT EXISTS (SELECT 1 FROM dom_hidden_messages h WHERE h.user_id=${me} AND h.kind='group'
                               AND h.conversation_id=${rid} AND h.message_id=m.id::text) ORDER BY m.created_at DESC, m.id DESC LIMIT 300`;
    const aiReplies = await domMonadV07.roomReplies({sql,roomId:rid}).catch(err=>{console.warn('[room-agent-replies]',err.message);return []});
    res.json({ messages: rows.concat(await domChatControls.hidePersonalMessages(sql,me,'group',rid,aiReplies)).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)).slice(0,300).reverse() });
  } catch (err) { console.error('GET room messages:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/chat/rooms/:id/messages', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rid = parseInt(req.params.id, 10);
    const [directRoom]=await sql`SELECT dm_thread_id FROM chat_rooms WHERE id=${rid}`;
    if(directRoom?.dm_thread_id)return res.status(404).json({error:'Room not found'});
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    let attachment;
    try { attachment=domChatControls.parseAttachment(req.body?.attachment); }
    catch (error) { return res.status(400).json({error:error.message}); }
    if ((!body && !attachment) || body.length>8000) return res.status(400).json({error:'Invalid message'});
    const attachments=attachment ? [{name:attachment.name,size:attachment.size}] : [];
    const is_announcement=req.body?.is_announcement;
    const [member] = await sql`SELECT role FROM chat_room_members WHERE room_id = ${rid} AND user_id = ${me}`;
    const isAdmin = ['superadmin','founder','admin'].includes(req.user.role || '');
    if (!member) return res.status(403).json({ error: 'Not a member' });
    // Live-stream gate: while is_live, only admins/room-admins can post full messages.
    // Regular members are limited to short comments (<= 80 chars) — emulates a stream
    // chat where the host broadcasts and audience replies in short bursts.
    const [room] = await sql`SELECT is_live FROM chat_rooms WHERE id = ${rid}`;
    const isRoomAdmin = isAdmin || (member && member.role === 'admin');
    if (attachment && !member) return res.status(403).json({error:'Not a member'});
    if (room?.is_live && !isRoomAdmin && (body.length > 80 || attachment)) {
      return res.status(403).json({ error: 'Live mode: только реакции и короткие комменты (≤ 80 знаков). Лектор говорит.' });
    }
    const ann = !!is_announcement && isRoomAdmin;
    const [row] = await sql`INSERT INTO chat_room_messages (room_id,sender_id,body,is_announcement,attachments,attachment_data)
      VALUES (${rid},${me},${body},${ann},${JSON.stringify(attachments)}::jsonb,${attachment?.base64||null})
      RETURNING id,room_id,sender_id,body,is_announcement,attachments,created_at,edited_at`;
    // One delivery record per opted-in agent; canonical room message is persisted first.
    if(req.body?.forwarded!==true)await domMonadV07.recordRoomMessage({sql,roomId:rid,messageId:row.id,body:String(body)}).catch(err=>console.warn('[room-agent-record]',err.message));
    res.status(201).json({ message: row });
  } catch (err) { console.error('POST room message:', err); res.status(500).json({ error: err.message }); }
});

// ── DOMunity: Donations via Stripe (one-off) ──
app.post('/api/donate/checkout', requireAuth, async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ error: 'Stripe not configured' });
    const me = req.user.sub || req.user.id;
    const { amount_cents, currency, message } = req.body || {};
    const amt = parseInt(amount_cents, 10);
    if (!amt || amt < 100) return res.status(400).json({ error: 'amount_cents must be >= 100' });
    const cur = (currency || 'usd').toLowerCase();
    const lang = (req.headers['accept-language'] || '').split(',')[0].split('-')[0].toLowerCase();
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: cur,
          unit_amount: amt,
          product_data: { name: 'Donation to NeuroAttention Lab', description: 'Support our research and platform' }
        },
        quantity: 1
      }],
      success_url: FRONTEND_URL + '/account.html?donation=success',
      cancel_url: FRONTEND_URL + '/account.html?donation=cancel',
      metadata: { user_id: me, donation_message: message || '', donation: 'true' },
      allow_promotion_codes: true,   // tester can use a 100% coupon to verify the flow
      locale: ['ru','en','es'].includes(lang) ? lang : 'auto'
    });
    res.json({ checkout_url: session.url, session_id: session.id });
  } catch (err) { console.error('donate checkout:', err); res.status(500).json({ error: err.message }); }
});

// ── Notifications ──
app.get('/api/notifications', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rows = await sql`SELECT * FROM notifications WHERE user_id = ${me} ORDER BY created_at DESC LIMIT 100`;
    const unseen = await sql`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ${me} AND seen_at IS NULL`;
    res.json({ notifications: rows, unseen: parseInt(unseen[0].n, 10) || 0 });
  } catch (err) { console.error('GET notifications:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/notifications/seen', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(i => parseInt(i, 10)).filter(Boolean) : null;
    if (ids && ids.length) {
      await sql`UPDATE notifications SET seen_at = now() WHERE user_id = ${me} AND id = ANY(${ids}::int[])`;
    } else {
      await sql`UPDATE notifications SET seen_at = now() WHERE user_id = ${me} AND seen_at IS NULL`;
    }
    res.json({ ok: true });
  } catch (err) { console.error('POST seen:', err); res.status(500).json({ error: err.message }); }
});

// ── PACK 26: Achievements ──
app.get('/api/achievements', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const all = await sql`SELECT * FROM achievements ORDER BY id ASC`;
    const mine = await sql`SELECT achievement_id, earned_at FROM user_achievements WHERE user_id = ${me}`;
    const earned = new Map(mine.map(r => [r.achievement_id, r.earned_at]));
    res.json({ achievements: all.map(a => ({ ...a, earned_at: earned.get(a.id) || null, has: earned.has(a.id) })) });
  } catch (err) { console.error('GET achievements:', err); res.status(500).json({ error: err.message }); }
});

app.get('/api/users/:id/achievements', requireAuth, async (req, res) => {
  try {
    const rows = await sql`SELECT a.* FROM user_achievements ua
                            JOIN achievements a ON a.id = ua.achievement_id
                            WHERE ua.user_id = ${req.params.id} AND EXISTS (SELECT 1 FROM users u WHERE u.id=ua.user_id AND (u.profile_public OR u.id=${req.user.id}))
                            ORDER BY ua.earned_at DESC`;
    res.json({ achievements: rows });
  } catch (err) { console.error('GET user achievements:', err); res.status(500).json({ error: err.message }); }
});

// Joint practice sessions — invite peers to do a course block together
app.post('/api/joint-practice', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const { course_block_id, scheduled_at, invitee_ids } = req.body || {};
    const [row] = await sql`INSERT INTO joint_practice_sessions (host_id, course_block_id, scheduled_at)
                            VALUES (${me}, ${course_block_id ? parseInt(course_block_id,10) : null}, ${scheduled_at || null}) RETURNING *`;
    await sql`INSERT INTO joint_practice_participants (session_id, user_id) VALUES (${row.id}, ${me}) ON CONFLICT DO NOTHING`;
    if (Array.isArray(invitee_ids)) {
      for (const uid of invitee_ids) {
        await sql`INSERT INTO joint_practice_participants (session_id, user_id, joined_at) VALUES (${row.id}, ${uid}, NULL) ON CONFLICT DO NOTHING`;
        await notifyUser(uid, 'joint_invite', { session_id: row.id, host: me, block_id: course_block_id });
      }
    }
    res.status(201).json({ session: row });
  } catch (err) { console.error('joint create:', err); res.status(500).json({ error: err.message }); }
});

app.get('/api/joint-practice/:id/messages', requireAuth, async (req, res) => {
  try {
    const sid = parseInt(req.params.id, 10);
    const admitted=await sql`SELECT 1 FROM joint_practice_participants
      WHERE session_id=${sid} AND user_id=${req.user.id} AND left_at IS NULL AND joined_at IS NOT NULL`;
    if(!admitted.length)return res.status(403).json({error:'Practice access denied'});

    const rows = await sql`SELECT m.*, u.display_name FROM joint_practice_messages m
                           LEFT JOIN users u ON u.id = m.user_id
                           WHERE m.session_id = ${sid} ORDER BY m.created_at ASC LIMIT 200`;
    res.json({ messages: rows });
  } catch (err) { console.error('joint msgs:', err); res.status(500).json({ error: err.message }); }
});

// ── Stream recordings — upload + list ──
app.post('/api/chat/rooms/:id/recordings', requireAuth, uploadRecording.single('file'), async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rid = parseInt(req.params.id, 10);
    const [directRoom]=await sql`SELECT dm_thread_id FROM chat_rooms WHERE id=${rid}`;
    if(directRoom?.dm_thread_id)return res.status(404).json({error:'Room not found'});
    if (!req.file || !req.file.buffer) return res.status(400).json({ error: 'file part required' });
    const [room] = await sql`SELECT created_by FROM chat_rooms WHERE id = ${rid}`;
    if (!room) return res.status(404).json({ error: 'Room not found' });
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    const isAdmin = caller && ['superadmin','founder','admin'].includes(caller.role);
    if (room.created_by !== me && !isAdmin) return res.status(403).json({ error: 'Only host can upload' });

    const hasOverlay = String(req.body.has_overlay) === 'true' || req.body.has_overlay === '1';
    const hasVideo = String(req.body.has_video) !== 'false';
    const duration = parseInt(req.body.duration_seconds, 10) || 0;
    const startedAt = req.body.started_at || null;
    const endedAt = req.body.ended_at || new Date().toISOString();
    const ext = hasVideo ? 'webm' : 'webm';     // audio-only is also webm-opus
    const mime = req.file.mimetype || (hasVideo ? 'video/webm' : 'audio/webm');
    const safeName = (req.body.filename || ('room-' + rid + '-' + Date.now() + '.' + ext)).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
    const objectKey = 'assets/recordings/rooms/' + rid + '/' + Date.now() + '-' + safeName;
    const stored = await privateFiles.save({owner:me,kind:'room',context:rid,name:safeName,mime,buffer:req.file.buffer});
    const url = stored.url;
    const [row] = await sql`INSERT INTO room_recordings
      (room_id, recorder_user_id, url, filename, mime_type, size_bytes, duration_seconds, has_overlay, has_video, started_at, ended_at)
      VALUES (${rid}, ${me}, ${url}, ${safeName}, ${mime}, ${req.file.size || 0}, ${duration}, ${hasOverlay}, ${hasVideo}, ${startedAt}, ${endedAt})
      RETURNING *`;
    // Post a system message in the room linking to the recording
    await sql`INSERT INTO chat_room_messages (room_id, sender_id, body, is_announcement)
              VALUES (${rid}, ${me}, ${'🎬 Запись стрима доступна: ' + url}, true)`;
    res.status(201).json({ recording: row });
  } catch (err) { console.error('POST recording:', err); res.status(500).json({ error: err.message }); }
});

app.get('/api/chat/rooms/:id/recordings', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rid = parseInt(req.params.id, 10);
    const [directRoom]=await sql`SELECT dm_thread_id FROM chat_rooms WHERE id=${rid}`;
    if(directRoom?.dm_thread_id)return res.status(404).json({error:'Room not found'});
    const [member] = await sql`SELECT 1 FROM chat_room_members WHERE room_id = ${rid} AND user_id = ${me}`;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${me}`;
    const isAdmin = caller && ['superadmin','founder','admin'].includes(caller.role);
    if (!member) return res.status(403).json({ error: 'Not a member' });
    const rows = await sql`SELECT * FROM room_recordings WHERE room_id = ${rid} ORDER BY created_at DESC LIMIT 50`;
    res.json({ recordings: rows });
  } catch (err) { console.error('GET recordings:', err); res.status(500).json({ error: err.message }); }
});

// Toggle live mode on a chat room (admin/superadmin/founder + room creator)
app.patch('/api/chat/rooms/:id', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const rid = parseInt(req.params.id, 10);
    const [directRoom]=await sql`SELECT dm_thread_id FROM chat_rooms WHERE id=${rid}`;
    if(directRoom?.dm_thread_id)return res.status(404).json({error:'Room not found'});
    const [room] = await sql`SELECT * FROM chat_rooms WHERE id = ${rid}`;
    if (!room) return res.status(404).json({ error: 'Not found' });
    const isAdmin = ['superadmin','founder','admin'].includes(req.user.role || '');
    if (room.created_by !== me && !isAdmin) return res.status(403).json({ error: 'Not your room' });
    const { is_live, name, description } = req.body || {};
    let liveStartedAt = room.live_started_at;
    if (is_live === true && !room.is_live) liveStartedAt = new Date();
    if (is_live === false) liveStartedAt = null;
    const [updated] = await sql`UPDATE chat_rooms SET
      is_live = COALESCE(${is_live !== undefined ? !!is_live : null}, is_live),
      live_started_at = ${liveStartedAt},
      name = COALESCE(${name}, name),
      description = COALESCE(${description}, description)
      WHERE id = ${rid} RETURNING *`;
    if (is_live !== undefined) {
      // System message announcing the state change
      await sql`INSERT INTO chat_room_messages (room_id, sender_id, body, is_announcement)
                VALUES (${rid}, ${me}, ${is_live ? '🔴 LIVE началась' : '⏹ LIVE завершена'}, true)`;
    }
    res.json({ room: updated });
  } catch (err) { console.error('PATCH room:', err); res.status(500).json({ error: err.message }); }
});

// Joint practice: join/leave (posts system messages)
app.post('/api/joint-practice/:id/join', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const sid = parseInt(req.params.id, 10);
    const admitted=await sql`SELECT 1 FROM joint_practice_participants
      WHERE session_id=${sid} AND user_id=${req.user.id}`;
    if(!admitted.length)return res.status(403).json({error:'Practice access denied'});

    await sql`INSERT INTO joint_practice_participants (session_id, user_id, last_seen_at)
              VALUES (${sid}, ${me}, now())
              ON CONFLICT (session_id, user_id) DO UPDATE SET left_at = NULL, joined_at = now(), last_seen_at = now()`;
    const [u] = await sql`SELECT display_name FROM users WHERE id = ${me}`;
    await sql`INSERT INTO joint_practice_messages (session_id, user_id, kind, body)
              VALUES (${sid}, ${me}, 'system', ${(u?.display_name || 'Кто-то') + ' присоединился к практике'})`;
    res.json({ ok: true });
  } catch (err) { console.error('joint join:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/joint-practice/:id/leave', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const sid = parseInt(req.params.id, 10);
    const admitted=await sql`SELECT 1 FROM joint_practice_participants
      WHERE session_id=${sid} AND user_id=${req.user.id} AND left_at IS NULL AND joined_at IS NOT NULL`;
    if(!admitted.length)return res.status(403).json({error:'Practice access denied'});

    await sql`UPDATE joint_practice_participants SET left_at = now() WHERE session_id = ${sid} AND user_id = ${me}`;
    const [u] = await sql`SELECT display_name FROM users WHERE id = ${me}`;
    await sql`INSERT INTO joint_practice_messages (session_id, user_id, kind, body)
              VALUES (${sid}, ${me}, 'system', ${(u?.display_name || 'Кто-то') + ' покинул(а) практику'})`;
    res.json({ ok: true });
  } catch (err) { console.error('joint leave:', err); res.status(500).json({ error: err.message }); }
});

app.post('/api/joint-practice/:id/messages', requireAuth, async (req, res) => {
  try {
    const me = req.user.sub || req.user.id;
    const sid = parseInt(req.params.id, 10);
    const admitted=await sql`SELECT 1 FROM joint_practice_participants
      WHERE session_id=${sid} AND user_id=${req.user.id} AND left_at IS NULL AND joined_at IS NOT NULL`;
    if(!admitted.length)return res.status(403).json({error:'Practice access denied'});

    const { body, emoji, kind } = req.body || {};
    const [row] = await sql`INSERT INTO joint_practice_messages (session_id, user_id, kind, body, emoji)
                            VALUES (${sid}, ${me}, ${kind||'text'}, ${body||''}, ${emoji||''}) RETURNING *`;
    res.status(201).json({ message: row });
  } catch (err) { console.error('joint post msg:', err); res.status(500).json({ error: err.message }); }
});

// ── Admin: grant test access to a user (writes a synthetic completed consent_log row)
// Use this to give a tester program-access without making them go through Stripe.
// After call, getUserAccessTags(user) will include the chosen tag → courses with
// matching program_access will be visible in their student dashboard.
app.post('/api/admin/grant-test-access', requireAuth, async (req, res) => {
  try {
    const callerId = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${callerId}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const { email, product } = req.body || {};
    if (!email || !product) return res.status(400).json({ error: 'email and product required (product = lab/rehab/guided/group)' });
    if (!['lab','rehab','guided','group'].includes(product)) return res.status(400).json({ error: 'product must be lab|rehab|guided|group' });
    const [target] = await sql`SELECT id FROM users WHERE LOWER(email) = LOWER(${email})`;
    if (!target) return res.status(404).json({ error: 'User with that email not found' });
    // Idempotent — skip if already has a paid row for this product
    const existing = await sql`SELECT id FROM consent_log WHERE user_id = ${target.id} AND product = ${product} AND payment_status IN ('paid','completed')`;
    if (existing.length) return res.json({ ok: true, already_granted: true });
    const [row] = await sql`INSERT INTO consent_log
      (user_id, email, product, payment_status, consent_timestamp, consent_tos, consent_privacy, consent_digital, amount_total, stripe_session_id)
      VALUES (${target.id}, ${email.toLowerCase()}, ${product}, 'paid', now(), true, true, true, 0, ${'TEST_GRANT_' + Date.now()})
      RETURNING id`;
    res.json({ ok: true, granted: { user_id: target.id, product, consent_log_id: row.id } });
  } catch (err) { console.error('grant test access:', err); res.status(500).json({ error: err.message }); }
});

// Admin: revoke test access (deletes the synthetic row)
app.post('/api/admin/revoke-test-access', requireAuth, async (req, res) => {
  try {
    const callerId = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${callerId}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    const { email, product } = req.body || {};
    const [target] = await sql`SELECT id FROM users WHERE LOWER(email) = LOWER(${email})`;
    if (!target) return res.status(404).json({ error: 'User not found' });
    const result = await sql`DELETE FROM consent_log
      WHERE user_id = ${target.id} AND product = ${product}
        AND stripe_session_id LIKE 'TEST_GRANT_%' RETURNING id`;
    res.json({ ok: true, revoked: result.length });
  } catch (err) { console.error('revoke test access:', err); res.status(500).json({ error: err.message }); }
});

// Admin: promote/demote a user (assign role). Used to make someone an admin tester
// so they can write/edit/delete posts and use admin-only courses constructor in sandbox.
app.post('/api/admin/set-user-role', requireAuth, async (req, res) => {
  try {
    const callerId = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${callerId}`;
    if (!caller || !['superadmin','founder'].includes(caller.role)) return res.status(403).json({ error: 'superadmin/founder only' });
    const { email, role } = req.body || {};
    if (!email || !role) return res.status(400).json({ error: 'email and role required' });
    if (!['user','admin','specialist','founder'].includes(role)) return res.status(400).json({ error: 'role must be user|admin|specialist|founder' });
    const [target] = await sql`SELECT id FROM users WHERE LOWER(email) = LOWER(${email})`;
    if (!target) return res.status(404).json({ error: 'User not found' });
    await sql`UPDATE users SET role = ${role} WHERE id = ${target.id}`;
    res.json({ ok: true, user_id: target.id, new_role: role });
  } catch (err) { console.error('set role:', err); res.status(500).json({ error: err.message }); }
});

// ── Storage backend status (admin diagnostic) ──
app.get('/api/admin/storage-status', requireAuth, async (req, res) => {
  try {
    const callerId = req.user.sub || req.user.id;
    const [caller] = await sql`SELECT role FROM users WHERE id = ${callerId}`;
    if (!caller || !['superadmin','founder','admin'].includes(caller.role)) return res.status(403).json({ error: 'Admin only' });
    res.set('Cache-Control','no-store');
    res.json(await getStorageStatus());
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── R2 asset migration (Option A) ─────────────────────────────────────────────
// One-shot sweep: copy the public static assets (course audio, 3D body, media,
// legal PDFs) from the GitHub-Pages repo into the R2 PUBLIC bucket, verifying each
// upload with a HEAD on the public URL + content-length match, logging every file
// to asset_migration_log. Idempotent (re-run skips already-verified rows). The repo
// copies are LEFT IN PLACE — nothing is deleted here (see safety note in the PR).
function _httpsGetBuffer(url, redirectsLeft) {
  const https = require('https');
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'neuroattention-migrator' } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && (redirectsLeft || 0) > 0) {
        r.resume();
        return resolve(_httpsGetBuffer(r.headers.location, redirectsLeft - 1));
      }
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve({ status: r.statusCode, buffer: Buffer.concat(chunks), headers: r.headers }));
    });
    req.on('error', reject);
    req.setTimeout(60000, () => { req.destroy(new Error('timeout')); });
  });
}
function _httpsHead(url, redirectsLeft) {
  const https = require('https');
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'HEAD', headers: { 'User-Agent': 'neuroattention-migrator' } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && (redirectsLeft || 0) > 0) {
        r.resume();
        return resolve(_httpsHead(r.headers.location, redirectsLeft - 1));
      }
      r.resume();
      resolve({ status: r.statusCode, headers: r.headers });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(new Error('timeout')); });
    req.end();
  });
}
function _contentTypeFor(path) {
  const p = path.toLowerCase();
  if (p.endsWith('.mp3')) return 'audio/mpeg';
  if (p.endsWith('.glb')) return 'model/gltf-binary';
  if (p.endsWith('.mp4')) return 'video/mp4';
  if (p.endsWith('.pdf')) return 'application/pdf';
  if (p.endsWith('.png')) return 'image/png';
  if (p.endsWith('.jpg') || p.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

app.post('/api/admin/migrate-assets-to-r2', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    if (!r2Configured || !r2Client) return res.status(503).json({ error: 'R2 public bucket not configured' });
    const crypto = require('crypto');
    const OWNER = GITHUB_REPO_OWNER, REPO = GITHUB_REPO_NAME;

    // 1) Enumerate the repo tree (recursive) and keep only the asset prefixes.
    const treeUrl = `https://api.github.com/repos/${OWNER}/${REPO}/git/trees/main?recursive=1`;
    const treeResp = await _httpsGetBuffer(treeUrl, 3);
    if (treeResp.status !== 200) return res.status(502).json({ error: 'GitHub tree list failed', status: treeResp.status });
    const tree = JSON.parse(treeResp.buffer.toString('utf8'));
    const wanted = (p) => (
      (p.startsWith('assets/audio/practices/') && p.endsWith('.mp3')) ||
      (p.startsWith('assets/3d/') && p.endsWith('.glb')) ||
      (p.startsWith('assets/media/') && p.endsWith('.mp4')) ||
      (p.startsWith('legal/') && p.endsWith('.pdf'))
    );
    const paths = (tree.tree || []).filter((n) => n.type === 'blob' && wanted(n.path)).map((n) => n.path);

    // Skip files already verified in a prior run (idempotency).
    const done = await sql`SELECT source_path FROM asset_migration_log WHERE verified = true`;
    const doneSet = new Set(done.map((r) => r.source_path));
    const todo = paths.filter((p) => !doneSet.has(p));

    const results = { total_found: paths.length, already_done: paths.length - todo.length, migrated: 0, verified: 0, failed: 0, total_bytes: 0, failures: [] };

    // 2) Copy in batches of 10.
    const migrateOne = async (path) => {
      try {
        const rawUrl = `https://raw.githubusercontent.com/${OWNER}/${REPO}/main/${path.split('/').map(encodeURIComponent).join('/')}`;
        const got = await _httpsGetBuffer(rawUrl, 3);
        if (got.status !== 200 || !got.buffer.length) throw new Error('source fetch ' + got.status);
        const buf = got.buffer;
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        const ct = _contentTypeFor(path);
        await putR2(R2_BUCKET_PUBLIC, path, buf, ct);
        const publicUrl = R2_PUBLIC_BASE_URL + '/' + path;
        // Verify via public HEAD + size match.
        const head = await _httpsHead(publicUrl, 3);
        const okSize = head.headers && head.headers['content-length'] ? (parseInt(head.headers['content-length'], 10) === buf.length) : false;
        const verified = head.status === 200 && okSize;
        await sql`
          INSERT INTO asset_migration_log (source_path, r2_key, r2_url, bucket, size_bytes, sha256, verified)
          VALUES (${path}, ${path}, ${publicUrl}, 'public', ${buf.length}, ${sha256}, ${verified})
          ON CONFLICT (source_path) DO UPDATE
            SET r2_key = EXCLUDED.r2_key, r2_url = EXCLUDED.r2_url, bucket = EXCLUDED.bucket,
                size_bytes = EXCLUDED.size_bytes, sha256 = EXCLUDED.sha256,
                verified = EXCLUDED.verified, migrated_at = now()`;
        results.migrated++;
        results.total_bytes += buf.length;
        if (verified) results.verified++; else { results.failed++; results.failures.push({ path, reason: 'verify failed (status ' + head.status + ', size ok ' + okSize + ')' }); }
      } catch (e) {
        results.failed++;
        results.failures.push({ path, reason: e.message });
      }
    };
    for (let i = 0; i < todo.length; i += 10) {
      await Promise.all(todo.slice(i, i + 10).map(migrateOne));
    }
    // cap the failures array in the response
    if (results.failures.length > 40) results.failures = results.failures.slice(0, 40);
    res.json({ ok: true, ...results });
  } catch (err) { console.error('migrate-assets-to-r2:', err); res.status(500).json({ error: err.message }); }
});

// ── PACK 21: Admin test confirmation email ──
app.post('/api/admin/test-email', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.sub || req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const { email, product = 'lab' } = req.body || {};
    if (!email) return res.status(400).json({ error: 'email required' });
    const result = await sendConfirmationEmail(email, product, 'TEST_' + Date.now());
    res.json({ ok: true, sent_to: email, product: product, result: result || null });
  } catch (err) {
    console.error('POST /api/admin/test-email:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PACK 21: Bulk seed vocab_terms from neuromap-vocabulary.json (idempotent) ──
app.post('/api/admin/vocab/import-from-json', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.sub || req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const vocabPath = path.join(__dirname, 'neuromap-vocabulary.json');
    const vocab = JSON.parse(fs.readFileSync(vocabPath, 'utf8'));
    const enMap = (vocab._translations && vocab._translations.en) || {};
    const esMap = (vocab._translations && vocab._translations.es) || {};
    function transliterate(s) {
      const map = { 'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'c','ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya' };
      return String(s).toLowerCase().split('').map(c => map[c] !== undefined ? map[c] : c).join('').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    }
    const counts = { emotion: 0, area: 0, cause: 0, thought: 0, action: 0 };
    if (vocab.emotions) {
      for (const polarity of ['negative', 'positive', 'neutral']) {
        const list = vocab.emotions[polarity] || [];
        for (let i = 0; i < list.length; i++) {
          const e = list[i]; const ru = e.name; const slug = transliterate(ru);
          if (!slug) continue;
          await sql`INSERT INTO vocab_terms (category, slug, label_ru, label_en, label_es, polarity_strength, order_idx)
                    VALUES ('emotion', ${slug}, ${ru}, ${enMap[ru] || ru}, ${esMap[ru] || ru}, ${e.polarity_strength || null}, ${counts.emotion})
                    ON CONFLICT (category, slug) DO UPDATE SET label_ru = EXCLUDED.label_ru, label_en = EXCLUDED.label_en, label_es = EXCLUDED.label_es, polarity_strength = COALESCE(EXCLUDED.polarity_strength, vocab_terms.polarity_strength), updated_at = now()`;
          counts.emotion++;
        }
      }
    }
    // Recursively flatten nested objects/arrays into a list of strings.
    // Handles both string entries and {text, emoji} objects (used for thoughts).
    function flattenStrings(node, out) {
      if (node == null) return;
      if (Array.isArray(node)) {
        for (const item of node) flattenStrings(item, out);
        return;
      }
      if (typeof node === 'object') {
        if (typeof node.text === 'string') {
          out.push(node.text);
          return;
        }
        if (typeof node.name === 'string') {
          out.push(node.name);
          return;
        }
        for (const k of Object.keys(node)) flattenStrings(node[k], out);
        return;
      }
      if (typeof node === 'string' && node.trim()) out.push(node.trim());
    }
    async function seedDeepCategory(category, source, idxKey) {
      if (!source) return;
      const items = [];
      flattenStrings(source, items);
      const seen = new Set();
      let idx = 0;
      for (const ru of items) {
        if (!ru || seen.has(ru)) continue;
        seen.add(ru);
        const slug = transliterate(ru); if (!slug) continue;
        await sql`INSERT INTO vocab_terms (category, slug, label_ru, label_en, label_es, order_idx)
                  VALUES (${category}, ${slug}, ${ru}, ${enMap[ru] || ru}, ${esMap[ru] || ru}, ${idx})
                  ON CONFLICT (category, slug) DO UPDATE SET label_ru = EXCLUDED.label_ru, label_en = EXCLUDED.label_en, label_es = EXCLUDED.label_es, updated_at = now()`;
        counts[idxKey]++;
        idx++;
      }
    }
    await seedDeepCategory('area', vocab.areas, 'area');
    await seedDeepCategory('cause', vocab.causes, 'cause');
    await seedDeepCategory('thought', vocab.thoughts, 'thought');
    await seedDeepCategory('action', vocab.practices, 'action');

    // ── Purge stale + corrupted entries ──
    // 1) Build set of valid slugs from JSON for each deep category
    const validSlugs = { area: new Set(), cause: new Set(), thought: new Set(), action: new Set() };
    function collectValidSlugs(category, source) {
      if (!source) return;
      const items = [];
      flattenStrings(source, items);
      const seen = new Set();
      for (const ru of items) {
        if (!ru || seen.has(ru)) continue;
        seen.add(ru);
        const slug = transliterate(ru);
        if (slug) validSlugs[category].add(slug);
      }
    }
    collectValidSlugs('area', vocab.areas);
    collectValidSlugs('cause', vocab.causes);
    collectValidSlugs('thought', vocab.thoughts);
    collectValidSlugs('action', vocab.practices);
    const purged = { area: 0, cause: 0, thought: 0, action: 0, broken: 0 };
    for (const cat of ['area', 'cause', 'thought', 'action']) {
      const validArr = Array.from(validSlugs[cat]);
      if (validArr.length === 0) continue;
      const result = await sql`DELETE FROM vocab_terms WHERE category = ${cat} AND slug <> ALL(${validArr}::text[]) RETURNING id`;
      purged[cat] = (result || []).length;
    }
    // 2) Delete any row whose label contains the U+FFFD replacement char in any language
    const FFFD = String.fromCharCode(0xFFFD);
    const broken = await sql`DELETE FROM vocab_terms
                              WHERE label_ru LIKE ${'%'+FFFD+'%'}
                                 OR label_en LIKE ${'%'+FFFD+'%'}
                                 OR label_es LIKE ${'%'+FFFD+'%'}
                                 OR label_ru LIKE '{%' OR label_ru LIKE '[%'
                              RETURNING id`;
    purged.broken = (broken || []).length;
    res.json({ ok: true, counts, purged });
  } catch (err) {
    console.error('POST /api/admin/vocab/import-from-json:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PACK 21: Admin — recent purchases / sales feed ──
app.get('/api/admin/purchases', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.sub || req.user.id}`;
    if (!caller.length || !['superadmin', 'founder', 'specialist'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const rows = await sql`
      SELECT cl.id, cl.product, cl.email, cl.user_id, cl.payment_status, cl.amount_total, cl.currency, cl.consent_timestamp, cl.stripe_session_id, cl.stripe_payment_intent_id, cl.discount_amount, cl.promotion_code, cl.refunded_at,
             u.display_name AS user_name
      FROM consent_log cl
      LEFT JOIN users u ON u.id = cl.user_id
      WHERE cl.payment_status IN ('paid','completed','refunded')
      ORDER BY cl.consent_timestamp DESC
      LIMIT ${limit}
    `;
    const purchases = rows.map(r => {
      const purchasedAt = r.consent_timestamp || new Date();
      const activationDate = new Date(new Date(purchasedAt).getTime() + ACTIVATION_DAYS * 24 * 60 * 60 * 1000);
      const now = Date.now();
      const daysLeft = Math.max(0, Math.ceil((activationDate.getTime() - now) / (24 * 60 * 60 * 1000)));
      return {
        ...r,
        activation_date: activationDate.toISOString(),
        days_until_activation: daysLeft,
        is_activated: now >= activationDate.getTime()
      };
    });
    res.json({ purchases });
  } catch (err) {
    console.error('GET /api/admin/purchases:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: Dashboard stats ──
app.get('/api/admin/stats', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    // Aggregate counts
    const [totalR] = await sql`SELECT COUNT(*) AS cnt FROM users`;
    const [activeR] = await sql`SELECT COUNT(*) AS cnt FROM users WHERE last_login_at > NOW() - INTERVAL '30 days'`;
    const [clientsR] = await sql`SELECT COUNT(*) AS cnt FROM users WHERE role IN ('user','client')`;
    const [specsR] = await sql`SELECT COUNT(*) AS cnt FROM users WHERE role = 'specialist'`;
    const [paidR] = await sql`SELECT COUNT(DISTINCT cl.user_id) AS cnt FROM consent_log cl WHERE cl.payment_status IN ('paid','completed')`;

    // Recent signups (last 10)
    const recent = await sql`
      SELECT id, email, display_name AS name, role, phone, created_at, avatar_url
      FROM users ORDER BY created_at DESC LIMIT 10
    `;

    // Sales by program (from consent_log)
    const salesRows = await sql`
      SELECT COALESCE(product, 'unknown') AS program, COUNT(*) AS cnt
      FROM consent_log WHERE payment_status IN ('paid','completed')
      GROUP BY product
    `;
    const salesMap = { self_guided: 0, guided: 0, group: 0 };
    salesRows.forEach(r => {
      const k = r.program.toLowerCase().replace(/[\s-]/g, '_');
      if (k in salesMap) salesMap[k] = parseInt(r.cnt);
      else if (k.includes('self')) salesMap.self_guided = parseInt(r.cnt);
      else if (k.includes('guided')) salesMap.guided = parseInt(r.cnt);
      else if (k.includes('group')) salesMap.group = parseInt(r.cnt);
    });

    res.json({
      total_users: parseInt(totalR.cnt),
      active_users: parseInt(activeR.cnt),
      clients: parseInt(clientsR.cnt),
      specialists: parseInt(specsR.cnt),
      with_program: parseInt(paidR.cnt),
      recent_signups: recent,
      sales_by_program: salesMap
    });
  } catch (err) {
    console.error('GET /api/admin/stats:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: Users list ──
app.get('/api/admin/users', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { role, search, page = 1, limit = 50 } = req.query;
    const lim = Math.min(parseInt(limit) || 50, 200);
    const off = (Math.max(parseInt(page) || 1, 1) - 1) * lim;

    // Normalize role aliases — frontend buttons may send legacy/plural/synonym names.
    // We expand to an array of acceptable DB roles. Empty array = no filter.
    const roleAliasMap = {
      'admin': ['admin'],
      'admins': ['admin'],
      'admin_basic': ['admin'],
      'client': ['user', 'client'],
      'clients': ['user', 'client'],
      'user': ['user'],
      'users': ['user'],
      'specialist': ['specialist'],
      'specialists': ['specialist'],
      'founder': ['founder', 'superadmin'],
      'founders': ['founder', 'superadmin'],
      'superadmin': ['superadmin']
    };
    let roleArr = null;
    if (role && role !== 'all' && role !== '') {
      roleArr = roleAliasMap[role.toLowerCase()] || [role];
    }

    // Simple approach: fetch all matching users, then enrich
    let users, countR;
    const like = search ? `%${search.toLowerCase()}%` : null;

    if (roleArr && like) {
      [countR] = await sql`SELECT COUNT(*) AS cnt FROM users WHERE deleted_at IS NULL AND role = ANY(${roleArr}::text[]) AND (LOWER(email) LIKE ${like} OR LOWER(display_name) LIKE ${like} OR phone LIKE ${like})`;
      users = await sql`
        SELECT id, email, display_name, role, phone, created_at, last_login_at, avatar_url, monad_access, monad_human_id
        FROM users WHERE deleted_at IS NULL AND role = ANY(${roleArr}::text[]) AND (LOWER(email) LIKE ${like} OR LOWER(display_name) LIKE ${like} OR phone LIKE ${like})
        ORDER BY created_at DESC LIMIT ${lim} OFFSET ${off}
      `;
    } else if (roleArr) {
      [countR] = await sql`SELECT COUNT(*) AS cnt FROM users WHERE deleted_at IS NULL AND role = ANY(${roleArr}::text[])`;
      users = await sql`
        SELECT id, email, display_name, role, phone, created_at, last_login_at, avatar_url, monad_access, monad_human_id
        FROM users WHERE deleted_at IS NULL AND role = ANY(${roleArr}::text[])
        ORDER BY created_at DESC LIMIT ${lim} OFFSET ${off}
      `;
    } else if (like) {
      [countR] = await sql`SELECT COUNT(*) AS cnt FROM users WHERE deleted_at IS NULL AND (LOWER(email) LIKE ${like} OR LOWER(display_name) LIKE ${like} OR phone LIKE ${like})`;
      users = await sql`
        SELECT id, email, display_name, role, phone, created_at, last_login_at, avatar_url, monad_access, monad_human_id
        FROM users WHERE deleted_at IS NULL AND (LOWER(email) LIKE ${like} OR LOWER(display_name) LIKE ${like} OR phone LIKE ${like})
        ORDER BY created_at DESC LIMIT ${lim} OFFSET ${off}
      `;
    } else {
      [countR] = await sql`SELECT COUNT(*) AS cnt FROM users WHERE deleted_at IS NULL`;
      users = await sql`
        SELECT id, email, display_name, role, phone, created_at, last_login_at, avatar_url, monad_access, monad_human_id
        FROM users WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ${lim} OFFSET ${off}
      `;
    }

    // Enrich each user with test/neuromap/diary/rehab counts
    for (const u of users) {
      try {
        const [tr] = await sql`SELECT profile FROM test_results WHERE user_id = ${u.id} ORDER BY completed_at DESC LIMIT 1`;
        u.test_completed = !!tr;
        u.test_profile = tr ? tr.profile : null;
        const [nm] = await sql`SELECT COUNT(*) AS cnt FROM nm_nodes WHERE user_id = ${u.id}`;
        u.nm_entries_count = parseInt(nm.cnt);
        const [di] = await sql`SELECT COUNT(*) AS cnt FROM neuro_resource_diary WHERE user_id = ${u.id}`;
        u.diary_entries_count = parseInt(di.cnt);
        const [ra] = await sql`SELECT id FROM rehab_applications WHERE user_id = ${u.id} LIMIT 1`;
        u.rehab_flag = !!ra;
        // Pack 21: include latest paid purchase
        const [pp] = await sql`
          SELECT product, payment_status, amount_total, currency, consent_timestamp
          FROM consent_log
          WHERE (user_id = ${u.id} OR email = ${u.email})
            AND payment_status IN ('paid','completed')
          ORDER BY consent_timestamp DESC LIMIT 1
        `;
        if (pp) {
          u.purchased_product = pp.product;
          u.purchased_at = pp.consent_timestamp;
          u.purchase_amount = pp.amount_total;
          u.purchase_currency = pp.currency;
          u.has_paid_program = true;
        } else {
          u.has_paid_program = false;
        }
      } catch (enrichErr) {
        console.warn('Enrich user', u.id, enrichErr.message);
        u.test_completed = false; u.nm_entries_count = 0; u.diary_entries_count = 0; u.rehab_flag = false; u.has_paid_program = false;
      }
    }

    res.json({ users, total: parseInt(countR.cnt), page: parseInt(page), limit: lim });
  } catch (err) {
    console.error('GET /api/admin/users:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: User detail ──
app.get('/api/admin/users/:id', requireAuth, async (req, res) => {
  try {
    if(req.user.id!==req.params.id)return res.status(403).json({error:'Scoped access required'});
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder', 'specialist'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const userId = req.params.id;
    const [user] = await sql`
      SELECT id, email, display_name, role, phone, created_at, last_login_at, avatar_url
      FROM users WHERE id = ${userId}
    `;
    if (!user) return res.status(404).json({ error: 'User not found' });

    // Test result
    const [testResult] = await sql`
      SELECT id, user_id, profile, scores, completed_at FROM test_results WHERE user_id = ${userId} ORDER BY completed_at DESC LIMIT 1
    `;

    // Rehab application
    const [rehabApp] = await sql`
      SELECT * FROM rehab_applications WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1
    `;

    // NeuroMap summary
    const [nmCount] = await sql`SELECT COUNT(*) AS cnt FROM nm_nodes WHERE user_id = ${userId}`;
    const [nmLastEntry] = await sql`SELECT MAX(last_seen_at) AS last_at FROM nm_nodes WHERE user_id = ${userId}`;
    const topConcepts = await sql`
      SELECT label, type, count FROM nm_nodes WHERE user_id = ${userId} ORDER BY count DESC LIMIT 10
    `;

    // Diary summary
    const [diaryCount] = await sql`SELECT COUNT(*) AS cnt FROM neuro_resource_diary WHERE user_id = ${userId}`;
    const [diaryLast] = await sql`SELECT MAX(created_at) AS last_at FROM neuro_resource_diary WHERE user_id = ${userId}`;

    // Course progress
    const courseProgress = await sql`SELECT * FROM course_progress WHERE user_id = ${userId}`;

    // User stats
    const userStats = await sql`SELECT * FROM user_stats WHERE user_id = ${userId}`;

    // Pack 21: Purchases linked by user_id OR email
    const purchaseRows = await sql`
      SELECT id, product, payment_status, amount_total, currency, consent_timestamp, stripe_session_id
      FROM consent_log
      WHERE (user_id = ${userId} OR email = ${user.email})
        AND payment_status IN ('paid','completed')
      ORDER BY consent_timestamp DESC
    `;
    const purchases = purchaseRows.map(r => {
      const purchasedAt = r.consent_timestamp || new Date();
      const activationDate = new Date(new Date(purchasedAt).getTime() + 14 * 24 * 60 * 60 * 1000);
      const now = Date.now();
      return {
        ...r,
        activation_date: activationDate.toISOString(),
        days_until_activation: Math.max(0, Math.ceil((activationDate.getTime() - now) / (24 * 60 * 60 * 1000))),
        is_activated: now >= activationDate.getTime()
      };
    });

    res.json({
      user,
      test_result: testResult || null,
      rehab_application: rehabApp || null,
      neuromap_summary: {
        nodes_count: parseInt(nmCount.cnt),
        last_entry_at: nmLastEntry?.last_at || null,
        top_concepts: topConcepts
      },
      diary_summary: {
        entries_count: parseInt(diaryCount.cnt),
        last_entry_at: diaryLast?.last_at || null
      },
      course_progress: courseProgress,
      user_stats: userStats,
      purchases: purchases
    });
  } catch (err) {
    console.error('GET /api/admin/users/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: User NeuroMap graph (read-only) ──
app.get('/api/admin/users/:id/neuromap', requireAuth, async (req, res) => {
  try {
    if(req.user.id!==req.params.id && !(await personalAccess.grants(req.params.id,req.user.id,'neuromap')).length)return res.status(403).json({error:'Scoped access required'});
    const userId = req.params.id;
    const nodes = await sql`SELECT * FROM nm_nodes WHERE user_id = ${userId}`;
    const links = await sql`SELECT * FROM nm_links WHERE user_id = ${userId}`;
    const visible=await personalAccess.rows(userId,req.user.id,'neuromap',nodes,'last_seen_at');
    const ids=new Set(visible.map(n=>n.id));
    const visibleLinks=await personalAccess.rows(userId,req.user.id,'neuromap',links,'last_seen_at');
    res.json({nodes:visible,links:visibleLinks.filter(l=>ids.has(l.from_node_id)&&ids.has(l.to_node_id))});
  } catch (err) {
    console.error('GET /api/admin/users/:id/neuromap:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: User diary (read-only) ──
app.get('/api/admin/users/:id/diary', requireAuth, async (req, res) => {
  try {
    if(req.user.id!==req.params.id && !(await personalAccess.grants(req.params.id,req.user.id,'diary')).length)return res.status(403).json({error:'Scoped access required'});
    const userId = req.params.id;
    const entries = await sql`
      SELECT * FROM neuro_resource_diary WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 500
    `;
    res.json({entries:await personalAccess.rows(userId,req.user.id,'diary',entries,'created_at')});
  } catch (err) {
    console.error('GET /api/admin/users/:id/diary:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: User progress (read-only) ──
app.get('/api/admin/users/:id/progress', requireAuth, async (req, res) => {
  try {
    if(req.user.id!==req.params.id && !(await personalAccess.grants(req.params.id,req.user.id,'progress')).length)return res.status(403).json({error:'Scoped access required'});
    const userId = req.params.id;
    const progress = await sql`SELECT * FROM course_progress WHERE user_id = ${userId}`;
    res.json({progress:await personalAccess.rows(userId,req.user.id,'progress',progress,'updated_at')});
  } catch (err) {
    console.error('GET /api/admin/users/:id/progress:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── ADMIN: Change user role (superadmin only) ──
app.patch('/api/admin/users/:id/role', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Only superadmin/founder can change roles' });
    }

    const targetId = req.params.id;
    const { role } = req.body;
    const VALID_ROLES = ['user', 'client', 'specialist', 'admin', 'superadmin', 'founder'];
    if (!role || !VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Invalid role. Valid: ' + VALID_ROLES.join(', ') });
    }

    // Prevent superadmin from changing own role
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'Cannot change your own role' });
    }

    const [target] = await sql`SELECT id, email, role, monad_access, monad_human_id FROM users WHERE id = ${targetId}`;
    if (!target) return res.status(404).json({ error: 'User not found' });

    const oldRole = target.role;
    await sql`UPDATE users SET role = ${role} WHERE id = ${targetId}`;

    // Known Monad humans + admin roles: keep monad_access / human_id in sync
    const emailKey = String(target.email || '').toLowerCase();
    const mappedHuman = (monadSvc.EMAIL_HUMAN_MAP || {})[emailKey];
    if (mappedHuman && ['admin', 'founder', 'specialist', 'superadmin'].includes(role)) {
      await sql`
        UPDATE users SET monad_human_id = ${mappedHuman}, monad_access = TRUE
        WHERE id = ${targetId}`;
    }

    console.log(`[ROLE CHANGE] ${req.user.id} changed ${targetId} from ${oldRole} to ${role}`);
    res.json({ ok: true, old_role: oldRole, new_role: role, hint: 'User must refresh the cabinet to see the new role' });
  } catch (err) {
    console.error('PATCH /api/admin/users/:id/role:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/admin/users/:id/monad-access — grant/revoke Monad LK tab (superadmin/founder)
// body: { monad_access: boolean, monad_human_id?: string|null }
app.patch('/api/admin/users/:id/monad-access', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT id, role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Only superadmin/founder can grant Monad access' });
    }
    const targetId = req.params.id;
    const [target] = await sql`SELECT id, email, role, monad_access, monad_human_id FROM users WHERE id = ${targetId}`;
    if (!target) return res.status(404).json({ error: 'User not found' });

    let access = target.monad_access;
    if (typeof req.body?.monad_access === 'boolean') access = req.body.monad_access;

    let humanId = target.monad_human_id;
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'monad_human_id')) {
      const raw = req.body.monad_human_id;
      if (raw == null || raw === '') humanId = null;
      else {
        humanId = String(raw).trim().toLowerCase();
        if (!/^[a-z0-9_]{2,40}$/.test(humanId)) {
          return res.status(400).json({ error: 'monad_human_id must be slug like nastya / nikita' });
        }
      }
    }

    // Privileged roles always have tab access — flag is informational/redundant.
    if (['superadmin', 'founder'].includes(target.role)) access = true;

    await sql`UPDATE users SET monad_access = ${!!access}, monad_human_id = ${humanId} WHERE id = ${targetId}`;
    console.log(`[MONAD ACCESS] ${caller[0].id} → ${targetId} access=${!!access} human=${humanId}`);
    res.json({
      ok: true,
      user_id: targetId,
      monad_access: !!access,
      monad_human_id: humanId,
      email: target.email,
    });
  } catch (err) {
    console.error('PATCH /api/admin/users/:id/monad-access:', err);
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════════════
//  EXTERNAL FIELD — objective environmental signals (sun/moon/earth/weather/
//  cosmos/social/experimental). Sources are isolated under services/external/*;
//  a poller ingests them into external_signal_events; users read via the API.
//  Tone is factual/observational — no predictions, no medical claims.
// ════════════════════════════════════════════════════════════════════════════
const EXT_SOURCES = {
  noaa:    { load: () => require('./services/external/noaa'),    everyMs: 10 * 60 * 1000 },
  donki:   { load: () => require('./services/external/donki'),   everyMs: 60 * 60 * 1000 },
  usgs:    { load: () => require('./services/external/usgs'),    everyMs: 15 * 60 * 1000 },
  // gracedb (LIGO/Virgo/KAGRA GW) removed — Nick P6-final: Cosmos layer retired.
  gdelt:   { load: () => require('./services/external/gdelt'),   everyMs: 60 * 60 * 1000 },
  moon:    { load: () => require('./services/external/moon'),    everyMs: 24 * 60 * 60 * 1000 },
  // eclipses (solar+lunar) feed the moon layer — authoritative NASA canon table.
  eclipse: { load: () => require('./services/external/eclipse'), everyMs: 24 * 60 * 60 * 1000 }
};

async function extInsert(ev) {
  const rows = await sql`
    INSERT INTO external_signal_events
      (user_id, layer, source, source_url, event_type, title, description, timestamp,
       start_time, end_time, severity, location_scope, latitude, longitude, dedup_key, raw_payload)
    VALUES (${ev.user_id || null}, ${ev.layer}, ${ev.source}, ${ev.source_url || null},
       ${ev.event_type || null}, ${ev.title || null}, ${ev.description || null}, ${ev.timestamp},
       ${ev.start_time || null}, ${ev.end_time || null}, ${ev.severity || null},
       ${ev.location_scope || 'global'}, ${ev.latitude != null ? ev.latitude : null},
       ${ev.longitude != null ? ev.longitude : null}, ${ev.dedup_key || null},
       ${JSON.stringify(ev.raw_payload || {})}::jsonb)
    ON CONFLICT (dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
    RETURNING id`;
  return rows.length ? rows[0].id : null;
}

function extSignificant(ev) {
  if (ev.layer === 'sun' && /^[MX]/.test(ev.severity || '')) return true;       // M/X flares
  if (ev.event_type === 'cme' || ev.event_type === 'geomagnetic_storm') return true;
  if (ev.layer === 'earth' && /Kp(\d)/.test(ev.severity || '')) { const kp = parseFloat((ev.severity.match(/Kp(\d+(\.\d+)?)/) || [])[1]); return kp >= 5; }
  if (ev.event_type === 'earthquake') { const m = parseFloat((ev.severity || '').replace('M', '')); return m >= 5.5; }
  return false;
}
function extNotifyBody(ev) {
  if (ev.event_type === 'flare') return 'Solar flare detected: ' + (ev.severity || '') + ' class. Source: ' + ev.source + '. Potential Earth-directed effects depend on CME confirmation.';
  if (ev.event_type === 'cme') return 'Coronal mass ejection recorded. Source: ' + ev.source + '. Event saved to External Field timeline.';
  if (ev.layer === 'earth' && /Kp/.test(ev.severity || '')) return 'Geomagnetic activity increased: ' + ev.severity + '. Event saved to External Field timeline.';
  if (ev.event_type === 'earthquake') return ev.title + '. Source: USGS. Event saved to Earth layer.';
  return ev.title + '. Event saved to External Field timeline.';
}
async function extNotify(ev, eventId) {
  if (!extSignificant(ev)) return;
  let subs;
  try { subs = await sql`SELECT user_id, config FROM external_field_subscriptions`; } catch (e) { return; }
  for (const s of subs) {
    try {
      const cfg = (s.config || {})[ev.layer];
      if (!cfg || !cfg.enabled || !cfg.notify) continue;
      const body = extNotifyBody(ev);
      await sql`INSERT INTO external_field_notifications (user_id, event_id, layer, title, body) VALUES (${s.user_id}, ${eventId}, ${ev.layer}, ${ev.title}, ${body})`;
      await sql`INSERT INTO notifications (user_id, kind, payload) VALUES (${s.user_id}, 'external_field', ${JSON.stringify({ layer: ev.layer, title: ev.title, body: body, event_id: eventId })}::jsonb)`;
    } catch (e) { /* one user's notify failure must not block others */ }
  }
}
async function runExtSource(name) {
  try {
    const mod = EXT_SOURCES[name].load();
    const events = await mod.fetchLatest({ nasaKey: process.env.NASA_API_KEY || 'DEMO_KEY' });
    let added = 0;
    for (const ev of (events || [])) {
      if (!ev || !ev.timestamp || !ev.layer) continue;
      const id = await extInsert(ev);
      if (id) { added++; await extNotify(ev, id); }
    }
    if (added) console.log('[ext/' + name + '] +' + added + ' new events');
  } catch (e) { console.warn('[ext/' + name + '] poll failed:', e.message); }
}
function startExternalPoller() {
  if (!process.env.DATABASE_URL) return;
  Object.keys(EXT_SOURCES).forEach(function (name, i) {
    setTimeout(function () { runExtSource(name); }, 5000 + i * 3000);   // staggered first run
    setInterval(function () { runExtSource(name); }, EXT_SOURCES[name].everyMs);
  });
  console.log('[ext] External Field poller started');
}

// ── PACK F / B9: Body-Functions library + circuits + region relations ───────
// Reference data (no PII) — served without auth; tool *visibility* is still gated
// by tool-access in the UI. Used by the Body Functions tool, the atlas relations
// panel, and course-embedded function blocks.

// GET /api/anatomy/functions?q=&category=&limit= — search/list functions
app.get('/api/anatomy/functions', async (req, res) => {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    const category = (req.query.category || '').trim().toLowerCase();
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
    let rows;
    if (q) {
      const like = '%' + q + '%';
      rows = await sql`SELECT * FROM anatomy_functions
        WHERE (${category} = '' OR lower(category) = ${category})
          AND (lower(name_en) LIKE ${like} OR lower(coalesce(name_ru,'')) LIKE ${like}
               OR lower(coalesce(name_es,'')) LIKE ${like}
               OR lower(coalesce(description_en,'')) LIKE ${like}
               OR EXISTS (SELECT 1 FROM unnest(tags) tg WHERE lower(tg) LIKE ${like}))
        ORDER BY category, name_en LIMIT ${limit}`;
    } else if (category) {
      rows = await sql`SELECT * FROM anatomy_functions WHERE lower(category) = ${category} ORDER BY name_en LIMIT ${limit}`;
    } else {
      rows = await sql`SELECT * FROM anatomy_functions ORDER BY category, name_en LIMIT ${limit}`;
    }
    res.json({ ok: true, functions: rows });
  } catch (err) { console.error('GET /api/anatomy/functions:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/anatomy/functions/:slug — one function with its resolved circuits
app.get('/api/anatomy/functions/:slug', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM anatomy_functions WHERE slug = ${req.params.slug}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const fn = rows[0];
    let circuits = [];
    if (fn.circuit_ids && fn.circuit_ids.length) {
      circuits = await sql`SELECT * FROM anatomy_circuits WHERE id = ANY(${fn.circuit_ids}::int[]) ORDER BY name_en`;
    }
    res.json({ ok: true, function: fn, circuits });
  } catch (err) { console.error('GET /api/anatomy/functions/:slug:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/anatomy/circuits — all named circuits
app.get('/api/anatomy/circuits', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM anatomy_circuits ORDER BY name_en`;
    res.json({ ok: true, circuits: rows });
  } catch (err) { console.error('GET /api/anatomy/circuits:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/anatomy/relations?region=slug — relations touching a region (both dirs)
app.get('/api/anatomy/relations', async (req, res) => {
  try {
    const region = (req.query.region || '').trim();
    let rows;
    if (region) {
      rows = await sql`SELECT * FROM anatomy_region_relations WHERE region_a = ${region} OR region_b = ${region}`;
    } else {
      rows = await sql`SELECT * FROM anatomy_region_relations ORDER BY region_a, region_b`;
    }
    res.json({ ok: true, relations: rows });
  } catch (err) { console.error('GET /api/anatomy/relations:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/anatomy/regions/:id/links — everything connected to a region:
// related regions, named circuits, functions and conditions that involve it.
// Backs the Anatomy-tab side panel cross-links (B9 + F5).
app.get('/api/anatomy/regions/:id/links', async (req, res) => {
  try {
    const id = req.params.id;
    const [relations, circuits, functions, conditions] = await Promise.all([
      sql`SELECT * FROM anatomy_region_relations WHERE region_a = ${id} OR region_b = ${id}`,
      sql`SELECT id, slug, name_en, name_ru, name_es FROM anatomy_circuits WHERE ${id} = ANY(region_ids)`,
      sql`SELECT id, slug, name_en, name_ru, name_es, category FROM anatomy_functions WHERE ${id} = ANY(region_ids) ORDER BY name_en`,
      sql`SELECT id, slug, name_en, name_ru, name_es, category, is_neurodevelopmental FROM human_conditions WHERE ${id} = ANY(affected_region_ids) ORDER BY name_en`
    ]);
    res.json({ ok: true, region: id, relations, circuits, functions, conditions });
  } catch (err) { console.error('GET /api/anatomy/regions/:id/links:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/anatomy/conditions?q=&category=&limit= — diagnoses / states (tab 3)
app.get('/api/anatomy/conditions', async (req, res) => {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    const category = (req.query.category || '').trim().toLowerCase();
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
    let rows;
    if (q) {
      const like = '%' + q + '%';
      rows = await sql`SELECT * FROM human_conditions
        WHERE (${category} = '' OR lower(category) = ${category})
          AND (lower(name_en) LIKE ${like} OR lower(coalesce(name_ru,'')) LIKE ${like}
               OR lower(coalesce(name_es,'')) LIKE ${like}
               OR lower(coalesce(description_en,'')) LIKE ${like})
        ORDER BY category, name_en LIMIT ${limit}`;
    } else if (category) {
      rows = await sql`SELECT * FROM human_conditions WHERE lower(category) = ${category} ORDER BY name_en LIMIT ${limit}`;
    } else {
      rows = await sql`SELECT * FROM human_conditions ORDER BY category, name_en LIMIT ${limit}`;
    }
    res.json({ ok: true, conditions: rows });
  } catch (err) { console.error('GET /api/anatomy/conditions:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/anatomy/conditions/:slug — one condition with its resolved functions
app.get('/api/anatomy/conditions/:slug', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM human_conditions WHERE slug = ${req.params.slug}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const cond = rows[0];
    let functions = [];
    if (cond.affected_function_ids && cond.affected_function_ids.length) {
      functions = await sql`SELECT * FROM anatomy_functions WHERE id = ANY(${cond.affected_function_ids}::int[]) ORDER BY name_en`;
    }
    res.json({ ok: true, condition: cond, functions });
  } catch (err) { console.error('GET /api/anatomy/conditions/:slug:', err); res.status(500).json({ error: err.message }); }
});

// ── PR#117: Diet / «Тип питания» ───────────────────────────────────────────
// Reference diet patterns (no PII) — served without auth, like anatomy/*. Per-user
// primary diet + the once-a-day "how I ate" event log are requireAuth. Diet events
// are mirrored onto the Personal Path via logJourney so a week of picks shows a
// pattern. Wrapped defensively so a pre-migration deploy (tables absent) 503s
// cleanly instead of 500-crashing the route.

// GET /api/diets — all diet patterns, sorted. Returns name_/description_/pros_/cons_
// in all three locales; the client's tr() picks the active language.
app.get('/api/diets', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM diets ORDER BY sort_order, name_en`;
    res.json({ ok: true, diets: rows });
  } catch (err) {
    if (/relation .*diets.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'diets table not migrated', diets: [] });
    console.error('GET /api/diets:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/diets/:slug — one diet + the diagnoses where it is recommended /
// contraindicated (joined to human_conditions for localized names).
app.get('/api/diets/:slug', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM diets WHERE slug = ${req.params.slug}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    let diagnoses = [];
    try {
      diagnoses = await sql`
        SELECT dd.diagnosis_slug AS slug, dd.recommendation, dd.notes,
               c.name_ru, c.name_en, c.name_es
        FROM diagnosis_diets dd
        LEFT JOIN human_conditions c ON c.slug = dd.diagnosis_slug
        WHERE dd.diet_id = ${rows[0].id}
        ORDER BY dd.recommendation, c.name_en`;
    } catch (je) { /* diagnosis_diets/human_conditions absent → empty */ }
    res.json({ ok: true, diet: rows[0], diagnoses });
  } catch (err) {
    if (/relation .*diets.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'diets table not migrated' });
    console.error('GET /api/diets/:slug:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/diagnoses/:slug/diets — reverse direction (the diets a diagnosis
// recommends / contraindicates). Provided for the Diagnoses tab (PR#115) to consume.
app.get('/api/diagnoses/:slug/diets', async (req, res) => {
  try {
    const rows = await sql`
      SELECT d.slug, d.name_ru, d.name_en, d.name_es, dd.recommendation, dd.notes
      FROM diagnosis_diets dd
      JOIN diets d ON d.id = dd.diet_id
      WHERE dd.diagnosis_slug = ${req.params.slug}
      ORDER BY dd.recommendation, d.sort_order`;
    res.json({ ok: true, diets: rows });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'diet tables not migrated', diets: [] });
    console.error('GET /api/diagnoses/:slug/diets:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/me/diet — this user's primary diet (the user_diet row + the diet object).
app.get('/api/me/diet', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const ud = await sql`SELECT primary_diet_slug, started_at, updated_at FROM user_diet WHERE user_id = ${userId}`;
    if (!ud.length || !ud[0].primary_diet_slug) return res.json({ ok: true, primary: null, diet: null });
    const d = await sql`SELECT * FROM diets WHERE slug = ${ud[0].primary_diet_slug}`;
    res.json({ ok: true, primary: ud[0], diet: d[0] || null });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'diet tables not migrated', primary: null });
    console.error('GET /api/me/diet:', err); res.status(500).json({ error: err.message });
  }
});

// PUT /api/me/diet — choose / change the primary diet. Body: { slug }.
app.put('/api/me/diet', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const slug = (req.body && req.body.slug ? String(req.body.slug) : '').slice(0, 60);
    if (!slug) return res.status(400).json({ error: 'slug required' });
    const exists = await sql`SELECT 1 FROM diets WHERE slug = ${slug}`;
    if (!exists.length) return res.status(404).json({ error: 'unknown diet' });
    await sql`INSERT INTO user_diet (user_id, primary_diet_slug, started_at, updated_at)
              VALUES (${userId}, ${slug}, CURRENT_DATE, now())
              ON CONFLICT (user_id) DO UPDATE SET primary_diet_slug = ${slug}, updated_at = now()`;
    res.json({ ok: true, primary_diet_slug: slug });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'diet tables not migrated' });
    console.error('PUT /api/me/diet:', err); res.status(500).json({ error: err.message });
  }
});

// POST /api/me/diet/event — record one daily "how I ate" pick. Body:
// { event_kind, notes?, label?, occurred_at?, dependent_id? }. Mirrors onto the
// Personal Path (journey_events kind='diet', layer='diet') so the pick is visible
// in time. `label` is the client-localized chip caption (jeLabel falls back to it).
app.post('/api/me/diet/event', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const b = req.body || {};
    const KINDS = ['clean','sugar_excess','alcohol_excess','overeating','skipped','heavy','other'];
    const kind = KINDS.includes(b.event_kind) ? b.event_kind : null;
    if (!kind) return res.status(400).json({ error: 'invalid event_kind' });
    const notes = b.notes ? String(b.notes).slice(0, 500) : null;
    const whenIso = b.occurred_at ? new Date(b.occurred_at).toISOString() : new Date().toISOString();
    const depId = b.dependent_id ? parseInt(b.dependent_id, 10) : null;
    const ins = await sql`INSERT INTO diet_events (user_id, event_kind, notes, occurred_at)
              VALUES (${userId}, ${kind}, ${notes}, ${whenIso}) RETURNING id`;
    // Mirror onto the Personal Path. payload.label = client-localized caption so the
    // Path node reads naturally; emoji + neutral kind kept for future localization.
    let jid = null;
    try {
      const label = b.label ? String(b.label).slice(0, 120) : ('🍽 ' + kind);
      // NOTE: layer MUST be one of the Path's lane buckets (practice|emotion|event|
      // thought|sensation|insight|xp_gain) — the evolution endpoint drops events whose
      // `layer` has no bucket. A diet pick is a daily life event → the `event` lane.
      jid = await logJourney(userId, 'diet', 'event',
        { label, event_kind: kind, notes: notes || undefined, icon: '🍽' },
        whenIso, depId, null);
    } catch (le) { console.warn('diet event → path:', le.message); }
    res.json({ ok: true, id: ins[0] && ins[0].id, journey_id: jid });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'diet tables not migrated' });
    console.error('POST /api/me/diet/event:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/me/diet/events?range=week|month|all — this user's recent diet picks.
app.get('/api/me/diet/events', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const range = (req.query.range || 'month').toLowerCase();
    const days = range === 'week' ? 7 : range === 'all' ? 3650 : 31;
    const from = new Date(Date.now() - days * 864e5).toISOString();
    const rows = await sql`SELECT id, event_kind, notes, occurred_at FROM diet_events
              WHERE user_id = ${userId} AND occurred_at >= ${from}
              ORDER BY occurred_at DESC LIMIT 400`;
    res.json({ ok: true, events: rows });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'diet tables not migrated', events: [] });
    console.error('GET /api/me/diet/events:', err); res.status(500).json({ error: err.message });
  }
});

// ── Exercises & Tests (migration 060) ──────────────────────────────────────
// exercise_definitions is the read-only catalog (10 cognitive tasks). Results
// are per-attempt scores; the client reads personal-best + a rough percentile.

// GET /api/exercises?category= — the catalog (ordered).
app.get('/api/exercises', async (req, res) => {
  try {
    const cat = (req.query.category || '').trim();
    const rows = cat
      ? await sql`SELECT * FROM exercise_definitions WHERE category = ${cat} ORDER BY sort_order, id`
      : await sql`SELECT * FROM exercise_definitions ORDER BY sort_order, id`;
    res.json({ ok: true, exercises: rows });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'exercise tables not migrated', exercises: [] });
    console.error('GET /api/exercises:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/exercises/:slug — one definition.
app.get('/api/exercises/:slug', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM exercise_definitions WHERE slug = ${req.params.slug}`;
    if (!rows.length) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true, exercise: rows[0] });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'exercise tables not migrated' });
    console.error('GET /api/exercises/:slug:', err); res.status(500).json({ error: err.message });
  }
});

// POST /api/exercises/result — save one attempt, return personal-best + percentile.
// Also mirrors the result onto the Personal Path as kind='exercise'.
app.post('/api/exercises/result', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const b = req.body || {};
    const slug = String(b.exercise_slug || '').slice(0, 64);
    if (!slug) return res.status(400).json({ error: 'exercise_slug required' });
    const level = Math.max(1, Math.min(10, parseInt(b.level, 10) || 1));
    const score = (b.score == null || isNaN(+b.score)) ? null : +b.score;
    const dur = (b.duration_ms == null || isNaN(+b.duration_ms)) ? null : Math.round(+b.duration_ms);
    const rt = (b.reaction_time_avg == null || isNaN(+b.reaction_time_avg)) ? null : +b.reaction_time_avg;
    const acc = (b.accuracy == null || isNaN(+b.accuracy)) ? null : +b.accuracy;
    const raw = JSON.stringify(b.raw_data || {});

    const ins = await sql`
      INSERT INTO exercise_results
        (user_id, exercise_slug, level, score, duration_ms, reaction_time_avg, accuracy, raw_data)
      VALUES (${userId}, ${slug}, ${level}, ${score}, ${dur}, ${rt}, ${acc}, ${raw}::jsonb)
      RETURNING id, completed_at`;

    // personal best (this exercise, any level) + attempt count
    const best = await sql`SELECT MAX(score) AS best, COUNT(*) AS attempts
                           FROM exercise_results WHERE user_id = ${userId} AND exercise_slug = ${slug}`;
    // rough percentile vs everyone's best-per-user for this exercise+level band
    let percentile = null;
    try {
      if (score != null) {
        const pc = await sql`
          WITH bests AS (
            SELECT user_id, MAX(score) AS s FROM exercise_results
            WHERE exercise_slug = ${slug} GROUP BY user_id
          )
          SELECT
            (SELECT COUNT(*) FROM bests WHERE s <= ${score})::float AS below,
            (SELECT COUNT(*) FROM bests)::float AS total`;
        if (pc[0] && pc[0].total > 0) percentile = Math.round((pc[0].below / pc[0].total) * 100);
      }
    } catch (pe) { /* percentile is best-effort */ }

    // mirror onto the Personal Path (kind='exercise', own lane)
    let journeyId = null;
    try {
      const def = await sql`SELECT name_ru, name_en, kind FROM exercise_definitions WHERE slug = ${slug}`;
      const nm = def[0] ? (def[0].name_ru || def[0].name_en || slug) : slug;
      const isScreen = def[0] && def[0].kind === 'screening_test';
      const band = (b.raw_data && b.raw_data.band) ? String(b.raw_data.band) : null;
      // Screeners: "PHQ-9 · 14 (band)". Exercises: "N-back · lvl 3 · 78".
      const label = isScreen
        ? nm + (score != null ? ' · ' + Math.round(score) : '') + (band ? ' · ' + band : '')
        : nm + ' · lvl ' + level + (score != null ? ' · ' + Math.round(score) : '');
      journeyId = await logJourney(userId, 'exercise', 'exercise',
        { label, icon: isScreen ? '🩺' : '🧠', exercise_slug: slug, level, score, accuracy: acc, reaction_time_avg: rt, screening: !!isScreen },
        new Date().toISOString(), null, null);
    } catch (je) { console.warn('exercise → path:', je.message); }

    res.json({
      ok: true, id: ins[0] && ins[0].id, journey_id: journeyId,
      personal_best: best[0] ? best[0].best : null,
      attempts: best[0] ? Number(best[0].attempts) : 1,
      percentile
    });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'exercise tables not migrated' });
    console.error('POST /api/exercises/result:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/me/exercises/results?slug=&limit= — this user's recent attempts + bests.
app.get('/api/me/exercises/results', requireAuth, async (req, res) => {
  try {
    const userId = req.user.id;
    const slug = (req.query.slug || '').trim();
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 50));
    const rows = slug
      ? await sql`SELECT id, exercise_slug, level, score, accuracy, reaction_time_avg, duration_ms, completed_at
                  FROM exercise_results WHERE user_id = ${userId} AND exercise_slug = ${slug}
                  ORDER BY completed_at DESC LIMIT ${limit}`
      : await sql`SELECT id, exercise_slug, level, score, accuracy, reaction_time_avg, duration_ms, completed_at
                  FROM exercise_results WHERE user_id = ${userId}
                  ORDER BY completed_at DESC LIMIT ${limit}`;
    const bests = await sql`SELECT exercise_slug, MAX(score) AS best, COUNT(*) AS attempts
                            FROM exercise_results WHERE user_id = ${userId} GROUP BY exercise_slug`;
    res.json({ ok: true, results: rows, bests });
  } catch (err) {
    if (/does not exist/i.test(err.message)) return res.status(503).json({ error: 'exercise tables not migrated', results: [], bests: [] });
    console.error('GET /api/me/exercises/results:', err); res.status(500).json({ error: err.message });
  }
});

// ── Sports (sub-section of the Functions tab, migration 055) ────────────────
// Mirrors the medications read pattern. `sports` holds a curated catalog whose
// target_tissues_* use BodyAtlas seed-ids → green (benefits) / red (overuse) 3D
// overlay reused from the medications tint path. Public read; graceful 503
// pre-migration so the Functions tab still works without the table.

// GET /api/sports?category=&q=&limit= — list/search
app.get('/api/sports', async (req, res) => {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    const category = (req.query.category || '').trim().toLowerCase();
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200);
    let rows;
    if (q) {
      const like = '%' + q + '%';
      rows = await sql`SELECT * FROM sports
        WHERE is_active = TRUE
          AND (${category} = '' OR lower(coalesce(category,'')) = ${category})
          AND (lower(coalesce(name_en,'')) LIKE ${like} OR lower(coalesce(name_ru,'')) LIKE ${like}
               OR lower(coalesce(name_es,'')) LIKE ${like})
        ORDER BY sort_order, name_en LIMIT ${limit}`;
    } else {
      rows = await sql`SELECT * FROM sports
        WHERE is_active = TRUE
          AND (${category} = '' OR lower(coalesce(category,'')) = ${category})
        ORDER BY sort_order, name_en LIMIT ${limit}`;
    }
    res.json({ ok: true, sports: rows });
  } catch (err) {
    if (/relation .*sports.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'sports table not migrated', sports: [] });
    console.error('GET /api/sports:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/sports/:slug — detail + the diagnoses it commonly benefits
app.get('/api/sports/:slug', async (req, res) => {
  try {
    const slug = String(req.params.slug || '').toLowerCase();
    const rows = await sql`SELECT * FROM sports WHERE slug = ${slug} AND is_active = TRUE`;
    if (!rows.length) return res.status(404).json({ error: 'sport not found' });
    let diagnoses = [];
    try {
      diagnoses = await sql`SELECT diagnosis_slug, is_primary FROM diagnosis_sports WHERE sport_id = ${rows[0].id}`;
    } catch (e) { /* join table optional */ }
    let injuries = [];
    try {
      injuries = await sql`SELECT diagnosis_slug FROM sport_injuries WHERE sport_slug = ${slug}`;
    } catch (e) { /* sport_injuries table optional (pre-mig061) */ }
    res.json({ ok: true, sport: rows[0], diagnoses, injuries });
  } catch (err) {
    if (/relation .*sports.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'sports table not migrated' });
    console.error('GET /api/sports/:slug:', err); res.status(500).json({ error: err.message });
  }
});

// GET /api/sport-injuries — bulk sport↔injury map (mirrors /api/medication-links).
// The client builds both directions: injuries-per-sport and sports-per-injury.
app.get('/api/sport-injuries', async (req, res) => {
  try {
    const rows = await sql`SELECT sport_slug, diagnosis_slug FROM sport_injuries`;
    res.json({ ok: true, links: rows });
  } catch (err) {
    if (/relation .*sport_injuries.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'sport_injuries not migrated', links: [] });
    console.error('GET /api/sport-injuries:', err); res.status(500).json({ error: err.message });
  }
});

// ── Scheduling of functions / sports / medications (migration 057) ──────────
// A schedule is a plan ("running every 2 days at 08:00", "metformin daily 08:00
// & 20:00, 500mg"). GET /api/me/schedule/events expands schedules into concrete
// dated occurrences over a window; the Personal Path draws those on the fly when
// its Functions / Sports / Medications layer toggles are on. Occurrences are NOT
// persisted to journey_events — a plan is not a felt event.

const SCHED_KINDS = ['function', 'sport', 'medication'];
const SCHED_FREQ = ['daily', 'every_n_days', 'weekly', 'custom'];
function schedSlug(v) { return String(v || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 80); }
// Normalize a client times[] payload → array of 'HH:MM' strings (max 6).
function schedTimes(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const t of arr) {
    const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
    if (!m) continue;
    const h = Math.min(23, parseInt(m[1], 10)), mi = Math.min(59, parseInt(m[2], 10));
    out.push(String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0'));
    if (out.length >= 6) break;
  }
  return out;
}
function schedWeekdays(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(n => parseInt(n, 10)).filter(n => n >= 0 && n <= 6).slice(0, 7);
}

// GET /api/me/schedules — this user's schedule definitions
app.get('/api/me/schedules', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const rows = await sql`SELECT id, kind, ref_slug, title, frequency_type, frequency_value,
        weekdays, times::text[] AS times, dose, start_date, end_date, enabled, created_at
      FROM user_schedules WHERE user_id = ${userId} ORDER BY enabled DESC, created_at DESC`;
    res.json({ ok: true, schedules: rows });
  } catch (err) {
    if (/relation .*user_schedules.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'schedules not migrated', schedules: [] });
    console.error('GET /api/me/schedules:', err); res.status(500).json({ error: err.message });
  }
});

// POST /api/me/schedules — create a schedule
app.post('/api/me/schedules', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const b = req.body || {};
    const kind = SCHED_KINDS.includes(b.kind) ? b.kind : null;
    const ref = schedSlug(b.ref_slug);
    if (!kind || !ref) return res.status(400).json({ error: 'kind and ref_slug required' });
    const freq = SCHED_FREQ.includes(b.frequency_type) ? b.frequency_type : 'daily';
    const fval = Math.max(1, Math.min(365, parseInt(b.frequency_value, 10) || 1));
    const times = schedTimes(b.times);
    const weekdays = schedWeekdays(b.weekdays);
    const dose = b.dose ? String(b.dose).slice(0, 120) : null;
    const title = b.title ? String(b.title).slice(0, 160) : ref;
    const startDate = b.start_date ? String(b.start_date).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const endDate = b.end_date ? String(b.end_date).slice(0, 10) : null;
    const ins = await sql`INSERT INTO user_schedules
        (user_id, kind, ref_slug, title, frequency_type, frequency_value, weekdays, times, dose, start_date, end_date, enabled)
      VALUES (${userId}, ${kind}, ${ref}, ${title}, ${freq}, ${fval}, ${weekdays}::int[], ${times}::time[], ${dose}, ${startDate}, ${endDate}, true)
      RETURNING id`;
    res.json({ ok: true, id: ins[0] && ins[0].id });
  } catch (err) {
    if (/relation .*user_schedules.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'schedules not migrated' });
    console.error('POST /api/me/schedules:', err); res.status(500).json({ error: err.message });
  }
});

// PUT /api/me/schedules/:id — update (partial: any of enabled/dose/frequency/times/dates)
app.put('/api/me/schedules/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'bad id' });
    const own = await sql`SELECT * FROM user_schedules WHERE id = ${id} AND user_id = ${userId}`;
    if (!own.length) return res.status(404).json({ error: 'not found' });
    const cur = own[0], b = req.body || {};
    const enabled = (b.enabled === undefined) ? cur.enabled : !!b.enabled;
    const freq = SCHED_FREQ.includes(b.frequency_type) ? b.frequency_type : cur.frequency_type;
    const fval = (b.frequency_value === undefined) ? cur.frequency_value : Math.max(1, Math.min(365, parseInt(b.frequency_value, 10) || 1));
    const times = (b.times === undefined) ? null : schedTimes(b.times);
    const weekdays = (b.weekdays === undefined) ? null : schedWeekdays(b.weekdays);
    const dose = (b.dose === undefined) ? cur.dose : (b.dose ? String(b.dose).slice(0, 120) : null);
    const endDate = (b.end_date === undefined) ? cur.end_date : (b.end_date ? String(b.end_date).slice(0, 10) : null);
    await sql`UPDATE user_schedules SET
        enabled = ${enabled}, frequency_type = ${freq}, frequency_value = ${fval},
        weekdays = COALESCE(${weekdays}::int[], weekdays),
        times = COALESCE(${times}::time[], times),
        dose = ${dose}, end_date = ${endDate}
      WHERE id = ${id} AND user_id = ${userId}`;
    res.json({ ok: true });
  } catch (err) { console.error('PUT /api/me/schedules/:id:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/me/schedules/:id
app.delete('/api/me/schedules/:id', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ error: 'bad id' });
    await sql`DELETE FROM user_schedules WHERE id = ${id} AND user_id = ${userId}`;
    res.json({ ok: true });
  } catch (err) { console.error('DELETE /api/me/schedules/:id:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/me/schedule/events?from=&to= — expand schedules into concrete dated
// occurrences over [from, to]. NOT persisted; the Path draws these on the fly.
// Each occurrence: { schedule_id, kind, ref_slug, title, dose, layer:'event',
// occurred_at, missed }. `missed` = the occurrence is in the past (a plan whose
// time already elapsed) so the Path can mark it distinctly.
app.get('/api/me/schedule/events', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const now = Date.now();
    const dayMs = 864e5;
    let from = req.query.from ? new Date(req.query.from) : new Date(now - 30 * dayMs);
    let to = req.query.to ? new Date(req.query.to) : new Date(now + 14 * dayMs);
    if (isNaN(from.getTime())) from = new Date(now - 30 * dayMs);
    if (isNaN(to.getTime())) to = new Date(now + 14 * dayMs);
    // cap the window to 400 days so a bad range can't explode the expansion
    if ((to - from) > 400 * dayMs) to = new Date(from.getTime() + 400 * dayMs);
    const rows = await sql`SELECT id, kind, ref_slug, title, frequency_type, frequency_value,
        weekdays, times::text[] AS times, dose, start_date, end_date
      FROM user_schedules WHERE user_id = ${userId} AND enabled = true`;
    const events = [];
    const fromDay = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
    const toDay = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));
    for (const s of rows) {
      const start = new Date(s.start_date);
      const end = s.end_date ? new Date(s.end_date) : null;
      const times = (Array.isArray(s.times) && s.times.length) ? s.times : ['09:00'];
      // iterate day by day within the intersection of [from,to] and [start,end]
      let d = new Date(Math.max(fromDay.getTime(), Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())));
      const last = end ? Math.min(toDay.getTime(), Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate())) : toDay.getTime();
      let guard = 0;
      while (d.getTime() <= last && guard < 800) {
        guard++;
        let hit = false;
        const daysSinceStart = Math.round((d.getTime() - Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())) / dayMs);
        if (daysSinceStart >= 0) {
          if (s.frequency_type === 'daily') hit = true;
          else if (s.frequency_type === 'every_n_days' || s.frequency_type === 'custom') hit = (daysSinceStart % Math.max(1, s.frequency_value)) === 0;
          else if (s.frequency_type === 'weekly') {
            const wd = new Date(d).getUTCDay();
            hit = (Array.isArray(s.weekdays) && s.weekdays.length) ? s.weekdays.indexOf(wd) >= 0 : (wd === new Date(start).getUTCDay());
          }
        }
        if (hit) {
          for (const t of times) {
            const m = String(t).match(/^(\d{1,2}):(\d{2})/);
            const hh = m ? parseInt(m[1], 10) : 9, mm = m ? parseInt(m[2], 10) : 0;
            const occ = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm));
            if (occ.getTime() < from.getTime() || occ.getTime() > to.getTime()) continue;
            events.push({
              schedule_id: s.id, kind: s.kind, ref_slug: s.ref_slug, title: s.title || s.ref_slug,
              dose: s.dose || null, layer: 'event', occurred_at: occ.toISOString(),
              missed: occ.getTime() < now
            });
            if (events.length >= 2000) break;
          }
        }
        d = new Date(d.getTime() + dayMs);
        if (events.length >= 2000) break;
      }
      if (events.length >= 2000) break;
    }
    res.json({ ok: true, events });
  } catch (err) {
    if (/relation .*user_schedules.* does not exist/i.test(err.message)) return res.status(503).json({ error: 'schedules not migrated', events: [] });
    console.error('GET /api/me/schedule/events:', err); res.status(500).json({ error: err.message });
  }
});

// ── Medications & Substances (PR#116) ───────────────────────────────────────
// Tab 4 of the Human Atlas. `medications` holds both real drugs (kind='medication')
// and psychoactive substances (kind='substance', harm-reduction framing).
// `diagnosis_medications` is a TEXT-slug join to human_conditions. target_organs_*
// use BodyAtlas seed-ids → green (therapeutic) / red (side-effect) 3D overlay.

// GET /api/medications?kind=&category=&q=&limit= — list/search
app.get('/api/medications', async (req, res) => {
  try {
    const q = (req.query.q || '').trim().toLowerCase();
    const kind = (req.query.kind || '').trim().toLowerCase();
    const category = (req.query.category || '').trim().toLowerCase();
    const limit = Math.min(parseInt(req.query.limit, 10) || 300, 500);
    let rows;
    if (q) {
      const like = '%' + q + '%';
      rows = await sql`SELECT * FROM medications
        WHERE is_active = TRUE
          AND (${kind} = '' OR kind = ${kind})
          AND (${category} = '' OR lower(coalesce(category,'')) = ${category})
          AND (lower(coalesce(name_en,'')) LIKE ${like} OR lower(coalesce(name_ru,'')) LIKE ${like}
               OR lower(coalesce(name_es,'')) LIKE ${like}
               OR EXISTS (SELECT 1 FROM unnest(coalesce(brand_us,'{}'::text[])) b WHERE lower(b) LIKE ${like})
               OR EXISTS (SELECT 1 FROM unnest(coalesce(brand_ru,'{}'::text[])) b WHERE lower(b) LIKE ${like}))
        ORDER BY sort_order, name_en LIMIT ${limit}`;
    } else {
      rows = await sql`SELECT * FROM medications
        WHERE is_active = TRUE
          AND (${kind} = '' OR kind = ${kind})
          AND (${category} = '' OR lower(coalesce(category,'')) = ${category})
        ORDER BY sort_order, name_en LIMIT ${limit}`;
    }
    res.json({ ok: true, medications: rows });
  } catch (err) { console.error('GET /api/medications:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/medication-links — the full diagnosis↔medication join (bulk, for the
// client to build both navigation directions without per-click round-trips).
app.get('/api/medication-links', async (req, res) => {
  try {
    const rows = await sql`SELECT dm.diagnosis_slug, m.slug AS medication_slug, dm.is_primary
      FROM diagnosis_medications dm JOIN medications m ON m.id = dm.medication_id
      WHERE m.is_active = TRUE`;
    res.json({ ok: true, links: rows });
  } catch (err) { console.error('GET /api/medication-links:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/diagnoses/:slug/medications — meds prescribed for one diagnosis
app.get('/api/diagnoses/:slug/medications', async (req, res) => {
  try {
    const rows = await sql`SELECT m.*, dm.is_primary, dm.notes AS link_notes
      FROM diagnosis_medications dm JOIN medications m ON m.id = dm.medication_id
      WHERE dm.diagnosis_slug = ${req.params.slug} AND m.is_active = TRUE
      ORDER BY dm.is_primary DESC, m.sort_order, m.name_en`;
    res.json({ ok: true, medications: rows });
  } catch (err) { console.error('GET /api/diagnoses/:slug/medications:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/medications/:id/diagnoses — reverse: diagnoses where a med is used
// (:id accepts the numeric id OR the slug).
app.get('/api/medications/:id/diagnoses', async (req, res) => {
  try {
    const raw = req.params.id;
    const num = /^\d+$/.test(raw) ? parseInt(raw, 10) : null;
    const rows = await sql`SELECT c.slug, c.name_en, c.name_ru, c.name_es, c.category, dm.is_primary
      FROM diagnosis_medications dm
      JOIN medications m ON m.id = dm.medication_id
      JOIN human_conditions c ON c.slug = dm.diagnosis_slug
      WHERE (${num}::bigint IS NOT NULL AND m.id = ${num}::bigint) OR m.slug = ${raw}
      ORDER BY dm.is_primary DESC, c.name_en`;
    res.json({ ok: true, diagnoses: rows });
  } catch (err) { console.error('GET /api/medications/:id/diagnoses:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/medications/:slug — full detail + the diagnoses it is prescribed for
app.get('/api/medications/:slug', async (req, res) => {
  try {
    const rows = await sql`SELECT * FROM medications WHERE slug = ${req.params.slug} AND is_active = TRUE`;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const med = rows[0];
    const diagnoses = await sql`SELECT c.slug, c.name_en, c.name_ru, c.name_es, c.category, dm.is_primary
      FROM diagnosis_medications dm JOIN human_conditions c ON c.slug = dm.diagnosis_slug
      WHERE dm.medication_id = ${med.id}
      ORDER BY dm.is_primary DESC, c.name_en`;
    res.json({ ok: true, medication: med, diagnoses });
  } catch (err) { console.error('GET /api/medications/:slug:', err); res.status(500).json({ error: err.message }); }
});

// ─────────────────────────────────────────────────────────────────────────
// LIBRARY (PR Library) — six content kinds: terms · articles · theories ·
// research · functions · methods. `content` is JSONB keyed by language; the
// server localizes to ?lang= (falls back to en). Reads are public; writes are
// superadmin-only. The neon `sql` tag has no dynamic-identifier form, so every
// table is addressed by a per-kind static tagged-template query (no string
// interpolation of table names, no sql.query()).
// ─────────────────────────────────────────────────────────────────────────
const LIBRARY_KINDS = {
  terms:     { cols: [['related_slugs', 'text[]']] },
  articles:  { cols: [['format', 'text'], ['pdf_url', 'text'], ['pdf_filename', 'text'], ['cover_url', 'text'], ['authors', 'text[]'], ['source_url', 'text']] },
  theories:  { cols: [['status', 'text'], ['sources', 'text[]']] },
  research:  { cols: [['topic', 'text'], ['source_url', 'text'], ['authors', 'text[]'], ['format', 'text'], ['pdf_url', 'text'], ['pdf_filename', 'text']] },
  functions: { cols: [['body_regions', 'text[]']] },
  methods:   { cols: [['category', 'text']] }
};
const LIB_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
function libLocalize(row, lang) {
  if (!row) return row;
  const c = row.content || {};
  const langs = Object.keys(c);
  const picked = c[lang] || c.en || (langs.length ? c[langs[0]] : {}) || {};
  return Object.assign({}, row, { content: picked, langs });
}
function libTitleOf(loc) {
  const c = (loc && loc.content) || {};
  return c.title || c.name || c.term || loc.slug;
}

// Per-kind SELECT (list, all active).
function libSelectAll(kind) {
  switch (kind) {
    case 'terms':     return sql`SELECT * FROM library_terms     WHERE is_active = TRUE ORDER BY sort_order, id`;
    case 'articles':  return sql`SELECT * FROM library_articles  WHERE is_active = TRUE ORDER BY sort_order, id`;
    case 'theories':  return sql`SELECT * FROM library_theories  WHERE is_active = TRUE ORDER BY sort_order, id`;
    case 'research':  return sql`SELECT * FROM library_research  WHERE is_active = TRUE ORDER BY sort_order, id`;
    case 'functions': return sql`SELECT * FROM library_functions WHERE is_active = TRUE ORDER BY sort_order, id`;
    case 'methods':   return sql`SELECT * FROM library_methods   WHERE is_active = TRUE ORDER BY sort_order, id`;
  }
  return Promise.resolve([]);
}
// Per-kind SELECT one by id or slug.
function libSelectOne(kind, byId, key) {
  switch (kind) {
    case 'terms':     return byId ? sql`SELECT * FROM library_terms     WHERE id = ${key}` : sql`SELECT * FROM library_terms     WHERE slug = ${key}`;
    case 'articles':  return byId ? sql`SELECT * FROM library_articles  WHERE id = ${key}` : sql`SELECT * FROM library_articles  WHERE slug = ${key}`;
    case 'theories':  return byId ? sql`SELECT * FROM library_theories  WHERE id = ${key}` : sql`SELECT * FROM library_theories  WHERE slug = ${key}`;
    case 'research':  return byId ? sql`SELECT * FROM library_research  WHERE id = ${key}` : sql`SELECT * FROM library_research  WHERE slug = ${key}`;
    case 'functions': return byId ? sql`SELECT * FROM library_functions WHERE id = ${key}` : sql`SELECT * FROM library_functions WHERE slug = ${key}`;
    case 'methods':   return byId ? sql`SELECT * FROM library_methods   WHERE id = ${key}` : sql`SELECT * FROM library_methods   WHERE slug = ${key}`;
  }
  return Promise.resolve([]);
}
// Per-kind upsert (by slug). `b` carries slug, content (object) + kind extras + sort_order.
function libUpsert(kind, b, userId) {
  const content = JSON.stringify(b.content || {});
  const so = Number(b.sort_order) || 100;
  switch (kind) {
    case 'terms':
      return sql`INSERT INTO library_terms (slug, content, related_slugs, sort_order, created_by)
        VALUES (${b.slug}, ${content}::jsonb, ${b.related_slugs || []}::text[], ${so}, ${userId})
        ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, related_slugs = EXCLUDED.related_slugs,
          sort_order = EXCLUDED.sort_order, updated_at = now() RETURNING *`;
    case 'theories':
      return sql`INSERT INTO library_theories (slug, content, status, sources, sort_order, created_by)
        VALUES (${b.slug}, ${content}::jsonb, ${b.status || null}, ${b.sources || []}::text[], ${so}, ${userId})
        ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, status = EXCLUDED.status, sources = EXCLUDED.sources,
          sort_order = EXCLUDED.sort_order, updated_at = now() RETURNING *`;
    case 'articles':
      return sql`INSERT INTO library_articles (slug, content, format, cover_url, authors, source_url, sort_order, created_by)
        VALUES (${b.slug}, ${content}::jsonb, ${b.format || 'rich'}, ${b.cover_url || null}, ${b.authors || []}::text[], ${b.source_url || null}, ${so}, ${userId})
        ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, format = EXCLUDED.format, cover_url = EXCLUDED.cover_url,
          authors = EXCLUDED.authors, source_url = EXCLUDED.source_url, sort_order = EXCLUDED.sort_order, updated_at = now() RETURNING *`;
    case 'research':
      return sql`INSERT INTO library_research (slug, content, topic, source_url, authors, format, sort_order, created_by)
        VALUES (${b.slug}, ${content}::jsonb, ${b.topic || null}, ${b.source_url || null}, ${b.authors || []}::text[], ${b.format || 'rich'}, ${so}, ${userId})
        ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, topic = EXCLUDED.topic, source_url = EXCLUDED.source_url,
          authors = EXCLUDED.authors, format = EXCLUDED.format, sort_order = EXCLUDED.sort_order, updated_at = now() RETURNING *`;
    case 'functions':
      return sql`INSERT INTO library_functions (slug, content, body_regions, sort_order, created_by)
        VALUES (${b.slug}, ${content}::jsonb, ${b.body_regions || []}::text[], ${so}, ${userId})
        ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, body_regions = EXCLUDED.body_regions,
          sort_order = EXCLUDED.sort_order, updated_at = now() RETURNING *`;
    case 'methods':
      return sql`INSERT INTO library_methods (slug, content, category, sort_order, created_by)
        VALUES (${b.slug}, ${content}::jsonb, ${b.category || null}, ${so}, ${userId})
        ON CONFLICT (slug) DO UPDATE SET content = EXCLUDED.content, category = EXCLUDED.category,
          sort_order = EXCLUDED.sort_order, updated_at = now() RETURNING *`;
  }
  return Promise.resolve([]);
}
function libDeleteById(kind, id) {
  switch (kind) {
    case 'terms':     return sql`DELETE FROM library_terms     WHERE id = ${id}`;
    case 'articles':  return sql`DELETE FROM library_articles  WHERE id = ${id}`;
    case 'theories':  return sql`DELETE FROM library_theories  WHERE id = ${id}`;
    case 'research':  return sql`DELETE FROM library_research  WHERE id = ${id}`;
    case 'functions': return sql`DELETE FROM library_functions WHERE id = ${id}`;
    case 'methods':   return sql`DELETE FROM library_methods   WHERE id = ${id}`;
  }
  return Promise.resolve([]);
}
function libSetPdf(kind, id, url, filename) {
  if (kind === 'articles') return sql`UPDATE library_articles SET pdf_url = ${url}, pdf_filename = ${filename}, format = 'pdf', updated_at = now() WHERE id = ${id} RETURNING *`;
  if (kind === 'research') return sql`UPDATE library_research SET pdf_url = ${url}, pdf_filename = ${filename}, format = 'pdf', updated_at = now() WHERE id = ${id} RETURNING *`;
  return Promise.resolve([]);
}

// GET /api/library — flat index across all kinds (Course Builder tool picker).
app.get('/api/library', async (req, res) => {
  try {
    const lang = (req.query.lang || 'en').toString().slice(0, 5);
    const out = {};
    for (const kind of Object.keys(LIBRARY_KINDS)) {
      const rows = await libSelectAll(kind);
      out[kind] = rows.map(r => { const loc = libLocalize(r, lang); return { id: r.id, slug: r.slug, kind, title: libTitleOf(loc) }; });
    }
    res.json({ ok: true, lang, items: out });
  } catch (err) { console.error('GET /api/library:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/library/search?q=&lang=&limit= — ranked full-text search across ALL kinds.
// Registered BEFORE /api/library/:kind so "search" is never matched as a kind.
// Ranking: title match > kind/topic/synonym match > body match. Returns a flat,
// ranked list with a short snippet for the realtime dropdown + results page.
app.get('/api/library/search', async (req, res) => {
  try {
    const lang = (req.query.lang || 'en').toString().slice(0, 5);
    const q = (req.query.q || '').toString().trim().toLowerCase();
    const limit = Math.min(parseInt(req.query.limit, 10) || 25, 60);
    if (q.length < 2) return res.json({ ok: true, q, lang, items: [] });
    const kindLabel = { terms: 'terms glossary', articles: 'articles', theories: 'theories', research: 'research', functions: 'functions', methods: 'methods' };
    const out = [];
    for (const kind of Object.keys(LIBRARY_KINDS)) {
      let rows;
      try { rows = await libSelectAll(kind); } catch (e) { rows = []; }
      for (const r of rows) {
        const loc = libLocalize(r, lang);
        const c = loc.content || {};
        const title = String(libTitleOf(loc) || '');
        const tl = title.toLowerCase();
        // Secondary fields that deserve a mid-tier boost.
        const secParts = [c.summary, c.definition, c.abbr, c.proponents, r.topic,
          Array.isArray(c.synonyms) ? c.synonyms.join(' ') : '',
          Array.isArray(r.related_slugs) ? r.related_slugs.join(' ') : '',
          Array.isArray(r.authors) ? r.authors.join(' ') : ''].filter(Boolean).join(' • ');
        const sl = secParts.toLowerCase();
        const bodyStr = JSON.stringify(c).toLowerCase();
        let score = 0;
        if (tl === q) score += 200;
        else if (tl.startsWith(q)) score += 140;
        else if (tl.includes(q)) score += 100;
        if ((kindLabel[kind] || kind).includes(q)) score += 25;
        if (sl.includes(q)) score += 40;
        if (!score && bodyStr.includes(q)) score += 12;
        else if (score && bodyStr.includes(q)) score += 5;
        if ((r.slug || '').includes(q)) score += 8;
        if (!score) continue;
        // Build a short snippet around the first body match.
        let snippet = c.summary || c.definition || '';
        if (!snippet && bodyStr.includes(q)) {
          const plain = JSON.stringify(c).replace(/<[^>]*>/g, ' ').replace(/[{}\[\]"]/g, ' ').replace(/\s+/g, ' ');
          const idx = plain.toLowerCase().indexOf(q);
          if (idx >= 0) snippet = (idx > 40 ? '…' : '') + plain.slice(Math.max(0, idx - 40), idx + 80).trim() + '…';
        }
        snippet = String(snippet).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
        out.push({ kind, id: r.id, slug: r.slug, title, snippet, score });
      }
    }
    out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
    res.json({ ok: true, q, lang, items: out.slice(0, limit).map(({ score, ...rest }) => rest) });
  } catch (err) { console.error('GET /api/library/search:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/library/:kind?q=&lang= — list one kind (localized).
app.get('/api/library/:kind', async (req, res) => {
  try {
    if (!LIBRARY_KINDS[req.params.kind]) return res.status(404).json({ error: 'Unknown library kind' });
    const lang = (req.query.lang || 'en').toString().slice(0, 5);
    const rows = await libSelectAll(req.params.kind);
    let items = rows.map(r => libLocalize(r, lang));
    const q = (req.query.q || '').toString().trim().toLowerCase();
    if (q) items = items.filter(it => JSON.stringify(it.content || {}).toLowerCase().includes(q) || (it.slug || '').includes(q));
    res.json({ ok: true, kind: req.params.kind, lang, items });
  } catch (err) { console.error('GET /api/library/:kind:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/library/:kind/:idOrSlug?lang= — one item (localized).
app.get('/api/library/:kind/:id', async (req, res) => {
  try {
    if (!LIBRARY_KINDS[req.params.kind]) return res.status(404).json({ error: 'Unknown library kind' });
    const lang = (req.query.lang || 'en').toString().slice(0, 5);
    const key = req.params.id;
    const byId = /^\d+$/.test(key);
    const rows = await libSelectOne(req.params.kind, byId, byId ? Number(key) : key);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, kind: req.params.kind, lang, item: libLocalize(rows[0], lang) });
  } catch (err) { console.error('GET /api/library/:kind/:id:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/library/:kind — superadmin create/replace (upsert by slug).
app.post('/api/library/:kind', requireAuth, async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  try {
    if (!LIBRARY_KINDS[req.params.kind]) return res.status(404).json({ error: 'Unknown library kind' });
    const b = req.body || {};
    const slug = (b.slug || '').toString().trim().toLowerCase();
    if (!LIB_SLUG_RE.test(slug)) return res.status(400).json({ error: 'Invalid slug (lowercase a-z, 0-9, hyphen)' });
    b.slug = slug;
    if (!b.content || typeof b.content !== 'object') b.content = {};
    const rows = await libUpsert(req.params.kind, b, caller.id);
    res.json({ ok: true, item: rows[0] });
  } catch (err) { console.error('POST /api/library/:kind:', err); res.status(500).json({ error: err.message }); }
});

// PUT /api/library/:kind/:id — superadmin update by id (merge onto existing, re-upsert by slug).
app.put('/api/library/:kind/:id', requireAuth, async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  try {
    const cfg = LIBRARY_KINDS[req.params.kind];
    if (!cfg) return res.status(404).json({ error: 'Unknown library kind' });
    const id = Number(req.params.id); if (!id) return res.status(400).json({ error: 'Bad id' });
    const existRows = await libSelectOne(req.params.kind, true, id);
    if (!existRows.length) return res.status(404).json({ error: 'Not found' });
    const existing = existRows[0];
    const b = req.body || {};
    const merged = {
      slug: existing.slug,
      content: (b.content && typeof b.content === 'object') ? b.content : existing.content,
      sort_order: ('sort_order' in b) ? b.sort_order : existing.sort_order
    };
    for (const [c] of cfg.cols) merged[c] = (c in b) ? b[c] : existing[c];
    const rows = await libUpsert(req.params.kind, merged, existing.created_by || caller.id);
    res.json({ ok: true, item: rows[0] });
  } catch (err) { console.error('PUT /api/library/:kind/:id:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/library/:kind/:id — superadmin delete.
app.delete('/api/library/:kind/:id', requireAuth, async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  try {
    if (!LIBRARY_KINDS[req.params.kind]) return res.status(404).json({ error: 'Unknown library kind' });
    const id = Number(req.params.id); if (!id) return res.status(400).json({ error: 'Bad id' });
    await libDeleteById(req.params.kind, id);
    res.json({ ok: true });
  } catch (err) { console.error('DELETE /api/library/:kind/:id:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/library/:kind/:id/pdf — superadmin PDF upload (articles/research).
app.post('/api/library/:kind/:id/pdf', requireAuth, uploadLibrary.single('file'), async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  try {
    const kind = req.params.kind;
    if (kind !== 'articles' && kind !== 'research') return res.status(400).json({ error: 'PDF upload only for articles/research' });
    const id = Number(req.params.id); if (!id) return res.status(400).json({ error: 'Bad id' });
    if (!req.file) return res.status(400).json({ error: 'No file' });
    const mime = (req.file.mimetype || '').toLowerCase();
    if (mime !== 'application/pdf') return res.status(400).json({ error: 'Only PDF allowed' });
    const rows0 = await libSelectOne(kind, true, id);
    if (!rows0.length) return res.status(404).json({ error: 'Not found' });
    const safeName = (req.file.originalname || 'document.pdf').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
    const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
    const key = `library/${kind}/${rows0[0].slug}/${stamp}-${safeName}`.replace(/\.[^.]*$/, '') + '.pdf';
    const stored = await storeMediaAsset(key, req.file.buffer, 'application/pdf', `[library] add pdf ${rows0[0].slug}`, 'library');
    const url = stored.url || ('https://neuroattention.org/' + stored.key);
    const rows = await libSetPdf(kind, id, url, req.file.originalname || safeName);
    res.json({ ok: true, item: rows[0], pdf_url: url });
  } catch (err) { console.error('POST /api/library/:kind/:id/pdf:', err); res.status(500).json({ error: err.message }); }
});

// ── P8a: Library Personal Notes ────────────────────────────────────────────
// Per-user notes on any Library item. Every new note also mirrors onto the
// Personal Path as a journey_events row (kind='note', layer='event', source=
// 'library_note') so it shows on Path/Calendar and can deep-link back here.
const LIB_NOTE_KINDS = ['terms', 'articles', 'theories', 'research', 'functions', 'methods'];

// NOTE: paths are /api/library-notes (NOT /api/library/notes) so they don't collide
// with the /api/library/:kind dynamic routes registered earlier.
// GET /api/library-notes?kind= — all of my notes (for the "My Notes" sub-tab)
app.get('/api/library-notes', requireAuth, async (req, res) => {
  try {
    const kind = LIB_NOTE_KINDS.includes(String(req.query.kind || '')) ? String(req.query.kind) : null;
    const rows = kind
      ? await sql`SELECT id, kind, item_slug, item_title, selected_text, note, emotion, journey_event_id, created_at
                  FROM library_user_notes WHERE user_id = ${req.user.id} AND kind = ${kind}
                  ORDER BY created_at DESC`
      : await sql`SELECT id, kind, item_slug, item_title, selected_text, note, emotion, journey_event_id, created_at
                  FROM library_user_notes WHERE user_id = ${req.user.id}
                  ORDER BY created_at DESC`;
    res.json({ ok: true, notes: rows });
  } catch (err) { console.error('GET /api/library/notes:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/library-notes/:kind/:slug — my notes for one specific item (article panel)
app.get('/api/library-notes/:kind/:slug', requireAuth, async (req, res) => {
  try {
    if (!LIB_NOTE_KINDS.includes(req.params.kind)) return res.status(404).json({ error: 'Unknown library kind' });
    const rows = await sql`
      SELECT id, kind, item_slug, item_title, selected_text, note, emotion, journey_event_id, created_at
      FROM library_user_notes
      WHERE user_id = ${req.user.id} AND kind = ${req.params.kind} AND item_slug = ${req.params.slug}
      ORDER BY created_at DESC`;
    res.json({ ok: true, notes: rows });
  } catch (err) { console.error('GET /api/library/notes/:kind/:slug:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/library-notes — create a note (also mirrors to the Personal Path)
app.post('/api/library-notes', requireAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const kind = String(b.kind || '');
    const slug = String(b.item_slug || '');
    if (!LIB_NOTE_KINDS.includes(kind)) return res.status(400).json({ error: 'Unknown library kind' });
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) return res.status(400).json({ error: 'Bad item slug' });
    const note = String(b.note || '').trim().slice(0, 4000);
    if (!note) return res.status(400).json({ error: 'Empty note' });
    const selected = b.selected_text ? String(b.selected_text).slice(0, 2000) : null;
    const itemTitle = b.item_title ? String(b.item_title).slice(0, 300) : null;
    const emotion = b.emotion ? String(b.emotion).slice(0, 60) : null;

    // Mirror onto the Personal Path. layer MUST be a lane bucket (event) or the
    // evolution endpoint drops it. Emoji is embedded in payload.label to render.
    const preview = note.length > 60 ? note.slice(0, 57) + '…' : note;
    const label = '📖 ' + preview;
    const jid = await logJourney(req.user.id, 'note', 'event', {
      label,
      source: 'library_note',
      lib_kind: kind,
      article_slug: slug,
      article_title: itemTitle || slug,
      route: '/library/' + kind + '/' + slug,
      selected_text: selected || undefined,
      emotion: emotion || undefined,
      text: note
    });

    const rows = await sql`
      INSERT INTO library_user_notes (user_id, kind, item_slug, item_title, selected_text, note, emotion, journey_event_id)
      VALUES (${req.user.id}, ${kind}, ${slug}, ${itemTitle}, ${selected}, ${note}, ${emotion}, ${jid})
      RETURNING id, kind, item_slug, item_title, selected_text, note, emotion, journey_event_id, created_at`;
    // BUG-15: also mirror onto calendar_events so the note appears on the Calendar day.
    try {
      const now = new Date();
      const y = now.getFullYear(), m = String(now.getMonth()+1).padStart(2,'0'), d = String(now.getDate()).padStart(2,'0');
      const dateKey = y + '-' + m + '-' + d;
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      await sql`INSERT INTO calendar_events (user_id, date_key, time, title, event_type, duration)
        VALUES (${req.user.id}, ${dateKey}, ${hh + ':' + mm}, ${label}, ${'library_note'}, ${''})`;
    } catch (ce) { console.warn('library note calendar mirror:', ce.message); }
    res.json({ ok: true, note: rows[0] });
  } catch (err) { console.error('POST /api/library/notes:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/library-notes/:id — delete my note (+ its Path mirror event)
app.delete('/api/library-notes/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id); if (!id) return res.status(400).json({ error: 'Bad id' });
    const rows = await sql`SELECT journey_event_id FROM library_user_notes WHERE id = ${id} AND user_id = ${req.user.id}`;
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const jid = rows[0].journey_event_id;
    await sql`DELETE FROM library_user_notes WHERE id = ${id} AND user_id = ${req.user.id}`;
    if (jid) {
      try { await sql`DELETE FROM journey_events WHERE id = ${jid} AND user_id = ${req.user.id}`; } catch (e) {}
    }
    res.json({ ok: true });
  } catch (err) { console.error('DELETE /api/library/notes/:id:', err); res.status(500).json({ error: err.message }); }
});

// ── P8b: Atlas Compare snapshots ───────────────────────────────────────────
// GET /api/me/atlas-snapshots — my saved atlas states (most recent first)
app.get('/api/me/atlas-snapshots', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, taken_at, label, state FROM atlas_snapshots
      WHERE user_id = ${req.user.id} ORDER BY taken_at DESC LIMIT 60`;
    res.json({ ok: true, snapshots: rows });
  } catch (err) { console.error('GET /api/me/atlas-snapshots:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/me/atlas-snapshots — save a snapshot { label, state:{positive,negative,source} }
app.post('/api/me/atlas-snapshots', requireAuth, async (req, res) => {
  try {
    const b = req.body || {};
    const label = b.label ? String(b.label).slice(0, 120) : null;
    const state = (b.state && typeof b.state === 'object') ? b.state : {};
    // Guard the auto-snapshot: skip if an identical one was taken in the last 25 days.
    if (b.auto) {
      const recent = await sql`
        SELECT id FROM atlas_snapshots WHERE user_id = ${req.user.id}
          AND taken_at > now() - interval '25 days' ORDER BY taken_at DESC LIMIT 1`;
      if (recent.length) return res.json({ ok: true, skipped: 'recent', snapshot: null });
    }
    const rows = await sql`
      INSERT INTO atlas_snapshots (user_id, label, state)
      VALUES (${req.user.id}, ${label}, ${JSON.stringify(state)}::jsonb)
      RETURNING id, taken_at, label, state`;
    res.json({ ok: true, snapshot: rows[0] });
  } catch (err) { console.error('POST /api/me/atlas-snapshots:', err); res.status(500).json({ error: err.message }); }
});

// DELETE /api/me/atlas-snapshots/:id
app.delete('/api/me/atlas-snapshots/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id); if (!id) return res.status(400).json({ error: 'Bad id' });
    await sql`DELETE FROM atlas_snapshots WHERE id = ${id} AND user_id = ${req.user.id}`;
    res.json({ ok: true });
  } catch (err) { console.error('DELETE /api/me/atlas-snapshots/:id:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/external/events?layer=&from=&to=&limit= — global + this user's events
app.get('/api/external/events', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const layer = req.query.layer && /^[a-z]+$/.test(req.query.layer) ? req.query.layer : null;
    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 300);
    const from = req.query.from ? new Date(req.query.from).toISOString() : new Date(Date.now() - 30 * 864e5).toISOString();
    const to = req.query.to ? new Date(req.query.to).toISOString() : new Date().toISOString();
    const rows = layer
      ? await sql`SELECT id, user_id, layer, source, source_url, event_type, title, description, timestamp, start_time, end_time, severity, location_scope, latitude, longitude, raw_payload
                  FROM external_signal_events
                  WHERE layer = ${layer} AND (user_id IS NULL OR user_id = ${userId}) AND timestamp >= ${from} AND timestamp <= ${to}
                  ORDER BY timestamp DESC LIMIT ${limit}`
      : await sql`SELECT id, user_id, layer, source, source_url, event_type, title, description, timestamp, start_time, end_time, severity, location_scope, latitude, longitude, raw_payload
                  FROM external_signal_events
                  WHERE (user_id IS NULL OR user_id = ${userId}) AND timestamp >= ${from} AND timestamp <= ${to}
                  ORDER BY timestamp DESC LIMIT ${limit}`;

    // C1: the Social layer carries free-form English GDELT headlines. When the
    // user's UI language is RU/ES, attach title_translated / description_translated
    // (cached, provider-pluggable). No provider configured -> fields equal the
    // original so the frontend transparently falls back to English.
    const lang = (req.query.lang || '').toLowerCase().slice(0, 2);
    if (/^(ru|es)$/.test(lang)) {
      try {
        const { translateMany, isConfigured } = require('./services/translate');
        if (isConfigured()) {
          const social = rows.filter(r => r.layer === 'social');
          if (social.length) {
            const titles = await translateMany(social.map(r => r.title || ''), lang, 60);
            const descs = await translateMany(social.map(r => r.description || ''), lang, 60);
            social.forEach((r, i) => { r.title_translated = titles[i]; r.description_translated = descs[i]; });
          }
        }
      } catch (e) { console.warn('social translate skipped:', e.message); }
    }
    res.json({ ok: true, events: rows });
  } catch (err) { console.error('GET /api/external/events:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/external/history?layer=&from=&to=&lang= — historical events for a past
// date or date range (≤31 days). Served from external_field_cache and lazily
// backfilled from the public source APIs on a per-(source,day) cache MISS, then
// written back (idempotent). Distinct from /events, which reads the live poller
// table for the current window. Weather/experimental are client-side (per user
// location / no source) → this returns [] with a note. — PR EF-history (mig055)
const EXT_HISTORY_SOURCES = {
  sun:    ['noaa', 'donki'],   // NOAA 7-day flares (keyless) + DONKI archive (needs NASA key)
  earth:  ['usgs', 'donki'],   // USGS quakes (keyless, deep archive) + DONKI storms
  // cosmos layer retired (Nick P6-final) — no GraceDB source.
  social: ['gdelt'],
  moon:   ['moon', 'eclipse']  // pure astronomy + NASA eclipse canon, always available
};
function extDayKey(ts) { try { const d = new Date(ts); return isNaN(d) ? null : d.toISOString().slice(0, 10); } catch (e) { return null; } }
function extDayList(from, to) {
  const out = []; let d = new Date(from + 'T00:00:00Z'); const end = new Date(to + 'T00:00:00Z');
  for (let i = 0; i < 40 && d <= end; i++) { out.push(d.toISOString().slice(0, 10)); d = new Date(d.getTime() + 864e5); }
  return out;
}
app.get('/api/external/history', requireAuth, async (req, res) => {
  try {
    const layer = req.query.layer && /^[a-z]+$/.test(req.query.layer) ? req.query.layer : null;
    if (!layer || !EXT_HISTORY_SOURCES[layer]) return res.json({ ok: true, events: [], note: 'client_side' });
    const today = new Date().toISOString().slice(0, 10);
    let from = extDayKey(req.query.from) || today;
    let to = extDayKey(req.query.to) || from;
    if (from > to) { const s = from; from = to; to = s; }
    if (to > today) to = today;
    if (from > today) from = today;
    let days = extDayList(from, to);
    if (days.length > 31) { from = days[days.length - 31]; days = extDayList(from, to); }   // clamp to a month
    const wantDays = days;
    const sources = EXT_HISTORY_SOURCES[layer];
    let all = [];
    for (const src of sources) {
      let cached = [];
      try { cached = await sql`SELECT day, events FROM external_field_cache WHERE source = ${src} AND day >= ${from} AND day <= ${to}`; }
      catch (e) { cached = []; }
      const have = new Set(cached.map(r => (r.day instanceof Date ? r.day.toISOString().slice(0, 10) : String(r.day).slice(0, 10))));
      cached.forEach(r => (r.events || []).forEach(ev => all.push(ev)));
      const missing = wantDays.filter(d => !have.has(d));
      if (!missing.length) continue;
      const mFrom = missing[0], mTo = missing[missing.length - 1];
      let fetched = [], hardFail = false;
      try {
        const mod = EXT_SOURCES[src].load();
        if (mod.fetchHistory) fetched = await mod.fetchHistory({ from: mFrom, to: mTo + 'T23:59:59Z', nasaKey: process.env.NASA_API_KEY || 'DEMO_KEY' });
        else hardFail = true;   // source has no archive path — don't cache empty
      } catch (e) { hardFail = true; console.warn('[ext/history] ' + src + ':', e.message); }
      const bucket = {};
      (fetched || []).forEach(ev => { const k = extDayKey(ev.timestamp); if (k) (bucket[k] = bucket[k] || []).push(ev); });
      for (const d of extDayList(mFrom, mTo)) {
        if (have.has(d)) continue;
        const evs = bucket[d] || [];
        // On a hard fetch failure DON'T cache — else a transient 429/network blip
        // would pin this (source,day) to a permanent empty result. Serve whatever
        // arrived this round; a later request retries the miss.
        if (!hardFail) {
          try {
            await sql`INSERT INTO external_field_cache (source, day, layer, events, fetched_at)
                      VALUES (${src}, ${d}, ${layer}, ${JSON.stringify(evs)}::jsonb, now())
                      ON CONFLICT (source, day) DO UPDATE SET events = ${JSON.stringify(evs)}::jsonb, fetched_at = now()`;
          } catch (e) { /* cache write is best-effort */ }
        }
        evs.forEach(ev => all.push(ev));
      }
    }
    // clamp to [from,to], dedup, sort newest-first, cap
    const seen = new Set(), fromMs = new Date(from + 'T00:00:00Z').getTime(), toMs = new Date(to + 'T23:59:59Z').getTime();
    all = all.filter(ev => {
      if (!ev || !ev.timestamp) return false;
      const ms = new Date(ev.timestamp).getTime(); if (!(ms >= fromMs && ms <= toMs)) return false;
      const k = ev.dedup_key || (ev.source + '|' + ev.timestamp + '|' + (ev.title || ''));
      if (seen.has(k)) return false; seen.add(k); return true;
    }).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 500);
    const lang = (req.query.lang || '').toLowerCase().slice(0, 2);
    if (/^(ru|es)$/.test(lang) && layer === 'social' && all.length) {
      try {
        const { translateMany, isConfigured } = require('./services/translate');
        if (isConfigured()) {
          const titles = await translateMany(all.map(r => r.title || ''), lang, 60);
          const descs = await translateMany(all.map(r => r.description || ''), lang, 60);
          all.forEach((r, i) => { r.title_translated = titles[i]; r.description_translated = descs[i]; });
        }
      } catch (e) { console.warn('history social translate skipped:', e.message); }
    }
    res.json({ ok: true, events: all, from, to });
  } catch (err) { console.error('GET /api/external/history:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/admin/external/poll { source } — superadmin: force one poll cycle of a
// source NOW and report what it returned. Distinguishes a real quiet window
// (fetched=0) from a fetch/key failure, and reports whether the env key is set.
app.post('/api/admin/external/poll', requireAuth, async (req, res) => {
  try {
    const caller = await requireSuperadmin(req, res); if (!caller) return;
    const src = String((req.body && req.body.source) || '').trim();
    if (!EXT_SOURCES[src]) return res.status(400).json({ error: 'Unknown source. Valid: ' + Object.keys(EXT_SOURCES).join(', ') });
    let events;
    try { events = await EXT_SOURCES[src].load().fetchLatest({ nasaKey: process.env.NASA_API_KEY || 'DEMO_KEY' }); }
    catch (e) { return res.status(502).json({ ok: false, source: src, error: 'fetch failed: ' + e.message, usingKey: process.env.NASA_API_KEY ? 'env' : 'DEMO_KEY' }); }
    let added = 0;
    for (const ev of (events || [])) { if (!ev || !ev.timestamp || !ev.layer) continue; const id = await extInsert(ev); if (id) { added++; await extNotify(ev, id); } }
    const byType = {};
    (events || []).forEach(function (e) { if (e && e.event_type) byType[e.event_type] = (byType[e.event_type] || 0) + 1; });
    res.json({ ok: true, source: src, fetched: (events || []).length, added, byType, usingKey: process.env.NASA_API_KEY ? 'env' : 'DEMO_KEY' });
  } catch (err) { console.error('POST /api/admin/external/poll:', err); res.status(500).json({ error: err.message }); }
});

// ── P6: External Field auto-import (strongest events → first-class journey_events)
// Only the STRONGEST external events become materialized events (nudgeable,
// chainable); everything else stays a read-time overlay via overlayThreshold().
// Opt-in per user: config.autoImport === true (the prefs toggle sets it) AND the
// specific layer enabled. Dedup by external_event_id = the upstream dedup_key
// (backed by the je_external_dedup partial unique index). Thresholds here per brief.
// Thresholds (Nick P6-final). Moon: only full/new phase + eclipses. Sun: X always,
// M only if coincident with an Earth-directed CME (DONKI). Earth: perceived MMI ≥ III
// at the user's coords (ShakeMap), M5+ prefilter, no-location fallback M7+.
const EXT_IMPORT = {
  quakeMinMagPrefilter: 5.0,   // USGS M5+ prefilter before per-user MMI
  quakeMinMMI: 3.0,            // materialize if perceived intensity ≥ III at user coords
  quakeNoLocMinMag: 7.0,       // no user location → M7+ global rule
  cmeWindowDays: 4,            // ± days around an M-flare to look for a coincident CME
};

// Flare class → a single monotonic numeric ("M-equivalent"): M5.0→5.0, X1→10, X2→20.
function flareClassNumber(sev) {
  const m = String(sev || '').match(/([A-Z])\s*([\d.]+)?/i);
  if (!m) return null;
  const letter = m[1].toUpperCase(), num = parseFloat(m[2] || '0') || 0;
  if (letter === 'X') return 10 * (num || 1);
  if (letter === 'M') return num;
  if (letter === 'C') return num / 10;
  return num / 100; // A/B — negligible
}

// Solar B0 (heliographic latitude of disk centre, ±7.25°) — compact seasonal
// approximation: 0 near Jun 6 / Dec 7, +7.25° near Sep 8, −7.25° near Mar 6.
// Earth sits at (lat=B0, lon=0) in Stonyhurst — the Sun–Earth line is lon 0.
function solarB0Deg(date) {
  const d = new Date(date); if (isNaN(d)) return 0;
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  const doy = (d.getTime() - start) / 86400000;
  return 7.25 * Math.sin(2 * Math.PI * (doy - 157) / 365.25);
}
function angularSepDeg(latA, lonA, latB, lonB) {
  const r = Math.PI / 180;
  const c = Math.sin(latA * r) * Math.sin(latB * r) + Math.cos(latA * r) * Math.cos(latB * r) * Math.cos((lonA - lonB) * r);
  return Math.acos(Math.min(1, Math.max(-1, c))) / r;
}

// Is an M-class flare at flareIso coincident with an Earth-directed CME? Pulls
// DONKI /CME for ±cmeWindowDays, keeps most-accurate analyses with a full
// (lat,lon,halfAngle) apex, and tests whether Earth (lat=B0, lon=0) lies inside the
// CME cone (angular separation ≤ halfAngle). Returns the best matching CME, or null.
// Conservative: no confirmable Earth-directed CME → null → the M-flare is NOT imported.
async function earthDirectedCmeNear(flareIso, nasaKey) {
  try {
    const donki = require('./services/external/donki');
    const t = new Date(flareIso).getTime();
    const from = new Date(t - EXT_IMPORT.cmeWindowDays * 864e5).toISOString().slice(0, 10);
    const to = new Date(t + EXT_IMPORT.cmeWindowDays * 864e5).toISOString().slice(0, 10);
    const analyses = await donki.fetchCmeAnalyses({ from, to, nasaKey });
    const b0 = solarB0Deg(flareIso);
    let best = null;
    for (const a of analyses) {
      if (a.latitude == null || a.longitude == null || a.halfAngle == null) continue;
      const sep = angularSepDeg(a.latitude, a.longitude, b0, 0);
      if (sep > a.halfAngle) continue;                       // Earth outside the cone
      const score = (a.isMostAccurate ? 1e6 : 0) - Math.abs((new Date(a.analysisTime || a.startTime).getTime()) - t) / 1e6 + (a.speed || 0) / 1e4;
      if (!best || score > best._score) best = Object.assign({ _score: score, sepDeg: sep }, a);
    }
    return best;
  } catch (e) { console.warn('earthDirectedCmeNear:', e.message); return null; }
}

// 7-day cache of parsed ShakeMap MMI grids (server owns sql; the module is pure).
// Returns a parsed grid {lonMin,latMin,lonMax,latMax,nlon,nlat,mmi[]} or null
// (no ShakeMap / parse failure — caller falls back to Bakun–Wentworth).
async function getCachedShakeGrid(eventid) {
  const shakemap = require('./services/external/shakemap');
  try {
    const rows = await sql`SELECT grid, fetched_at FROM shakemap_cache WHERE eventid = ${eventid}`;
    if (rows.length) {
      const age = Date.now() - new Date(rows[0].fetched_at).getTime();
      if (age < 7 * 864e5) {
        const g = rows[0].grid;
        if (g && g.ok === false) return null;                 // cached "no shakemap"
        if (g && Array.isArray(g.mmi)) return { lonMin: g.lonMin, latMin: g.latMin, lonMax: g.lonMax, latMax: g.latMax, nlon: g.nlon, nlat: g.nlat, mmi: g.mmi };
      }
    }
  } catch (e) { /* table missing pre-migration → fetch live */ }
  const res = await shakemap.fetchGrid(eventid);
  try {
    if (res.ok) {
      const g = res.grid;
      const store = { ok: true, lonMin: g.lonMin, latMin: g.latMin, lonMax: g.lonMax, latMax: g.latMax, nlon: g.nlon, nlat: g.nlat, mmi: Array.from(g.mmi) };
      await sql`INSERT INTO shakemap_cache (eventid, grid, fetched_at) VALUES (${eventid}, ${JSON.stringify(store)}::jsonb, now())
        ON CONFLICT (eventid) DO UPDATE SET grid = EXCLUDED.grid, fetched_at = now()`;
      return { lonMin: g.lonMin, latMin: g.latMin, lonMax: g.lonMax, latMax: g.latMax, nlon: g.nlon, nlat: g.nlat, mmi: store.mmi };
    }
    await sql`INSERT INTO shakemap_cache (eventid, grid, fetched_at) VALUES (${eventid}, ${JSON.stringify({ ok: false, reason: res.reason })}::jsonb, now())
      ON CONFLICT (eventid) DO UPDATE SET grid = EXCLUDED.grid, fetched_at = now()`;
  } catch (e) { /* cache write best-effort */ }
  return null;
}

// Classify a user-agnostic strong event (moon phase / eclipse / sun flare) into a
// materialization descriptor {source, sourceTag, intensity, metadata}, or null.
// Earthquakes are per-user (MMI) and handled separately. cmeMemo caches CME lookups.
async function classifyGlobalEvent(e, nasaKey, cmeMemo) {
  const et = e.event_type, sev = String(e.severity || ''), title = String(e.title || '');
  const raw = e.raw_payload || {};
  const date = String(e.timestamp || '').slice(0, 10);
  if (e.layer === 'moon' && et === 'eclipse') {
    const mag = raw.magnitude != null ? Number(raw.magnitude) : null;
    return { source: 'external_eclipse', sourceTag: 'eclipse', intensity: mag,
      metadata: { eclipse_kind: raw.kind || null, eclipse_type: raw.type || sev, magnitude: mag, date } };
  }
  if (e.layer === 'moon' && et === 'moon_phase') {
    const isNewFull = /\b(new|full)\b/i.test(sev + ' ' + title) || /полнолун|новолун/i.test(title);
    if (!isNewFull) return null;
    const phase = /full|полнолун/i.test(sev + ' ' + title) ? 'full' : 'new';
    const illum = raw.illumination != null ? Math.round(Number(raw.illumination) * 100) : (phase === 'full' ? 100 : 0);
    return { source: 'external_moon', sourceTag: 'moon', intensity: illum, metadata: { phase, illumination_pct: illum, date } };
  }
  if (e.layer === 'sun' && et === 'flare') {
    const m = sev.match(/([A-X])\s*([\d.]+)?/i); if (!m) return null;
    const letter = m[1].toUpperCase();
    if (letter === 'X') {
      return { source: 'external_sun_flare', sourceTag: 'sun', intensity: flareClassNumber(sev),
        metadata: { flare_class: sev, earth_directed: null, reason: 'x_class_always', date } };
    }
    if (letter === 'M') {
      const mag = parseFloat(m[2] || '0') || 0;
      // BUG-26: import M5+ always (product rule). Earth-directed CME still recorded when known.
      const memoKey = e.dedup_key || (title + date);
      let cme = cmeMemo.has(memoKey) ? cmeMemo.get(memoKey) : await earthDirectedCmeNear(e.timestamp, nasaKey);
      cmeMemo.set(memoKey, cme);
      if (!cme && mag < 5.0) return null;                    // weak M without CME → skip
      const meta = { flare_class: sev, earth_directed: !!cme, reason: cme ? 'm_with_cme' : 'm5_plus', date };
      if (cme) meta.cme = { activityID: cme.activityID, speed: cme.speed, halfAngle: cme.halfAngle, latitude: cme.latitude, longitude: cme.longitude, sep_deg: Math.round(cme.sepDeg * 10) / 10 };
      return { source: 'external_sun_flare', sourceTag: 'sun', intensity: flareClassNumber(sev), metadata: meta };
    }
  }
  return null;
}

async function runEventAutoImport(days) {
  const win = Math.max(1, Math.min(31, parseInt(days, 10) || 7));
  const sinceIso = new Date(Date.now() - win * 86400000).toISOString();
  const nasaKey = process.env.NASA_API_KEY || 'DEMO_KEY';
  const subs = await sql`SELECT user_id, config FROM external_field_subscriptions`;
  const events = await sql`SELECT layer, event_type, title, severity, timestamp, dedup_key, latitude, longitude, raw_payload
    FROM external_signal_events WHERE user_id IS NULL AND timestamp >= ${sinceIso} ORDER BY timestamp ASC`;

  // 1) user-agnostic strong events (moon / eclipse / sun) — classified once.
  const cmeMemo = new Map();
  const globalStrong = [];
  for (const e of events) {
    if (!e.dedup_key || e.event_type === 'earthquake') continue;
    const c = await classifyGlobalEvent(e, nasaKey, cmeMemo);
    if (c) globalStrong.push(Object.assign({ e }, c));
  }

  // 2) earthquake candidates (M5+ prefilter) — ShakeMap grids fetched once per event.
  const shakemap = require('./services/external/shakemap');
  const quakeCands = [];
  for (const e of events) {
    if (e.event_type !== 'earthquake' || !e.dedup_key) continue;
    const mag = parseFloat(String(e.severity || '').replace(/[^\d.]/g, '')) || 0;
    if (mag < EXT_IMPORT.quakeMinMagPrefilter) continue;
    const eventid = String(e.dedup_key).replace(/^usgs:/, '');
    const grid = await getCachedShakeGrid(eventid);
    quakeCands.push({ e, mag, lat: e.latitude != null ? Number(e.latitude) : null, lon: e.longitude != null ? Number(e.longitude) : null, grid });
  }

  let created = 0, usersTouched = 0;
  for (const s of subs) {
    if (!eventsUnified(s.user_id)) continue;                  // whitelist/flag gate, per-user, BEFORE any write
    const cfg = s.config || {};
    if (cfg.autoImport !== true) continue;                    // global opt-in
    const existing = await sql`SELECT external_event_id FROM journey_events
      WHERE user_id = ${s.user_id} AND source LIKE 'external_%' AND external_event_id IS NOT NULL
        AND occurred_at >= ${sinceIso}`;
    const have = new Set(existing.map(r => r.external_event_id));
    const urow = await sql`SELECT location_lat, location_lon FROM users WHERE id = ${s.user_id}`;
    const uLat = urow.length && urow[0].location_lat != null ? Number(urow[0].location_lat) : null;
    const uLon = urow.length && urow[0].location_lon != null ? Number(urow[0].location_lon) : null;
    const layerEnabled = (k) => { const lc = cfg[k]; return lc && lc.enabled !== false; };
    let uc = 0;

    // 2a) moon / eclipse / sun
    for (const g of globalStrong) {
      const layerKey = g.sourceTag === 'eclipse' ? 'moon' : g.sourceTag;   // eclipse rides moon layer
      if (!layerEnabled(layerKey)) continue;
      if (have.has(g.e.dedup_key)) continue;
      const id = await createEvent({
        user_id: s.user_id, kind: 'external', layer: 'event', source: g.source,
        title: g.e.title, occurred_at: g.e.timestamp, external_event_id: g.e.dedup_key,
        intensity: g.intensity, metadata: g.metadata,
        payload: { source: g.sourceTag, event_type: g.e.event_type, label: g.e.title, external_event_id: g.e.dedup_key, intensity: g.intensity, meta: g.metadata },
      });
      if (id) { uc++; have.add(g.e.dedup_key); }
    }

    // 2b) earthquakes — perceived intensity (MMI) at the user's coordinates
    if (layerEnabled('earth')) {
      for (const q of quakeCands) {
        if (have.has(q.e.dedup_key)) continue;
        let pass = false, intensity = null, metadata = null;
        if (uLat != null && uLon != null && q.lat != null && q.lon != null) {
          let mmi = q.grid ? shakemap.mmiAtGrid(q.grid, uLat, uLon) : null;
          let method = 'shakemap', extra = null;
          if (mmi == null) { const dist = shakemap.haversineKm(uLat, uLon, q.lat, q.lon); mmi = shakemap.bakunWentworthMMI(q.mag, dist); method = 'bakun_wentworth'; extra = { distance_km: Math.round(dist) }; }
          if (mmi != null && mmi >= EXT_IMPORT.quakeMinMMI) { pass = true; intensity = Math.round(mmi * 10) / 10; metadata = Object.assign({ mmi: intensity, method, magnitude: q.mag }, extra || {}); }
        } else if (q.mag >= EXT_IMPORT.quakeNoLocMinMag) {
          pass = true; intensity = q.mag; metadata = { magnitude: q.mag, rule: 'no_location_m7' };
        }
        if (!pass) continue;
        const md = Object.assign({ date: String(q.e.timestamp).slice(0, 10) }, metadata);
        const id = await createEvent({
          user_id: s.user_id, kind: 'external', layer: 'event', source: 'external_earthquake',
          title: q.e.title, occurred_at: q.e.timestamp, external_event_id: q.e.dedup_key,
          intensity, metadata: md,
          payload: { source: 'earth', event_type: 'earthquake', label: q.e.title, external_event_id: q.e.dedup_key, intensity, meta: md },
        });
        if (id) { uc++; have.add(q.e.dedup_key); }
      }
    }

    if (uc) { created += uc; usersTouched++; }
  }
  return { window_days: win, global_strong: globalStrong.length, quake_candidates: quakeCands.length, users_imported: usersTouched, events_created: created };
}
app.post('/api/admin/events/auto-import', requireAuth, async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  if (!eventsUnifiedActive()) return res.status(503).json({ error: 'unified events disabled', flag: 'EVENTS_UNIFIED' });
  try { res.json({ ok: true, ...(await runEventAutoImport((req.body && req.body.days) || 7)) }); }
  catch (err) { console.error('auto-import:', err); res.status(500).json({ error: err.message }); }
});

// ── P6/2b: Post-event nudge sweep. Raises a `post_event_nudge` notification (via
// the EXISTING notifications table + GET /api/notifications UI) for yesterday's
// events that have no chain yet — inviting the user to add emotion/sensation/
// context, or delete a no-show. Two passes: (1) stored one-off events, deduped by
// nudged_at; (2) recurring birthday occurrences that fell yesterday, deduped by a
// per-(event,occurrence-date) notification check (the template row is reused each
// year, so nudged_at can't guard it).
function nudgeQuestion(kind, payload) {
  const src = payload && payload.source;
  if (kind === 'external') {
    if (src === 'moon') return { qkey: 'nudge_moon', ru: 'Как прошло ваше полнолуние? Какие эмоции или ощущения возникли?' };
    if (src === 'sun') return { qkey: 'nudge_sun', ru: 'Заметили влияние солнечной активности?' };
    if (src === 'earth') return { qkey: 'nudge_quake', ru: 'Как вы отреагировали на новость о землетрясении?' };
    if (src === 'eclipse') return { qkey: 'nudge_eclipse', ru: 'Затмение — что вы отметили в своём состоянии?' };
    return { qkey: 'nudge_external', ru: 'Как это событие на вас повлияло?' };
  }
  if (kind === 'birthday' || kind === 'family_birthday') return { qkey: 'nudge_birthday', ru: 'Как прошёл день рождения? Что чувствовали?' };
  return { qkey: 'nudge_generic', ru: 'Как прошло? Добавьте эмоцию, ощущение или контекст.' };
}
async function runNudgeSweep() {
  let nudged = 0;
  // Pass 1 — one-off events yesterday, not chained, not yet nudged, no context.
  const oneoff = await sql`SELECT id, user_id, kind, title, payload FROM journey_events
    WHERE kind IN ('manual_event','imported_calendar','external')
      AND chain_id IS NULL AND nudged_at IS NULL
      AND occurred_at >= now() - interval '2 days' AND occurred_at < now()
      AND (payload->>'context') IS NULL`;
  for (const ev of oneoff) {
    try {
      if (!eventsUnified(ev.user_id)) continue;               // whitelist/flag gate, per-user
      const q = nudgeQuestion(ev.kind, ev.payload || {});
      await sql`INSERT INTO notifications (user_id, kind, payload)
        VALUES (${ev.user_id}, 'post_event_nudge', ${JSON.stringify({ event_id: ev.id, title: ev.title, event_kind: ev.kind, question: q })}::jsonb)`;
      await sql`UPDATE journey_events SET nudged_at = now() WHERE id = ${ev.id}`;
      nudged++;
    } catch (e) { console.warn('nudge oneoff:', e.message); }
  }
  // Pass 2 — recurring birthdays whose occurrence fell yesterday.
  const now = new Date();
  const yStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString();
  const tStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const bdays = await sql`SELECT id, user_id, kind, title, payload, occurred_at, recurrence_rule
    FROM journey_events WHERE kind IN ('birthday','family_birthday') AND recurrence_rule IS NOT NULL`;
  for (const ev of bdays) {
    try {
      if (!eventsUnified(ev.user_id)) continue;               // whitelist/flag gate, per-user
      const occ = expandRecurrence(ev, yStart, tStart).filter(iso => iso >= yStart && iso < tStart);
      if (!occ.length) continue;
      const occDate = occ[0].slice(0, 10);
      const dup = await sql`SELECT 1 FROM notifications WHERE user_id = ${ev.user_id}
        AND kind = 'post_event_nudge' AND payload->>'event_id' = ${String(ev.id)}
        AND payload->>'occurrence' = ${occDate} LIMIT 1`;
      if (dup.length) continue;
      const q = nudgeQuestion(ev.kind, ev.payload || {});
      await sql`INSERT INTO notifications (user_id, kind, payload)
        VALUES (${ev.user_id}, 'post_event_nudge', ${JSON.stringify({ event_id: ev.id, title: ev.title, event_kind: ev.kind, occurrence: occDate, question: q })}::jsonb)`;
      nudged++;
    } catch (e) { console.warn('nudge bday:', e.message); }
  }
  return { oneoff: oneoff.length, birthdays: bdays.length, nudged };
}
app.post('/api/admin/nudge/sweep', requireAuth, async (req, res) => {
  const caller = await requireSuperadmin(req, res); if (!caller) return;
  if (!eventsUnifiedActive()) return res.status(503).json({ error: 'unified events disabled', flag: 'EVENTS_UNIFIED' });
  try { res.json({ ok: true, ...(await runNudgeSweep()) }); }
  catch (err) { console.error('nudge sweep:', err); res.status(500).json({ error: err.message }); }
});

// ── 2a: seed the caller's OWN + family birthdays as recurring template events.
// Own DOB from users.birth_date (mig069); family from dependent_profiles.birth_date.
// Idempotent: one birthday event per subject (guarded by a subject marker in
// payload). NULL birth dates are silently skipped.
app.post('/api/me/birthdays/seed', requireAuth, async (req, res) => {
  if (!eventsUnified(req.user.id)) return res.status(503).json({ error: 'unified events disabled', flag: 'EVENTS_UNIFIED' });
  try {
    const me = req.user.id;
    let created = 0;
    const mkRule = (d) => `FREQ=YEARLY;BYMONTH=${d.getUTCMonth() + 1};BYMONTHDAY=${d.getUTCDate()}`;
    // own
    const urow = await sql`SELECT birth_date, display_name FROM users WHERE id = ${me}`;
    if (urow.length && urow[0].birth_date) {
      const exists = await sql`SELECT 1 FROM journey_events WHERE user_id = ${me}
        AND kind = 'birthday' AND payload->>'subject' = 'self' LIMIT 1`;
      if (!exists.length) {
        const d = new Date(urow[0].birth_date);
        const id = await createEvent({
          user_id: me, kind: 'birthday', layer: 'event', source: 'birthday',
          title: 'День рождения', occurred_at: d.toISOString(), recurrence_rule: mkRule(d),
          related_user_id: me, payload: { subject: 'self', label: '🎂 День рождения' },
        });
        if (id) created++;
      }
    }
    // family / children
    const deps = await sql`SELECT id, name, birth_date FROM dependent_profiles
      WHERE owner_user_id = ${me} AND deleted_at IS NULL AND birth_date IS NOT NULL`;
    for (const dp of deps) {
      const exists = await sql`SELECT 1 FROM journey_events WHERE user_id = ${me}
        AND kind = 'family_birthday' AND related_dependent_id = ${dp.id} LIMIT 1`;
      if (exists.length) continue;
      const d = new Date(dp.birth_date);
      const id = await createEvent({
        user_id: me, kind: 'family_birthday', layer: 'event', source: 'birthday',
        title: `${dp.name} — день рождения`, occurred_at: d.toISOString(), recurrence_rule: mkRule(d),
        related_dependent_id: dp.id, payload: { subject: 'dependent', dependent_id: dp.id, label: `🎂 ${dp.name}` },
      });
      if (id) created++;
    }
    res.json({ ok: true, created });
  } catch (err) { console.error('birthdays/seed:', err); res.status(500).json({ error: err.message }); }
});

// GET/POST /api/external/subscriptions — per-layer config (enabled / showOnPath / notify)
app.get('/api/external/subscriptions', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const rows = await sql`SELECT config FROM external_field_subscriptions WHERE user_id = ${userId}`;
    res.json({ ok: true, config: rows.length ? rows[0].config : {} });
  } catch (err) { console.error('GET /api/external/subscriptions:', err); res.status(500).json({ error: err.message }); }
});
app.post('/api/external/subscriptions', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const config = (req.body && req.body.config) || {};
    await sql`INSERT INTO external_field_subscriptions (user_id, config, updated_at)
              VALUES (${userId}, ${JSON.stringify(config)}::jsonb, now())
              ON CONFLICT (user_id) DO UPDATE SET config = ${JSON.stringify(config)}::jsonb, updated_at = now()`;
    res.json({ ok: true });
  } catch (err) { console.error('POST /api/external/subscriptions:', err); res.status(500).json({ error: err.message }); }
});

// POST /api/users/me/location {lat,lon,city} — for weather/AQ/sunrise (no default)
app.post('/api/users/me/location', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const lat = parseFloat(req.body && req.body.lat), lon = parseFloat(req.body && req.body.lon);
    const city = (req.body && req.body.city ? String(req.body.city) : '').slice(0, 120) || null;
    const country = (req.body && req.body.country ? String(req.body.country) : '').slice(0, 80) || null;
    if (!isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return res.status(400).json({ error: 'Valid lat/lon required' });
    }
    // country is optional here (External Field's quick set-location may omit it); only overwrite when provided.
    if (country) {
      await sql`UPDATE users SET location_lat = ${lat}, location_lon = ${lon}, location_city = ${city}, location_country = ${country} WHERE id = ${userId}`;
    } else {
      await sql`UPDATE users SET location_lat = ${lat}, location_lon = ${lon}, location_city = ${city} WHERE id = ${userId}`;
    }
    res.json({ ok: true, location: { lat: lat, lon: lon, city: city, country: country } });
  } catch (err) { console.error('POST /api/users/me/location:', err); res.status(500).json({ error: err.message }); }
});

// GET /api/external/notifications — this user's External Field notifications
app.get('/api/external/notifications', requireAuth, async (req, res) => {
  try {
    const userId = req.user.sub || req.user.id;
    const rows = await sql`SELECT id, event_id, layer, title, body, read_at, created_at
                           FROM external_field_notifications WHERE user_id = ${userId}
                           ORDER BY created_at DESC LIMIT 50`;
    res.json({ ok: true, notifications: rows });
  } catch (err) { console.error('GET /api/external/notifications:', err); res.status(500).json({ error: err.message }); }
});

// Soft-delete cron: every 5 min, hard-delete users whose grace window (1h) has
// elapsed. Idempotent and best-effort.
function startSoftDeleteCron() {
  async function sweep() {
    try {
      const due = await sql`SELECT id, email FROM users WHERE deleted_at IS NOT NULL AND deleted_at < now() - interval '1 hour' LIMIT 50`;
      for (const u of due) {
        await hardDeleteUser(u.id);
        try { await sql`INSERT INTO audit_log (action, target_user_id, detail) VALUES ('user.hard_delete', ${u.id}, ${JSON.stringify({ email: u.email })}::jsonb)`; } catch (e) {}
        console.log('[soft-delete] hard-deleted user', u.id);
      }
    } catch (e) { console.warn('[soft-delete cron]', e.message); }
  }
  setInterval(sweep, 5 * 60 * 1000);
  setTimeout(sweep, 30 * 1000);   // first pass shortly after boot
}

// ═══════════════════════════════════════════════════════════════════════════
// WEARABLE OAUTH (Oura + WHOOP) — gated behind WEARABLES_ENABLED (default OFF).
// Routes are namespaced under /api/wearables/:provider so they never collide with
// the parallel external-calendar feature's /api/oauth/:provider handler (P7); all
// helper symbols are `wear*`-prefixed for the same reason. HRV/sleep/recovery land
// in health_metrics and surface on the Personal Path + NeuroMap. See the report.
// ═══════════════════════════════════════════════════════════════════════════

// Callback base MUST exactly match a Redirect URI registered in each provider's
// OAuth app. Defaults to the Railway API origin. Reuses OAUTH_REDIRECT_BASE if the
// calendar feature already set it; else its own env, else the default.
const WEAR_REDIRECT_BASE = process.env.OAUTH_REDIRECT_BASE || 'https://neuroattention-api-production.up.railway.app';
function wearRedirectUri(provider) { return `${WEAR_REDIRECT_BASE}/api/wearables/${provider}/callback`; }

// Short-lived signed state = anti-CSRF + user reference carried through the redirect
// (a popup cannot send an Authorization header). WHOOP requires state length ≥8; a
// signed JWT is always well over that.
function wearSignState(userId, provider) {
  return jwt.sign({ sub: userId, provider, purpose: 'wear_oauth_state' }, JWT_SECRET, { expiresIn: '10m' });
}
function wearVerifyState(state, provider) {
  try {
    const p = jwt.verify(state, JWT_SECRET);
    if (p.purpose !== 'wear_oauth_state' || p.provider !== provider) return null;
    return p.sub;
  } catch (e) { return null; }
}
function wearablesEnabled(res) {
  if (!wearablesSvc.enabled()) { res.status(503).json({ error: 'feature_disabled', flag: 'WEARABLES_ENABLED' }); return false; }
  return true;
}
// HTML the OAuth popup renders, then postMessages its opener + closes.
function wearPopupHtml(ok, detail) {
  const msg = JSON.stringify({ type: 'wearable-oauth', ok, detail: detail || '' });
  const origin = JSON.stringify(FRONTEND_URL);
  const text = ok ? 'Устройство подключено. Можно закрыть окно.' : ('Не удалось подключить: ' + (detail || ''));
  return `<!doctype html><meta charset="utf-8"><title>NeuroAttention</title>
<body style="font-family:system-ui;background:#0b0f14;color:#e8f0f5;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">
<div><p style="font-size:15px">${text}</p></div>
<script>try{if(window.opener)window.opener.postMessage(${msg}, ${origin});}catch(e){}setTimeout(function(){window.close();},1200);</script>`;
}

// List connected devices + provider availability (safe: NO tokens). Always 200 so
// the UI can render an accurate off/empty state.
app.get('/api/me/wearables', requireAuth, async (req, res) => {
  try {
    const status = wearablesSvc.providerStatus();
    let accounts = [];
    try { accounts = await wearablesSvc.store.listForUser(req.user.id); } catch (e) { /* pre-migration */ }
    res.json({ ok: true, status, accounts });
  } catch (err) {
    console.error('GET /api/me/wearables:', err);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Recent sync log.
app.get('/api/me/wearables/sync-log', requireAuth, async (req, res) => {
  try {
    let log = [];
    try { log = await wearablesSvc.store.recentSyncLog(req.user.id, req.query.limit); } catch (e) {}
    res.json({ ok: true, log });
  } catch (err) { res.status(500).json({ error: 'Internal error' }); }
});

// Raw health metrics (optional ?kind=hrv&from=ISO&to=ISO).
app.get('/api/me/health-metrics', requireAuth, async (req, res) => {
  try {
    let metrics = [];
    try {
      metrics = await wearablesSvc.store.getMetrics(req.user.id, {
        kind: req.query.kind || null, from: req.query.from || null, to: req.query.to || null,
      });
    } catch (e) { /* pre-migration */ }
    res.json({ ok: true, metrics });
  } catch (err) { res.status(500).json({ error: 'Internal error' }); }
});

// Daily digest — one snapshot per day (recovery/hrv/rhr/sleep). Consumed by the
// Personal Path recovery band AND the NeuroMap physical-state panel.
app.get('/api/me/health-metrics/daily', requireAuth, async (req, res) => {
  try {
    let rows = [];
    try {
      rows = await wearablesSvc.store.getMetrics(req.user.id, {
        kind: null, from: req.query.from || null, to: req.query.to || null,
      });
    } catch (e) { /* pre-migration */ }
    res.json({ ok: true, days: wearablesSvc.dailyDigest(rows) });
  } catch (err) { res.status(500).json({ error: 'Internal error' }); }
});

// Begin an OAuth flow: return the provider consent URL for the client popup.
app.get('/api/wearables/:provider/authorize', requireAuth, async (req, res) => {
  if (!wearablesEnabled(res)) return;
  const provider = req.params.provider;
  if (!wearablesSvc.PROVIDER_NAMES.includes(provider)) return res.status(404).json({ error: 'unknown_provider' });
  const mod = wearablesSvc.getProvider(provider);
  if (!mod.configured()) return res.status(503).json({ error: 'provider_not_configured', provider });
  const state = wearSignState(req.user.id, provider);
  const url = mod.authUrl({ state, redirectUri: wearRedirectUri(provider) });
  res.json({ ok: true, url });
});

// OAuth redirect target — provider sends the user back here with ?code&state.
// No requireAuth (the browser follows a redirect); the signed state carries the user.
app.get('/api/wearables/:provider/callback', async (req, res) => {
  const provider = req.params.provider;
  res.set('Content-Type', 'text/html; charset=utf-8');
  try {
    if (!wearablesSvc.enabled()) return res.status(503).send(wearPopupHtml(false, 'feature disabled'));
    if (!wearablesSvc.PROVIDER_NAMES.includes(provider)) return res.status(404).send(wearPopupHtml(false, 'unknown provider'));
    if (req.query.error) return res.send(wearPopupHtml(false, String(req.query.error).slice(0, 120)));
    const userId = wearVerifyState(req.query.state, provider);
    if (!userId) return res.status(400).send(wearPopupHtml(false, 'invalid state'));
    const mod = wearablesSvc.getProvider(provider);
    const tok = await mod.exchangeCode({ code: req.query.code, redirectUri: wearRedirectUri(provider) });
    const id = await wearablesSvc.store.saveToken({
      userId, provider,
      accessToken: tok.accessToken, refreshToken: tok.refreshToken,
      expiresAt: tok.expiresAt, scope: tok.scope, accountEmail: tok.accountEmail,
    });
    // Kick an initial backfill sync in the background — don't block the popup close.
    wearablesSvc.store.getFullToken(id, userId).then(row => row && wearablesSvc.syncToken(row)).catch(() => {});
    res.send(wearPopupHtml(true, tok.accountEmail || provider));
  } catch (err) {
    console.error('wearable OAuth callback ' + provider + ':', err.message);
    res.status(500).send(wearPopupHtml(false, err.message.slice(0, 140)));
  }
});

// On-demand sync (Refresh button). Owner-scoped. :provider = oura|whoop|all.
app.post('/api/wearables/:provider/sync', requireAuth, async (req, res) => {
  if (!wearablesEnabled(res)) return;
  try {
    const provider = req.params.provider === 'all' ? null : req.params.provider;
    if (provider && !wearablesSvc.getProvider(provider)) return res.status(404).json({ error: 'unknown_provider' });
    const results = await wearablesSvc.syncUser(req.user.id, provider);
    const added = results.reduce((a, r) => a + (r.added || 0), 0);
    const updated = results.reduce((a, r) => a + (r.updated || 0), 0);
    res.json({ ok: true, results, added, updated });
  } catch (err) {
    console.error('POST /api/wearables/sync:', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Disconnect a device: delete the token + all metrics it produced.
app.delete('/api/me/wearables/:id', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: 'bad id' });
    const r = await wearablesSvc.store.deleteToken(id, req.user.id);
    if (!r.ok) return res.status(404).json({ error: 'not_found' });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/me/wearables/:id:', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

// Unified-events nightly jobs (P6 auto-import + post-event nudge). Registered
// always, but every tick early-returns unless EVENTS_UNIFIED is on — so with the
// flag off this is a pure no-op. Fires ~hourly and self-guards against running
// more than once per UTC day (a rolling deploy restarts the process, resetting a
// naive 24h interval to odd times; the day-guard keeps it to one run/day). A real
// external cron can replace this later by hitting the admin endpoints.
let _unifiedJobsLastDay = null;
function startUnifiedEventJobs() {
  if (!process.env.DATABASE_URL) return;
  const tick = async () => {
    try {
      if (!eventsUnifiedActive()) return;                     // runs while whitelist OR global flag is on; per-user gate is inside the sweeps
      const day = new Date().toISOString().slice(0, 10);
      if (_unifiedJobsLastDay === day) return;
      _unifiedJobsLastDay = day;
      const imp = await runEventAutoImport(1);
      const nud = await runNudgeSweep();
      console.log('[unified-jobs] import', JSON.stringify(imp), 'nudge', JSON.stringify(nud));
    } catch (e) { console.warn('[unified-jobs] tick failed:', e.message); }
  };
  setInterval(tick, 60 * 60 * 1000); // hourly probe; day-guard limits real work to 1/day
}

// ═══════════════════════════════════════════════════════════════════════════
// SKETCH TOOL — freehand canvas saved per user
// ═══════════════════════════════════════════════════════════════════════════

app.get('/api/sketches', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, title, created_at, updated_at,
             COALESCE(is_template, false) AS is_template,
             COALESCE(is_public, false) AS is_public,
             (png_data_url IS NOT NULL) AS has_png,
             jsonb_array_length(COALESCE(strokes, '[]'::jsonb)) AS stroke_count
      FROM user_sketches
      WHERE user_id = ${req.user.id}
      ORDER BY updated_at DESC
      LIMIT 100
    `;
    res.json({ ok: true, sketches: rows });
  } catch (err) {
    console.error('GET /api/sketches:', err);
    res.status(500).json({ error: err.message });
  }
});

// Public + own templates (must be before :id)
app.get('/api/sketches/templates', requireAuth, async (req, res) => {
  try {
    const rows = await sql`
      SELECT id, title, created_at, updated_at, user_id,
             COALESCE(is_template, false) AS is_template,
             COALESCE(is_public, false) AS is_public,
             (png_data_url IS NOT NULL) AS has_png
      FROM user_sketches
      WHERE (is_public = true)
         OR (user_id = ${req.user.id} AND is_template = true)
      ORDER BY is_public DESC, updated_at DESC
      LIMIT 100
    `;
    res.json({ ok: true, templates: rows });
  } catch (err) {
    // Columns may be missing before mig075 — fall back to empty
    if (/is_public|is_template|scene/i.test(err.message || '')) {
      return res.json({ ok: true, templates: [], note: 'run migrations for templates' });
    }
    console.error('GET /api/sketches/templates:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/sketches/:id', requireAuth, async (req, res) => {
  try {
    const [row] = await sql`
      SELECT id, title, strokes, scene, png_data_url, created_at, updated_at,
             COALESCE(is_template, false) AS is_template,
             COALESCE(is_public, false) AS is_public, user_id
      FROM user_sketches
      WHERE id = ${req.params.id}
        AND (user_id = ${req.user.id} OR is_public = true)
    `;
    if (!row) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, sketch: row });
  } catch (err) {
    // Pre-mig075 fallback without scene/public columns
    try {
      const [row] = await sql`
        SELECT id, title, strokes, png_data_url, created_at, updated_at, user_id
        FROM user_sketches
        WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      `;
      if (!row) return res.status(404).json({ error: 'Not found' });
      row.scene = {};
      row.is_template = false;
      row.is_public = false;
      return res.json({ ok: true, sketch: row });
    } catch (e2) {
      console.error('GET /api/sketches/:id:', err);
      res.status(500).json({ error: err.message });
    }
  }
});

app.post('/api/sketches', requireAuth, async (req, res) => {
  try {
    const title = String((req.body && req.body.title) || '').trim().slice(0, 120);
    const strokes = Array.isArray(req.body && req.body.strokes) ? req.body.strokes : [];
    if (strokes.length > 5000) return res.status(400).json({ error: 'Too many strokes' });
    let png = req.body && req.body.png_data_url;
    if (png != null) {
      png = String(png);
      if (png && !png.startsWith('data:image/png;base64,')) png = null;
      if (png && png.length > 3_000_000) png = null; // drop oversized preview
    }
    let scene = (req.body && req.body.scene && typeof req.body.scene === 'object') ? req.body.scene : {};
    // Strip huge embedded images from scene if somehow oversized
    try {
      const raw = JSON.stringify(scene);
      if (raw.length > 4_500_000) {
        if (scene.layers && scene.layers.media) scene.layers.media.imageDataUrl = null;
      }
    } catch (_) { scene = {}; }
    const asTemplate = !!(req.body && req.body.is_template);
    const id = req.body && req.body.id ? String(req.body.id) : null;
    if (id) {
      const [upd] = await sql`
        UPDATE user_sketches
        SET title = ${title || 'Untitled'}, strokes = ${JSON.stringify(strokes)}::jsonb,
            scene = ${JSON.stringify(scene)}::jsonb,
            png_data_url = ${png || null},
            is_template = CASE WHEN ${asTemplate} THEN true ELSE is_template END,
            updated_at = now()
        WHERE id = ${id} AND user_id = ${req.user.id}
        RETURNING id, title, created_at, updated_at, is_template, is_public
      `;
      if (!upd) return res.status(404).json({ error: 'Not found' });
      return res.json({ ok: true, sketch: upd });
    }
    const [ins] = await sql`
      INSERT INTO user_sketches (user_id, title, strokes, scene, png_data_url, is_template)
      VALUES (
        ${req.user.id}, ${title || 'Untitled'}, ${JSON.stringify(strokes)}::jsonb,
        ${JSON.stringify(scene)}::jsonb, ${png || null}, ${asTemplate}
      )
      RETURNING id, title, created_at, updated_at, is_template, is_public
    `;
    res.status(201).json({ ok: true, sketch: ins });
  } catch (err) {
    // Fallback without scene columns
    if (/scene|is_template|is_public/i.test(err.message || '')) {
      try {
        const title = String((req.body && req.body.title) || '').trim().slice(0, 120);
        const strokes = Array.isArray(req.body && req.body.strokes) ? req.body.strokes : [];
        let png = req.body && req.body.png_data_url;
        if (png != null) {
          png = String(png);
          if (png && !png.startsWith('data:image/png;base64,')) png = null;
          if (png && png.length > 3_000_000) png = null;
        }
        const id = req.body && req.body.id ? String(req.body.id) : null;
        if (id) {
          const [upd] = await sql`
            UPDATE user_sketches
            SET title = ${title || 'Untitled'}, strokes = ${JSON.stringify(strokes)}::jsonb,
                png_data_url = ${png || null}, updated_at = now()
            WHERE id = ${id} AND user_id = ${req.user.id}
            RETURNING id, title, created_at, updated_at
          `;
          if (!upd) return res.status(404).json({ error: 'Not found' });
          return res.json({ ok: true, sketch: upd, note: 'run mig075 for scene/templates' });
        }
        const [ins] = await sql`
          INSERT INTO user_sketches (user_id, title, strokes, png_data_url)
          VALUES (${req.user.id}, ${title || 'Untitled'}, ${JSON.stringify(strokes)}::jsonb, ${png || null})
          RETURNING id, title, created_at, updated_at
        `;
        return res.status(201).json({ ok: true, sketch: ins, note: 'run mig075 for scene/templates' });
      } catch (e2) {
        console.error('POST /api/sketches fallback:', e2);
        return res.status(500).json({ error: e2.message });
      }
    }
    console.error('POST /api/sketches:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sketches/:id/publish', requireAuth, async (req, res) => {
  try {
    const caller = await sql`SELECT id, role FROM users WHERE id = ${req.user.id}`;
    if (!caller.length || !['superadmin', 'founder'].includes(caller[0].role)) {
      return res.status(403).json({ error: 'Only superadmin/founder can publish templates' });
    }
    const [upd] = await sql`
      UPDATE user_sketches
      SET is_public = true, is_template = true, updated_at = now()
      WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      RETURNING id, title, is_public, is_template, updated_at
    `;
    if (!upd) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, sketch: upd });
  } catch (err) {
    console.error('POST /api/sketches/:id/publish:', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/sketches/:id', requireAuth, async (req, res) => {
  try {
    const del = await sql`
      DELETE FROM user_sketches WHERE id = ${req.params.id} AND user_id = ${req.user.id}
      RETURNING id
    `;
    if (!del.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true, deleted: del[0].id });
  } catch (err) {
    console.error('DELETE /api/sketches/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// MONAD LK — site → Monad MCP proxy (superadmin/founder only)
// Spec: docs/MONAD-LK.md · seeds LK MONAD v0.2
// ═══════════════════════════════════════════════════════════════════════════

function normalizeAgents(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.agents)) return raw.agents;
  if (raw && Array.isArray(raw.items)) return raw.items;
  return [];
}
function normalizeHumans(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.humans)) return raw.humans;
  if (raw && Array.isArray(raw.items)) return raw.items;
  return [];
}

async function loadCallerForMonad(req, res) {
  return requireMonadAccess(req, res);
}

// GET /api/monad/persona/health — live Persona on monad-server (+ providers when PR #29 ships)
app.get('/api/monad/persona/health', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const humanId = monadSvc.resolveHumanId(caller);
    const headers = { Accept: 'application/json' };
    if (process.env.MONAD_API_KEY) headers['X-API-Key'] = process.env.MONAD_API_KEY;
    let health = {};
    try {
      const r = await fetch(`${monadSvc.MONAD_BASE}/api/persona/health`, { headers });
      if (r.ok) health = await r.json();
    } catch (_) { /* keep empty */ }
    let providers = health.providers;
    if (!providers || typeof providers !== 'object') {
      providers = {
        persona_runtime: { enabled: !!health.enabled, hosted: !!health.hosted, llm: !!health.llm },
        anthropic: { hosted: !!health.llm, note: health.note || null },
      };
    }
    const availabilityCode = providers.lk === 'cursor' && /weekly usage limit reached/i.test(String(health.note || ''))
      ? 'MODEL_QUOTA_EXCEEDED' : null;
    let note = health.note || null;
    const myPersona = humanId ? monadSvc.resolvePersonaAgent(humanId) : null;
    if (note && myPersona) {
      const noteLow = String(note).toLowerCase();
      const personaLow = String(myPersona).toLowerCase();
      const humanLow = String(humanId || '').toLowerCase();
      const aboutMe = noteLow.includes(personaLow) || noteLow.includes(humanLow);
      if (!aboutMe) note = null;
    }
    res.json({
      ok: health.ok !== false,
      human_id: humanId,
      persona: myPersona,
      hosted: !!health.hosted,
      enabled: !!health.enabled,
      llm: !!health.llm,
      last_tick: health.last_tick || null,
      note,
      availability_code: availabilityCode,
      providers,
      source: health.providers ? 'monad-server' : 'site-proxy',
    });
  } catch (err) {
    console.error('GET /api/monad/persona/health:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

// GET /api/monad/status — configured? which human am I?
app.get('/api/monad/status', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const humanId = monadSvc.resolveHumanId(caller);
    res.json({
      ok: true,
      configured: monadSvc.configured(),
      mcp_url: monadSvc.MONAD_MCP_URL,
      dashboard_url: monadSvc.MONAD_DASHBOARD,
      human_id: humanId,
      monad_human_id: caller.monad_human_id || null,
      monad_access: !!(caller.monad_access || ['superadmin', 'founder'].includes(caller.role)),
      email: caller.email,
      role: caller.role,
      persona: humanId ? monadSvc.resolvePersonaAgent(humanId) : null,
      lk_live_reply: true,
      lk_llm: monadSvc.configured(),
      lk_persona_hosted: true,
      note: monadSvc.configured()
        ? (humanId ? null : 'No Monad human linked — set users.monad_human_id or add email to EMAIL_HUMAN_MAP')
        : 'Set MONAD_API_KEY on Railway (neuroattention-api)',
    });
  } catch (err) {
    console.error('GET /api/monad/status:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

// GET /api/monad/agents
app.get('/api/monad/agents', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const raw = await monadSvc.mcpCall('list_agents', {});
    const agents = normalizeAgents(raw);
    const placements = await monadSvc.loadPlacements().catch(() => ({}));
    const humanId = monadSvc.resolveHumanId(caller);
    const mine = humanId ? agents.filter((a) => a.owner === humanId) : [];
    res.json({
      ok: true,
      human_id: humanId,
      total: agents.length,
      mine_count: mine.length,
      agents: agents.map((a) => {
        const p = monadSvc.placementOf(a.agent_id, placements) || {};
        return {
          agent_id: a.agent_id,
          name: a.name,
          platform: a.platform,
          status: a.status,
          owner: a.owner,
          domains: a.domains || [],
          cell: p.cell || null,
          secondary_cells: p.secondary_cells || [],
          type: p.type || null,
          parent: p.parent || null,
        };
      }),
    });
  } catch (err) {
    console.error('GET /api/monad/agents:', err);
    res.status(err.code === 'MONAD_NOT_CONFIGURED' ? 503 : 502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// GET /api/monad/humans
app.get('/api/monad/humans', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const raw = await monadSvc.mcpCall('list_humans', { limit: 100 });
    const humans = normalizeHumans(raw);
    res.json({
      ok: true,
      me: monadSvc.resolveHumanId(caller),
      humans: humans.map((h) => ({
        human_id: h.human_id,
        display_name: h.display_name,
        role: h.role,
        status: h.status,
        metadata: h.metadata || {},
        identities_count: Array.isArray(h.identities) ? h.identities.length : 0,
      })),
    });
  } catch (err) {
    console.error('GET /api/monad/humans:', err);
    res.status(err.code === 'MONAD_NOT_CONFIGURED' ? 503 : 502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// GET /api/monad/architecture — vertical 7×7 + horizontal 12+1 payloads for viz
app.get('/api/monad/architecture', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const [agentsRaw, humansRaw, placementsRaw, livePack] = await Promise.all([
      monadSvc.mcpCall('list_agents', {}),
      monadSvc.mcpCall('list_humans', { limit: 100 }),
      monadSvc.loadPlacements().catch(() => ({})),
      monadSvc.mcpCall('get_architecture', {}).catch(async () => {
        try {
          const headers = { Accept: 'application/json' };
          if (process.env.MONAD_API_KEY) headers['X-API-Key'] = process.env.MONAD_API_KEY;
          const base = process.env.MONAD_BASE_URL || 'https://monad-server-production.up.railway.app';
          const res = await fetch(base + '/api/architecture', { headers });
          if (!res.ok) return null;
          return await res.json();
        } catch (_) { return null; }
      }),
    ]);
    const agents = normalizeAgents(agentsRaw);
    const humans = normalizeHumans(humansRaw);
    const placements = monadSvc.applyCanonThroughlines(placementsRaw || {}, agents);
    const humanId = monadSvc.resolveHumanId(caller);

    const directory = await monadSvc.loadDirectoryPeople().catch(() => ({}));
    const humanName = {};
    humans.forEach((h) => { humanName[h.human_id] = h.display_name || h.human_id; });

    function agentPublic(a) {
      const owner = a.owner || null;
      const p = monadSvc.placementOf(a.agent_id, placements) || {};
      const kind = monadSvc.kindOfPlacement(p, placements);
      const cell = p.cell || a.cell || a.primary_cell || null;
      return {
        agent_id: a.agent_id,
        name: a.name,
        status: a.status,
        owner,
        owner_name: humanName[owner] || owner,
        platform: a.platform || null,
        domains: a.domains || [],
        type: kind.type,
        cell,
        secondary_cells: (() => {
          const all = monadSvc.cellsOfPlacement(Object.assign({}, p, { cell }));
          return all.filter((c) => c !== cell);
        })(),
        parent: p.parent || null,
        chain: p.chain || null,
        friends: monadSvc.friendList(p.friends),
        contour: kind.contour,
        project: kind.project,
        human_root: p.human_root || null,
        rhythm: p.rhythm || null,
        function: monadSvc.describeAgentFunction({ agent_id: a.agent_id, name: a.name, type: kind.type, contour: kind.contour, project: kind.project, cell }, p, 'ru'),
        function_en: monadSvc.describeAgentFunction({ agent_id: a.agent_id, name: a.name, type: kind.type, contour: kind.contour, project: kind.project, cell }, p, 'en'),
        cell_sense: monadSvc.cellPostSense(cell, 'ru'),
        cell_sense_en: monadSvc.cellPostSense(cell, 'en'),
      };
    }

    const publics = agents.map(agentPublic);
    const byId = {};
    publics.forEach((a) => { byId[a.agent_id] = a; });
    const byCell = {};
    publics.forEach((a) => {
      monadSvc.cellsOfPlacement(placements[a.agent_id]).forEach((code) => {
        if (!byCell[code]) byCell[code] = [];
        if (!byCell[code].some((x) => x.agent_id === a.agent_id)) byCell[code].push(a);
      });
    });

    const vertical = monadSvc.VERTICAL_LAYERS.map((n) => {
      const pub = monadSvc.publicLayer(n);
      const cells = pub.cells.map((c) => {
        const cellAgents = byCell[c.code] || [];
        return {
          ...c,
          occupied: cellAgents.length > 0,
          count: cellAgents.length,
          agents: cellAgents,
          sense_ru: c.ru,
          sense_en: c.en,
          sense_es: c.es,
          post_function: c.ru,
        };
      });
      const seen = new Set();
      cells.forEach((c) => (c.agents || []).forEach((a) => seen.add(a.agent_id)));
      const list = publics.filter((a) => seen.has(a.agent_id));
      const active = list.filter((x) => x.status === 'active').length;
      return {
        ...pub,
        total: list.length,
        active,
        occupied_cells: cells.filter((c) => c.occupied).length,
        cells,
        agents: list,
      };
    });

    const unplaced = publics.filter((a) => !a.cell);
    const unplacedGroups = {};
    unplaced.forEach((a) => {
      const k = a.platform || 'other';
      if (!unplacedGroups[k]) unplacedGroups[k] = [];
      unplacedGroups[k].push(a);
    });

    const liveHumans = humans.filter((h) => h.status !== 'retired');
    const used = new Set();
    const seats = [];
    for (let hour = 1; hour <= 12; hour++) {
      seats.push({
        hour,
        inactive: monadSvc.CIRCLE_INACTIVE.indexOf(hour) >= 0,
        person: null,
      });
    }
    liveHumans.forEach((h) => {
      const slot = monadSvc.circleSlotFor(h);
      if (!slot) return;
      const idx = slot - 1;
      if (seats[idx].inactive) return;
      if (!seats[idx].person) {
        seats[idx].person = h;
        used.add(h.human_id);
      }
    });

    function groupForPerson(humanId) {
      const owned = publics.filter((a) => a.owner === humanId);
      const persona = owned.filter((a) => a.type === 'human_persona');
      const contourHeads = owned.filter((a) => a.type === 'contour_persona');
      const projectHeads = owned.filter((a) => a.type === 'project_persona' && a.agent_id !== 'persona_dom');
      const skills = owned.filter((a) => a.type === 'skill');
      function pack(head) {
        const kids = skills.filter((s) => {
          if (s.agent_id === head.agent_id) return false;
          if (s.parent === head.agent_id) return true;
          if (head.type === 'contour_persona' && head.contour && s.contour === head.contour) return true;
          if (head.type === 'project_persona' && head.project && s.project === head.project) return true;
          return false;
        });
        const seen = new Set([head.agent_id]);
        const agents = [head];
        kids.forEach((k) => {
          if (!seen.has(k.agent_id)) { seen.add(k.agent_id); agents.push(k); }
        });
        return {
          id: head.contour || head.project || head.agent_id,
          kind: head.type === 'contour_persona' ? 'contour' : 'project',
          label: head.type === 'contour_persona'
            ? monadSvc.labelContour(head.contour || head.agent_id, 'ru')
            : monadSvc.labelProject(head.project || head.agent_id, 'ru'),
          label_en: head.type === 'contour_persona'
            ? monadSvc.labelContour(head.contour || head.agent_id, 'en')
            : monadSvc.labelProject(head.project || head.agent_id, 'en'),
          persona: head,
          agents,
        };
      }
      return {
        persona: persona[0] || null,
        contours: contourHeads.map(pack),
        projects: projectHeads.map(pack),
      };
    }

    function personPublic(h) {
      if (!h) return null;
      const person = (directory && directory[h.human_id]) || {};
      const grouped = groupForPerson(h.human_id);
      return {
        human_id: h.human_id,
        display_name: h.display_name,
        role: h.role || person.role_title || null,
        status: h.status,
        is_me: h.human_id === humanId,
        circle_slot: monadSvc.circleSlotFor(h),
        persona: grouped.persona,
        contours: grouped.contours,
        projects: grouped.projects,
        aliases: person.aliases || [],
      };
    }

    const unseated = liveHumans.filter((h) => !used.has(h.human_id)).map((h) => ({
      human_id: h.human_id,
      display_name: h.display_name,
      role: h.role,
    }));
    const domAgent = byId.persona_dom || null;
    const horizontal = {
      center: {
        id: 'dom',
        kind: 'project',
        label: 'DOM',
        note: 'Центр круга 12+1 — проект Дома, не контур. persona_dom на L4×L4.',
        agent: domAgent,
      },
      seats: seats.map((s) => ({
        hour: s.hour,
        inactive: s.inactive,
        person: personPublic(s.person),
      })),
      persons: seats.filter((s) => s.person).map((s) => personPublic(s.person)),
      unseated,
      spec: 'monad.spec.circle12.slots.v0_1',
      principle: 'contours branch from people; DOM center; inactive seats for empty circle slots',
    };

    res.json({
      ok: true,
      human_id: humanId,
      legend: {
        ru: 'Вертикаль: 49 постов Li×Lj (канон monad.spec.layers_7x7). Клетка = функция. Агенты из monad.placement. Контур = группа агентов одного смысла, не слой и не проект. NAL и DOM — проекты. Горизонталь: контуры ветвятся от людей; пустые часы нажаты и пусты.',
        en: 'Vertical: 49 posts Li×Lj. A cell is a function. Agents from monad.placement. A contour is a meaning-group of agents, not a layer and not a project. NAL and DOM are projects. Horizontal: contours branch from people; empty hours stay pressed empty.',
      },
      spec: {
        layers: 'monad.spec.layers_7x7.v0_1',
        circle: 'monad.spec.circle12.slots.v0_1',
        ui: 'monad.spec.ui.lk_monad_page.v0_2',
        rhythm: 'monad.spec.rhythm.v0_3',
      },
      three_axes: (livePack && livePack.three_axes) || null,
      depth: (livePack && livePack.depth) || null,
      r10: (livePack && livePack.r10) || null,
      unplaced,
      unplaced_groups: unplacedGroups,
      vertical,
      horizontal,
      agent_total: agents.length,
      placed_total: publics.filter((a) => a.cell).length,
      human_total: humans.length,
      live: livePack || null,
    });
  } catch (err) {
    console.error('GET /api/monad/architecture:', err);
    res.status(err.code === 'MONAD_NOT_CONFIGURED' ? 503 : 502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// GET /api/monad/rhythm — live system rhythm from Monad dashboard (or /api/rhythm when shipped)
app.get('/api/monad/rhythm', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    let rhythm;
    try {
      rhythm = await monadSvc.getRhythm();
    } catch (e1) {
      // Last resort: list_agents synth (needs key)
      if (!monadSvc.configured()) throw e1;
      const agents = normalizeAgents(await monadSvc.mcpCall('list_agents', {}));
      const placements = await monadSvc.loadPlacements().catch(() => ({}));
      rhythm = monadSvc.synthRhythm(agents, placements);
    }
    res.json({ ok: true, human_id: monadSvc.resolveHumanId(caller), rhythm });
  } catch (err) {
    console.error('GET /api/monad/rhythm:', err);
    res.status(502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// GET /api/monad/live — rhythm + office layout + enriched agents (online tab)
app.get('/api/monad/live', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const pack = await monadSvc.fetchLivePack();
    res.json(Object.assign({ ok: true, human_id: monadSvc.resolveHumanId(caller) }, pack));
  } catch (err) {
    console.error('GET /api/monad/live:', err);
    res.status(err.code === 'MONAD_NOT_CONFIGURED' ? 503 : 502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// GET /api/monad/agents/search?q= — filter agents by id/name/contour
app.get('/api/monad/agents/search', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const q = String(req.query.q || '').trim().toLowerCase();
    const pack = await monadSvc.fetchLivePack();
    let agents = pack.agents || [];
    if (q) {
      agents = agents.filter((a) => monadSvc.matchAgentSearch(a, a, q));
    }
    res.json({
      ok: true,
      human_id: monadSvc.resolveHumanId(caller),
      q: q || null,
      tokens: q ? monadSvc.expandSearchTokens(q) : [],
      count: agents.length,
      agents: agents.slice(0, 80),
    });
  } catch (err) {
    console.error('GET /api/monad/agents/search:', err);
    res.status(502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// POST /api/monad/message — plant_seed into Monad as the linked human
// body: { text, title?, priority?, create_handoff?, to_agent?, chat_id?, attachments?, pinned_context? }
const monadProgress = require('./services/monad-progress');
async function monadHandoffStatus(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) return null;
  const response = await fetch(monadSvc.MONAD_BASE + '/api/handoffs/' + encodeURIComponent(id), {
    headers: { 'X-API-Key': process.env.MONAD_API_KEY || '' },
    signal: AbortSignal.timeout(4500)
  });
  if (!response.ok) return null;
  const { handoff } = await response.json();
  return handoff?.handoff_id === id ? handoff : null;
}

app.get('/api/dom-monad/chats/:id/progress', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({error:'chat_not_found'});
    const [chat] = await sql`SELECT id FROM monad_chats WHERE id = ${req.params.id} AND user_id = ${caller.id} AND archived = false`;
    if (!chat) return res.status(404).json({ error: 'chat_not_found' });
    const messages = await sql`
      SELECT id, role, meta, seed_id, created_at FROM monad_chat_messages
      WHERE chat_id = ${chat.id} AND user_id = ${caller.id} AND role IN ('you','monad')
      ORDER BY created_at DESC, id DESC LIMIT 100`;
    const requests = messages.filter(m => m.role === 'you' && !m.meta?.from_poll).slice(0, 12);
    const replies = messages.filter(m => m.role === 'monad');
    const heads = new Map(replies.filter(m => m.seed_id).map(m => [String(m.seed_id),m]));
    const keys = new Map(replies.filter(m => m.meta?.source_key).map(m => [m.meta.source_key,m]));
    const statuses = await Promise.all(requests.map(async (m, index) => {
      const reply = m.seed_id ? heads.get(String(m.seed_id)) : null;
      const handoff = !reply && index < 4
        ? await monadHandoffStatus(m.meta?.handoff_id).catch(() => null) : null;
      return monadProgress.describe(m, handoff, reply || keys.get(handoff?.result?.reply_key));
    }));
    res.json({ ok: true, statuses });
  } catch (err) {
    console.warn('[monad/progress] read failed');
    res.status(503).json({ error: 'progress_unavailable' });
  }
});

app.post('/api/monad/message', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const humanId = monadSvc.resolveHumanId(caller);
    if (!humanId) {
      return res.status(400).json({
        error: 'No Monad human linked to this profile',
        code: 'NO_HUMAN_LINK',
        hint: 'Set users.monad_human_id or add your email to EMAIL_HUMAN_MAP',
      });
    }
    const text = String((req.body && (req.body.text || req.body.body || req.body.description)) || '').trim();
    if (!text || text.length < 2) return res.status(400).json({ error: 'text required' });
    const title = String((req.body && req.body.title) || text.slice(0, 80)).trim().slice(0, 200);
    const priority = Math.min(10, Math.max(1, parseInt((req.body && req.body.priority) || 5, 10) || 5));
    const createHandoff = req.body && req.body.create_handoff === false ? false : true;
    const toAgent = req.body && req.body.to_agent ? String(req.body.to_agent).slice(0, 64) : undefined;
    const chatId = req.body && req.body.chat_id ? String(req.body.chat_id) : null;
    const attachments = Array.isArray(req.body && req.body.attachments) ? req.body.attachments.slice(0, 8) : [];
    const pinned = Array.isArray(req.body && req.body.pinned_context) ? req.body.pinned_context.slice(0, 12) : [];
    // Channel preference travels with each message; global agent canons stay untouched.
    const replyLocale = ['ru','en','es'].includes(req.body && req.body.reply_locale) ? req.body.reply_locale : 'ru';

    let chat = null;
    if (chatId) {
      const rows = await sql`SELECT * FROM monad_chats WHERE id = ${chatId} AND user_id = ${caller.id} AND archived = false`;
      chat = rows[0] || null;
      if (!chat) return res.status(404).json({ error: 'chat not found' });
    }

    const projectSlug = (chat && chat.project_slug) || (chatId ? ('lk-chat-' + String(chatId).replace(/-/g, '').slice(0, 12)) : undefined);
    const personaAgent = monadSvc.resolvePersonaAgent(humanId);
    const targetAgent = monadSvc.siteHandoffAgent(humanId);

    // Persist the human message FIRST so the chat never looks empty if Monad is slow.
    let savedMsg = null;
    const correlationId = crypto.randomUUID();
    if (chat) {
      const inserted = await sql`
        INSERT INTO monad_chat_messages (chat_id, user_id, role, text, attachments, seed_id, meta)
        VALUES (
          ${chat.id}, ${caller.id}, 'you', ${text},
          ${JSON.stringify(attachments)}::jsonb, ${null},
          ${JSON.stringify({ human_id: humanId, persona: personaAgent, correlation_id: correlationId })}::jsonb
        )
        RETURNING *`;
      savedMsg = inserted[0];
      await sql`UPDATE monad_chats SET updated_at = now(),
        title = CASE WHEN title = '' OR title = 'Новый чат' OR title = 'New chat' THEN ${title.slice(0, 120)} ELSE title END
        WHERE id = ${chat.id}`;
    }

    // Channel only: plant_seed to the entry Persona on monad-server.
    // LLM face lives there (persona_runtime). This API does not call OpenAI/Anthropic.
    let seedId = null;
    let handoffId = null;
    try {
      const descParts = [
        `Human ${humanId} wrote in NeuroAttention LK.`,
        chat ? `chat_id=${chat.id}` : (chatId ? `chat_id=${chatId}` : ''),
        `persona: ${personaAgent}`,
        `at: ${new Date().toISOString()}`,
        '',
        'Reply in the human sender\'s language (' + replyLocale + '). Use natural wording. Explain errors and uncertainty plainly; avoid raw technical logs or code unless requested.',
        '',
        'Their message:',
        text,
      ].filter((line, i, arr) => line !== '' || (i > 0 && arr[i - 1] !== ''));
      const tags = ['neuroattention', 'lk', 'from_cabinet', 'persona_channel'];
      if (chat && chat.id) tags.push('chat:' + chat.id);
      else if (chatId) tags.push('chat:' + chatId);
      const args = {
        planted_by: 'neuro_agent',
        human_id: humanId,
        title: `[LK] ${title}`,
        description: descParts.join('\n'),
        domain: 'neuro',
        priority: Math.max(priority, 7),
        create_handoff: createHandoff,
        to_agent: targetAgent,
        tags,
        metadata: {
          channel: 'neuroattention_lk',
          correlation_id: correlationId,
          requested_to_agent: toAgent || null,
          pinned_context: pinned,
          attachments,
          reply_locale: replyLocale,
        },
      };
      if (projectSlug) args.project_id = projectSlug;
      const result = await monadSvc.mcpCall('plant_seed', args);
      if (result && result.seed_id) seedId = result.seed_id;
      else if (result && result.id) seedId = result.id;
      if (result && result.handoff_id) handoffId = result.handoff_id;
      if (!seedId) throw Error('Missing seed acknowledgement');
      if (savedMsg) {
        [savedMsg] = await sql`UPDATE monad_chat_messages SET seed_id = ${seedId},
          meta = COALESCE(meta, '{}'::jsonb) || ${JSON.stringify({ planted: true, to_agent: targetAgent, handoff_id: handoffId, awaiting_persona: true, delivery_updated_at: new Date().toISOString() })}::jsonb
          WHERE id = ${savedMsg.id} RETURNING *`;
      }
    } catch (plantErr) {
      const category = monadProgress.reason(plantErr);
      console.warn('[monad/message] handoff not confirmed:', category, correlationId);
      if (!savedMsg) return res.status(502).json({ error: 'handoff_unconfirmed', code: category });
      [savedMsg] = await sql`UPDATE monad_chat_messages
        SET meta = meta || ${JSON.stringify({ delivery_error: category, delivery_updated_at: new Date().toISOString() })}::jsonb
        WHERE id = ${savedMsg.id} RETURNING *`;
      return res.status(202).json({ ok: true, message: savedMsg, awaiting_persona: true, code: category });
    }

    res.json({
      ok: true,
      human_id: humanId,
      persona: personaAgent,
      to_agent: targetAgent,
      chat_id: chat ? chat.id : null,
      message: savedMsg,
      reply: null,
      awaiting_persona: true,
      seed_id: seedId,
      handoff_id: handoffId,
      lk_live_reply: true,
      lk_llm: true,
      lk_persona_hosted: true,
    });
  } catch (err) {
    console.error('POST /api/monad/message:', err);
    res.status(err.code === 'MONAD_NOT_CONFIGURED' ? 503 : 502).json({ error: err.message, code: err.code || 'MONAD_ERROR', details: err.details });
  }
});

// ── Monad LK multi-chat CRUD ────────────────────────────────────────────────
app.get('/api/monad/chats', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const rows = await sql`
      SELECT c.*,
        (SELECT count(*)::int FROM monad_chat_messages m WHERE m.chat_id = c.id) AS message_count,
        (SELECT m.text FROM monad_chat_messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_text
      FROM monad_chats c
      WHERE c.user_id = ${caller.id} AND c.archived = false
      ORDER BY c.updated_at DESC
      LIMIT 100`;
    res.json({ ok: true, chats: rows });
  } catch (err) {
    console.error('GET /api/monad/chats:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

app.post('/api/monad/chats', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const title = String((req.body && req.body.title) || 'Новый чат').trim().slice(0, 120) || 'Новый чат';
    const pinned = Array.isArray(req.body && req.body.pinned_context) ? req.body.pinned_context : [];
    const slug = 'lk-chat-' + require('crypto').randomBytes(6).toString('hex');
    const rows = await sql`
      INSERT INTO monad_chats (user_id, title, project_slug, pinned_context)
      VALUES (${caller.id}, ${title}, ${slug}, ${JSON.stringify(pinned)}::jsonb)
      RETURNING *`;
    // Best-effort: mirror as Monad project board card
    try {
      if (monadSvc.configured()) {
        const humanId = monadSvc.resolveHumanId(caller);
        if (humanId) {
          await monadSvc.mcpCall('upsert_project', {
            human_id: humanId,
            id: slug,
            title: title,
            status: 'active',
            domain: 'neuro',
            actor_agent: monadSvc.resolvePlantedBy(humanId),
            notes: 'NeuroAttention LK chat thread',
          });
        }
      }
    } catch (e) { console.warn('upsert_project for chat:', e.message); }
    res.json({ ok: true, chat: rows[0] });
  } catch (err) {
    console.error('POST /api/monad/chats:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

app.get('/api/monad/chats/:id', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const [chat] = await sql`SELECT * FROM monad_chats WHERE id = ${req.params.id} AND user_id = ${caller.id}`;
    if (!chat) return res.status(404).json({ error: 'not found' });
    const messages = await sql`
      SELECT * FROM (SELECT * FROM monad_chat_messages WHERE chat_id = ${chat.id} ORDER BY created_at DESC, id DESC LIMIT 500) recent ORDER BY created_at ASC, id ASC`;
    res.json({ ok: true, chat, messages: monadChat.visibleMessages(messages) });
  } catch (err) {
    console.error('GET /api/monad/chats/:id:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

app.patch('/api/monad/chats/:id', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const [chat] = await sql`SELECT * FROM monad_chats WHERE id = ${req.params.id} AND user_id = ${caller.id}`;
    if (!chat) return res.status(404).json({ error: 'not found' });
    const title = req.body && req.body.title != null ? String(req.body.title).trim().slice(0, 120) : chat.title;
    const pinned = req.body && Array.isArray(req.body.pinned_context) ? req.body.pinned_context : chat.pinned_context;
    const archived = req.body && typeof req.body.archived === 'boolean' ? req.body.archived : chat.archived;
    const rows = await sql`
      UPDATE monad_chats SET title = ${title}, pinned_context = ${JSON.stringify(pinned || [])}::jsonb,
        archived = ${!!archived}, updated_at = now()
      WHERE id = ${chat.id}
      RETURNING *`;
    res.json({ ok: true, chat: rows[0] });
  } catch (err) {
    console.error('PATCH /api/monad/chats/:id:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

app.delete('/api/monad/chats/:id', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const chatId = req.params.id;
    const [chat] = await sql`SELECT id FROM monad_chats WHERE id = ${chatId} AND user_id = ${caller.id}`;
    if (!chat) return res.status(404).json({ error: 'not found' });
    await sql`DELETE FROM monad_chat_messages WHERE chat_id = ${chat.id}`;
    await sql`DELETE FROM monad_chats WHERE id = ${chat.id} AND user_id = ${caller.id}`;
    res.json({ ok: true, deleted: chat.id });
  } catch (err) {
    console.error('DELETE /api/monad/chats/:id:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

// Upload attachment for a chat message (image/pdf/text) → public R2
app.post('/api/monad/chats/:id/upload', requireAuth, uploadMonadChat.single('file'), async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const [chat] = await sql`SELECT id FROM monad_chats WHERE id = ${req.params.id} AND user_id = ${caller.id}`;
    if (!chat) return res.status(404).json({ error: 'chat not found' });
    if (!req.file) return res.status(400).json({ error: 'file required' });
    if (!r2MedicalConfigured) return res.status(503).json({ error: 'Private storage not configured' });
    const orig = String(req.file.originalname || 'file').replace(/[^\w.\-]+/g, '_').slice(0, 80);
    const key = `monad-chat/${caller.id}/${chat.id}/${Date.now()}-${orig}`;
    const {url} = await privateFiles.save({owner:caller.id,kind:'monad-chat',context:chat.id,name:orig,mime:req.file.mimetype||'application/octet-stream',buffer:req.file.buffer});
    res.json({
      ok: true,
      attachment: {
        name: req.file.originalname || orig,
        url,
        mime: req.file.mimetype || 'application/octet-stream',
        size: req.file.size,
      },
    });
  } catch (err) {
    console.error('POST /api/monad/chats/:id/upload:', err);
    res.status(500).json({ error: err.message || 'Upload failed' });
  }
});

// Poll Monad for replies written back into this chat.
// Prefer dedicated human_chat_poll (post_lk_chat_message path); fall back to read_context.
app.post('/api/monad/chats/:id/poll', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ error: 'chat_not_found' });
    const [chat] = await sql`SELECT * FROM monad_chats WHERE id = ${req.params.id} AND user_id = ${caller.id} AND archived = false`;
    if (!chat) return res.status(404).json({ error: 'not found' });
    if (!monadSvc.configured()) return res.status(503).json({ error: 'monad_unavailable' });

    const humanId = monadSvc.resolveHumanId(caller);
    let imported = 0;
    let via = null;
    let pollSucceeded = false;
    const candidates = [];

    try {
      if (humanId) {
        const pollArgs = {
          human_id: humanId,
          chat_id: String(chat.id),
          limit: 100,
          include_site_echo: false,
        };
        if (req.body && req.body.since) pollArgs.since = String(req.body.since);
        const polled = await monadSvc.mcpCall('human_chat_poll', pollArgs);
        pollSucceeded = true;
        const msgs = (polled && Array.isArray(polled.messages)) ? polled.messages
          : (Array.isArray(polled) ? polled : []);
        for (const m of msgs) {
          const candidate = monadChat.pollCandidate(m, monadSvc.isChannelAckText);
          if (candidate) candidates.push(candidate);
        }
        via = 'human_chat_poll';
      }
    } catch (_) {
      via = 'human_chat_poll_failed';
    }

    if (!pollSucceeded) {
      try {
        const prefix = `neuroattention.lk.chat.${chat.id}.`;
        const raw = await monadSvc.mcpCall('read_context', {
          key_prefix: prefix,
          category: 'lk_chat',
          limit: 100,
          min_importance: 1,
        });
        const items = Array.isArray(raw) ? raw
          : (raw && Array.isArray(raw.items) ? raw.items
            : (raw && Array.isArray(raw.entries) ? raw.entries
              : (raw && Array.isArray(raw.context) ? raw.context : [])));
        for (const it of items) {
          const candidate = monadChat.pollCandidate(it, monadSvc.isChannelAckText);
          if (candidate) candidates.push(candidate);
        }
        via = (via && String(via).startsWith('human_chat_poll_failed')) ? (via + '+read_context') : 'read_context';
      } catch (_) {
        if (!pollSucceeded) return res.status(503).json({ error: 'monad_poll_unavailable' });
      }
    }

    imported = await monadChat.importPollMessages(sql, chat.id, caller.id, candidates, via);
    if (imported) await sql`UPDATE monad_chats SET updated_at = now() WHERE id = ${chat.id}`;

    const messages = await sql`
      SELECT * FROM (SELECT * FROM monad_chat_messages WHERE chat_id = ${chat.id} ORDER BY created_at DESC, id DESC LIMIT 500) recent ORDER BY created_at ASC, id ASC`;
    res.json({ ok: true, imported, via, messages: monadChat.visibleMessages(messages) });
  } catch (err) {
    console.error('POST /api/monad/chats/:id/poll:', err);
    res.status(500).json({ error: 'chat_poll_failed' });
  }
});

// GET /api/monad/inbox — cached Persona inbox threads for this user
app.get('/api/monad/inbox', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const rows = await sql`
      SELECT id, item_id, kind, agent_id, from_agent, title, body, message_type,
             metadata, monad_created_at, read_at, synced_at
      FROM monad_inbox_threads
      WHERE user_id = ${caller.id}
      ORDER BY monad_created_at DESC NULLS LAST, synced_at DESC
      LIMIT 100`;
    const filtered = monadSvc.filterInboxForPersona(rows);
    res.json({ ok: true, threads: filtered, human_id: monadSvc.resolveHumanId(caller) });
  } catch (err) {
    console.error('GET /api/monad/inbox:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

// POST /api/monad/inbox/sync — pull live inbox from monad-server (HTTP or MCP get_inbox)
app.post('/api/monad/inbox/sync', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    if (!monadSvc.configured()) return res.status(503).json({ error: 'MONAD_API_KEY not configured', code: 'MONAD_NOT_CONFIGURED' });
    const humanId = monadSvc.resolveHumanId(caller);
    if (!humanId) {
      return res.status(400).json({
        error: 'No Monad human linked to this profile',
        code: 'NO_HUMAN_LINK',
      });
    }
    const limit = Math.min(100, Math.max(1, parseInt((req.body && req.body.limit) || 50, 10) || 50));
    const live = await monadSvc.fetchHumanInbox(humanId, limit);
    const items = monadSvc.filterInboxForPersona(live.items || []);
    let upserted = 0;
    for (const item of items) {
      await sql`
        INSERT INTO monad_inbox_threads (
          user_id, item_id, kind, agent_id, from_agent, title, body,
          message_type, metadata, monad_created_at, synced_at
        ) VALUES (
          ${caller.id}, ${item.item_id}, ${item.kind || 'message'},
          ${item.agent_id || null}, ${item.from_agent || null},
          ${item.title || ''}, ${item.body || ''},
          ${item.message_type || null},
          ${JSON.stringify(item.metadata || {})}::jsonb,
          ${item.monad_created_at ? new Date(item.monad_created_at) : null},
          now()
        )
        ON CONFLICT (user_id, item_id) DO UPDATE SET
          kind = EXCLUDED.kind,
          agent_id = EXCLUDED.agent_id,
          from_agent = EXCLUDED.from_agent,
          title = EXCLUDED.title,
          body = EXCLUDED.body,
          message_type = EXCLUDED.message_type,
          metadata = EXCLUDED.metadata,
          monad_created_at = COALESCE(EXCLUDED.monad_created_at, monad_inbox_threads.monad_created_at),
          synced_at = now()`;
      upserted += 1;
    }
    const rows = await sql`
      SELECT id, item_id, kind, agent_id, from_agent, title, body, message_type,
             metadata, monad_created_at, read_at, synced_at
      FROM monad_inbox_threads
      WHERE user_id = ${caller.id}
      ORDER BY monad_created_at DESC NULLS LAST, synced_at DESC
      LIMIT 100`;
    const threads = monadSvc.filterInboxForPersona(rows);
    res.json({
      ok: true,
      source: live.source || 'mcp',
      synced: upserted,
      human_id: humanId,
      persona: monadSvc.resolvePersonaAgent(humanId),
      threads,
    });
  } catch (err) {
    console.error('POST /api/monad/inbox/sync:', err);
    res.status(err.code === 'MONAD_NOT_CONFIGURED' ? 503 : 502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// PATCH /api/monad/inbox/:item_id/read — mark inbox thread read
app.patch('/api/monad/inbox/:itemId/read', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const itemId = String(req.params.itemId || '').slice(0, 128);
    const [row] = await sql`
      UPDATE monad_inbox_threads SET read_at = now()
      WHERE user_id = ${caller.id} AND item_id = ${itemId}
      RETURNING *`;
    if (!row) return res.status(404).json({ error: 'inbox item not found' });
    res.json({ ok: true, thread: row });
  } catch (err) {
    console.error('PATCH /api/monad/inbox/:itemId/read:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

// PATCH /api/monad/link — set own monad_human_id (or another user if superadmin)
// body: { human_id, user_id? }
app.patch('/api/monad/link', requireAuth, async (req, res) => {
  try {
    const caller = await loadCallerForMonad(req, res); if (!caller) return;
    const humanId = String((req.body && req.body.human_id) || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{2,40}$/.test(humanId) && humanId !== '') {
      return res.status(400).json({ error: 'human_id must be slug like nikita / nastya' });
    }
    let targetId = caller.id;
    if (req.body && req.body.user_id && req.body.user_id !== caller.id) {
      if (caller.role !== 'superadmin') return res.status(403).json({ error: 'Only superadmin can link other users' });
      targetId = req.body.user_id;
    }
    const value = humanId || null;
    await sql`UPDATE users SET monad_human_id = ${value} WHERE id = ${targetId}`;
    res.json({ ok: true, user_id: targetId, monad_human_id: value });
  } catch (err) {
    console.error('PATCH /api/monad/link:', err);
    res.status(500).json({ error: err.message || 'Internal error' });
  }
});

/**
 * Deliver MONAD-TAHIR-HANDOFF into Tahir's Monad inbox (plant_seed → human takhir).
 * Idempotent via site_one_shots unless force=true.
 * Superadmin can also POST /api/monad/deliver-tahir-handoff { force?: true }.
 */
async function deliverTahirHandoff(opts) {
  opts = opts || {};
  if (!monadSvc.configured()) return { ok: false, skipped: true, reason: 'MONAD_NOT_CONFIGURED' };
  await sql`
    CREATE TABLE IF NOT EXISTS site_one_shots (
      id TEXT PRIMARY KEY,
      meta JSONB NOT NULL DEFAULT '{}'::jsonb,
      delivered_at TIMESTAMPTZ DEFAULT now()
    )`;
  const shotId = 'monad_tahir_handoff_v1';
  if (!opts.force) {
    const [existing] = await sql`SELECT id, delivered_at FROM site_one_shots WHERE id = ${shotId}`;
    if (existing) return { ok: true, already: true, delivered_at: existing.delivered_at };
  }
  const pageUrl = (FRONTEND_URL || 'https://dom.institute').replace(/\/$/, '') + '/monad-tahir-handoff.html';
  const mdUrl = (FRONTEND_URL || 'https://dom.institute').replace(/\/$/, '') + '/monad-tahir-handoff.md';
  let bodyText = '';
  const candidates = [
    path.join(__dirname, '..', 'docs', 'MONAD-TAHIR-HANDOFF.md'),
    path.join(__dirname, '..', 'monad-tahir-handoff.md'),
    path.join(__dirname, 'MONAD-TAHIR-HANDOFF.md'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) { bodyText = fs.readFileSync(p, 'utf8'); break; }
    } catch (_) {}
  }
  if (!bodyText) {
    bodyText = [
      '# Задание для Тахира + Монады — живой ритм и живой чат с сайта',
      '',
      'Полный текст (открыть / скачать):',
      pageUrl,
      mdUrl,
      '',
      'Нужно:',
      '1) GET /api/rhythm на monad-server → JSON (сейчас 404).',
      '2) Ответы агентов в shared_context по ключу neuroattention.lk.chat.<uuid>.…',
      '3) Проверка: сообщение из вкладки Монада ЛК → семя → ответ обратно в тот же чат.',
      '',
      'Сайт уже: plant_seed, multi-chat, poll read_context, live rhythm с dashboard.',
    ].join('\n');
  } else {
    bodyText = bodyText + '\n\n---\nОткрытая страница для Ника/Тахира: ' + pageUrl + '\nСкачать .md: ' + mdUrl + '\n';
  }
  if (bodyText.length > 12000) bodyText = bodyText.slice(0, 11800) + '\n\n…(обрезано; полный текст: ' + pageUrl + ')\n';

  const humanId = 'takhir';
  const args = {
    planted_by: monadSvc.resolvePlantedBy(humanId),
    human_id: humanId,
    title: '[NeuroAttention] Задание: /api/rhythm + ответы в ЛК-чат',
    description: bodyText,
    domain: 'neuro',
    priority: 8,
    create_handoff: true,
    tags: ['neuroattention', 'handoff', 'tahir', 'lk', 'rhythm', 'from_site'],
    project_id: 'neuroattention-lk-monad-handoff',
  };
  const result = await monadSvc.mcpCall('plant_seed', args);
  let seedId = null;
  try {
    if (result && result.seed_id) seedId = result.seed_id;
    else if (result && result.id) seedId = result.id;
  } catch (_) {}
  await sql`
    INSERT INTO site_one_shots (id, meta)
    VALUES (${shotId}, ${JSON.stringify({ seed_id: seedId, page_url: pageUrl, at: new Date().toISOString() })}::jsonb)
    ON CONFLICT (id) DO UPDATE SET meta = EXCLUDED.meta, delivered_at = now()`;
  return { ok: true, seed_id: seedId, page_url: pageUrl, result };
}

app.post('/api/monad/deliver-tahir-handoff', requireAuth, async (req, res) => {
  try {
    const rows = await sql`SELECT id, role FROM users WHERE id = ${req.user.id}`;
    if (!rows.length || !['superadmin', 'founder'].includes(rows[0].role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const out = await deliverTahirHandoff({ force: !!(req.body && req.body.force) });
    res.json(out);
  } catch (err) {
    console.error('POST /api/monad/deliver-tahir-handoff:', err);
    res.status(err.code === 'MONAD_NOT_CONFIGURED' ? 503 : 502).json({ error: err.message, code: err.code || 'MONAD_ERROR' });
  }
});

// DOM v0.7 server-authoritative Monad access, founder harness and DOMunity delivery.
const domMonadV07=require('./services/dom-monad-v07');
domMonadV07.install(app,{requireAuth,sql,monadSvc});
require('./services/dom-observations').install(app,{sql,requireAuth,normalizeLabel,nmTypeToJourney});
const domChatControls=require('./services/dom-chat-controls');
domChatControls.install(app,{requireAuth,sql});

const domSocial=require('./services/dom-social');
domSocial.install(app,{requireAuth,sql,callerIsAdmin});
async function applyDomReviewSchema() {
  await sql`CREATE TABLE IF NOT EXISTS dom_auth_sessions (
    id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  await sql`ALTER TABLE dom_auth_sessions ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'access', ADD COLUMN IF NOT EXISTS credential_hash TEXT`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS dom_auth_credential ON dom_auth_sessions(credential_hash) WHERE credential_hash IS NOT NULL`;
  await sql`CREATE INDEX IF NOT EXISTS dom_auth_sessions_user ON dom_auth_sessions(user_id)`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`;
  await sql`CREATE OR REPLACE FUNCTION dom_revoke_user_sessions() RETURNS trigger AS $$
    BEGIN
      IF NEW.deleted_at IS NOT NULL OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
        UPDATE dom_auth_sessions SET revoked_at=now() WHERE user_id=NEW.id AND revoked_at IS NULL;
      END IF;
      RETURN NEW;
    END; $$ LANGUAGE plpgsql`;
  await sql`CREATE OR REPLACE TRIGGER dom_user_session_revocation AFTER UPDATE OF password_hash,deleted_at ON users
    FOR EACH ROW EXECUTE FUNCTION dom_revoke_user_sessions()`;

  await sql`CREATE TABLE IF NOT EXISTS dom_auth_limits(key TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires_at TIMESTAMPTZ NOT NULL)`;
  await sql`DELETE FROM dom_auth_limits WHERE expires_at<now()`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_public BOOLEAN DEFAULT false`;
  await sql`ALTER TABLE users ALTER COLUMN profile_public SET DEFAULT false`;
  await privateFiles.ensureSchema();
  await personalAccess.ensureSchema();
  await domSocial.ensureSchema(sql);
  await domChatControls.ensureSchema(sql);
  await sql`ALTER TABLE IF EXISTS rehab_applications ADD COLUMN IF NOT EXISTS contact_name TEXT, ADD COLUMN IF NOT EXISTS contact_email TEXT`;
  await sql`ALTER TABLE IF EXISTS chat_rooms ADD COLUMN IF NOT EXISTS dm_thread_id INTEGER REFERENCES dm_threads(id) ON DELETE CASCADE`;
  if (await sql`SELECT to_regclass('chat_rooms') AS available`.then(rows=>rows[0]?.available)) {
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_rooms_dm_thread ON chat_rooms(dm_thread_id)`;
  }
}
function startServer() {
  app.listen(PORT, onServerListening);
}
function onServerListening() {
  console.log(`NeuroAttention API running on port ${PORT}`);
  if (r2Configured || r2MedicalConfigured) {
    getStorageStatus().then(({ buckets })=>{
      console.info('[media storage checks]', JSON.stringify(buckets));
    }).catch(()=>console.warn('[media storage checks] unavailable'));
  }
  try { startExternalPoller(); } catch (e) { console.warn('[ext] poller start failed:', e.message); }
  try { startSoftDeleteCron(); } catch (e) { console.warn('[soft-delete] cron start failed:', e.message); }
  try { wearablesSvc.startCron(); } catch (e) { console.warn('[wearables] cron start failed:', e.message); }
  try { startUnifiedEventJobs(); } catch (e) { console.warn('[unified-jobs] start failed:', e.message); }
  // Lightweight idempotent sync so exercise copy + Nastya monad link don't wait
  // on the huge /api/run-migrations pipeline (Nick 2026-08-15).
  setTimeout(() => {
    (async () => {
      try {
        await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_human_id TEXT`;
        await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS monad_access BOOLEAN NOT NULL DEFAULT false`;
        await sql`
          UPDATE users
          SET monad_human_id = 'nastya', monad_access = TRUE
          WHERE lower(email) = 'nilta95@mail.ru'`;
        await sql`
          UPDATE users
          SET monad_human_id = 'egor', monad_access = TRUE
          WHERE lower(email) = 'mysolopoetry@proton.me'`;
        // Heal superadmin emails (Nick etc.) — role + monad must never drift
        for (const email of SUPERADMIN_EMAILS) {
          if (!email) continue;
          const mapped = (monadSvc.EMAIL_HUMAN_MAP || {})[email];
          if (mapped) {
            await sql`
              UPDATE users
              SET role = 'superadmin', monad_human_id = ${mapped}, monad_access = TRUE
              WHERE lower(email) = ${email} AND role IN ('superadmin','founder')`;
          } else {
            await sql`
              UPDATE users SET role = 'superadmin', monad_access = TRUE
              WHERE lower(email) = ${email} AND role IN ('superadmin','founder')`;
          }
        }
        try {
          await sql`
            CREATE TABLE IF NOT EXISTS monad_chats (
              id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
              user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              title TEXT NOT NULL DEFAULT '',
              project_slug TEXT,
              pinned_context JSONB NOT NULL DEFAULT '[]'::jsonb,
              archived BOOLEAN NOT NULL DEFAULT false,
              created_at TIMESTAMPTZ DEFAULT now(),
              updated_at TIMESTAMPTZ DEFAULT now()
            )`;
          await sql`CREATE INDEX IF NOT EXISTS idx_monad_chats_user ON monad_chats(user_id, updated_at DESC)`;
          await sql`
            CREATE TABLE IF NOT EXISTS monad_chat_messages (
              id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
              chat_id UUID NOT NULL REFERENCES monad_chats(id) ON DELETE CASCADE,
              user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              role TEXT NOT NULL CHECK (role IN ('you','monad','system','err')),
              text TEXT NOT NULL DEFAULT '',
              attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
              seed_id TEXT,
              meta JSONB NOT NULL DEFAULT '{}'::jsonb,
              created_at TIMESTAMPTZ DEFAULT now()
            )`;
          await sql`CREATE INDEX IF NOT EXISTS idx_monad_chat_messages_chat ON monad_chat_messages(chat_id, created_at ASC)`;
        } catch (chatErr) {
          console.warn('[boot] monad_chats ensure skipped:', chatErr.message);
        }
        try {
          await sql`
            CREATE TABLE IF NOT EXISTS monad_inbox_threads (
              id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
              user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              item_id TEXT NOT NULL,
              kind TEXT NOT NULL DEFAULT 'message',
              agent_id TEXT,
              from_agent TEXT,
              title TEXT NOT NULL DEFAULT '',
              body TEXT NOT NULL DEFAULT '',
              message_type TEXT,
              metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
              monad_created_at TIMESTAMPTZ,
              read_at TIMESTAMPTZ,
              synced_at TIMESTAMPTZ DEFAULT now(),
              UNIQUE (user_id, item_id)
            )`;
          await sql`CREATE INDEX IF NOT EXISTS idx_monad_inbox_user ON monad_inbox_threads(user_id, monad_created_at DESC NULLS LAST, synced_at DESC)`;
        } catch (inboxErr) {
          console.warn('[boot] monad_inbox_threads ensure skipped:', inboxErr.message);
        }
        try {
          await sql`ALTER TABLE user_sketches ADD COLUMN IF NOT EXISTS scene JSONB NOT NULL DEFAULT '{}'::jsonb`;
          await sql`ALTER TABLE user_sketches ADD COLUMN IF NOT EXISTS is_template BOOLEAN NOT NULL DEFAULT false`;
          await sql`ALTER TABLE user_sketches ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT false`;
        } catch (skErr) {
          console.warn('[boot] sketch columns ensure skipped:', skErr.message);
        }
        try {
          const { EXERCISES } = require('./exercises-seed.js');
          for (const e of (EXERCISES || [])) {
            await sql`
              INSERT INTO exercise_definitions
                (slug, name_en, name_ru, category, kind, short_description_en, short_description_ru,
                 measures, clinical_evidence, min_level, max_level, target_regions, sort_order)
              VALUES
                (${e.slug}, ${e.name_en}, ${e.name_ru}, ${e.category}, ${e.kind || 'exercise'},
                 ${e.short_description_en}, ${e.short_description_ru},
                 ${e.measures}, ${e.clinical_evidence}, ${e.min_level}, ${e.max_level},
                 ${e.target_regions}, ${e.sort_order})
              ON CONFLICT (slug) DO UPDATE SET
                name_en = EXCLUDED.name_en, name_ru = EXCLUDED.name_ru,
                category = EXCLUDED.category, kind = EXCLUDED.kind,
                short_description_en = EXCLUDED.short_description_en,
                short_description_ru = EXCLUDED.short_description_ru,
                measures = EXCLUDED.measures, clinical_evidence = EXCLUDED.clinical_evidence,
                min_level = EXCLUDED.min_level, max_level = EXCLUDED.max_level,
                target_regions = EXCLUDED.target_regions, sort_order = EXCLUDED.sort_order`;
          }
        } catch (seedErr) {
          console.warn('[boot] exercise seed sync skipped:', seedErr.message);
        }
        console.log('[boot] exercise seed + nastya/egor monad link + monad_chats synced');
        try {
          const handoff = await deliverTahirHandoff({ force: false });
          console.log('[boot] tahir handoff deliver:', JSON.stringify({
            ok: handoff.ok, already: !!handoff.already, seed_id: handoff.seed_id || null, skipped: !!handoff.skipped
          }));
        } catch (hErr) {
          console.warn('[boot] tahir handoff deliver failed:', hErr.message);
        }
      } catch (e) {
        console.warn('[boot] light sync failed:', e.message);
      }
    })();
  }, 2500);
}
applyDomReviewSchema().then(startServer).catch(error=>{
  console.error('[dom review schema]',error.code||'migration failed');
  process.exit(1);
});
