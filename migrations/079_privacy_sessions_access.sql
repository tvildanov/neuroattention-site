-- Additive schema; reviewed execution is required before release. No consent backfill.

CREATE TABLE IF NOT EXISTS dom_auth_sessions (
    id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());

ALTER TABLE dom_auth_sessions ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT 'access', ADD COLUMN IF NOT EXISTS credential_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS dom_auth_credential ON dom_auth_sessions(credential_hash) WHERE credential_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS dom_auth_sessions_user ON dom_auth_sessions(user_id);

ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION dom_revoke_user_sessions() RETURNS trigger AS $$
    BEGIN
      IF NEW.deleted_at IS NOT NULL OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
        UPDATE dom_auth_sessions SET revoked_at=now() WHERE user_id=NEW.id AND revoked_at IS NULL;
      END IF;
      RETURN NEW;
    END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER dom_user_session_revocation AFTER UPDATE OF password_hash,deleted_at ON users
    FOR EACH ROW EXECUTE FUNCTION dom_revoke_user_sessions();

CREATE TABLE IF NOT EXISTS dom_auth_limits(key TEXT PRIMARY KEY,attempts INTEGER NOT NULL,expires_at TIMESTAMPTZ NOT NULL);

ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_public BOOLEAN DEFAULT false;

ALTER TABLE users ALTER COLUMN profile_public SET DEFAULT false;

CREATE TABLE IF NOT EXISTS dom_private_files (
   id UUID PRIMARY KEY,owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   context_kind TEXT NOT NULL,context_id TEXT NOT NULL,object_key TEXT NOT NULL UNIQUE,
   bucket TEXT,filename TEXT NOT NULL,mime_type TEXT NOT NULL,size_bytes BIGINT NOT NULL,sha256 TEXT NOT NULL,
   state TEXT NOT NULL DEFAULT 'pending',created_at TIMESTAMPTZ NOT NULL DEFAULT now(),deleted_at TIMESTAMPTZ);

ALTER TABLE dom_private_files ADD COLUMN IF NOT EXISTS bucket TEXT;

CREATE TABLE IF NOT EXISTS dom_specialist_assignments (
   id UUID PRIMARY KEY,owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   specialist_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,context TEXT NOT NULL,purpose TEXT NOT NULL,
   valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),valid_until TIMESTAMPTZ NOT NULL,
   revoked_at TIMESTAMPTZ,created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS dom_personal_grants (
   id UUID PRIMARY KEY,assignment_id UUID NOT NULL REFERENCES dom_specialist_assignments(id) ON DELETE CASCADE,
   owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   scopes TEXT[] NOT NULL,data_from TIMESTAMPTZ,data_until TIMESTAMPTZ,future_data BOOLEAN NOT NULL DEFAULT false,
   issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),expires_at TIMESTAMPTZ NOT NULL,revoked_at TIMESTAMPTZ,
   notice_version TEXT NOT NULL,purpose TEXT NOT NULL);

CREATE INDEX IF NOT EXISTS dom_grants_recipient ON dom_personal_grants(owner_id,recipient_id);

CREATE TABLE IF NOT EXISTS dom_privacy_events (
   id BIGSERIAL PRIMARY KEY,actor_id UUID,subject_id UUID,action TEXT NOT NULL,reference_id UUID,
   created_at TIMESTAMPTZ NOT NULL DEFAULT now());
