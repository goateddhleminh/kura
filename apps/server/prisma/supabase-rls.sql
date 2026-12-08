-- VaultKey Supabase Hardening Script (Row Level Security + PostgREST Lockdown)
--
-- Run this once in the Supabase SQL Editor (or via psql against DIRECT_URL)
-- after applying Prisma migrations (`pnpm db:migrate`).
--
-- Why:
--   VaultKey is a zero-knowledge password manager. All authentication
--   (Argon2id + HKDF AuthKey, anti-enumeration prelogin, WebAuthn/TOTP 2FA,
--   rotating refresh token families, login lockout) and vault sync run through
--   VaultKey's Fastify API server over the privileged Prisma PostgreSQL role.
--
--   Enabling RLS with NO permissive policies for `anon` or `authenticated` and
--   revoking direct table grants ensures Supabase's public PostgREST Data API
--   cannot read or mutate any VaultKey table—even if a Supabase anon key is exposed.

BEGIN;

-- 1. Enable Row Level Security on every VaultKey table (deny-by-default for PostgREST roles)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webauthn_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vault_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.item_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sync_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

-- 2. Revoke direct privileges from Supabase Data API roles (idempotent when roles exist)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;
  END IF;
END
$$;

COMMIT;
