-- =====================================================================================================================
-- 185 PRIVACY-1 fix-forward — INC-11 (owner GO 23 Dec 2026: "Go: migration 185"): the shared "Deleted user" row in
-- auth.users gets the same row shape as every real account, so Supabase Auth can read it again.
--
--   Before: 181 inserted the row (dead0000-0000-4000-8000-000000000001) without the four token columns below, so they
--   were NULL. Supabase Auth reads them as plain strings (every real account has '' there), and a NULL makes it fail the
--   WHOLE admin user list: since 181 was applied (23 Dec 2026 17:06Z) auth.admin.listUsers and getUserById for that row
--   returned 500 — the admin dashboard, Students / Users directories and admin search, and every QA session of CI.
--   After: the four columns are '' on that row (exactly what Supabase writes for every account). The full read-only
--   column comparison (owner, 23 Dec) found NO other NULL-vs-'' difference: `email` stays NULL by design (the account has
--   no e-mail; Supabase reads email as optional, like a phone-only account).
--
--   ONE row updated (only where the value is NULL), no other data, no function, no grant, no DDL. The check at the end
--   compares the row's WHOLE shape with every other account and refuses (rolls the migration back) if any text column is
--   NULL on this row while no other account has a NULL there — `email` is the one documented exception.
-- ROLLBACK: docs/database/rollback/185_rollback.sql
-- =====================================================================================================================

UPDATE auth.users
   SET confirmation_token     = COALESCE(confirmation_token, ''),
       recovery_token         = COALESCE(recovery_token, ''),
       email_change_token_new = COALESCE(email_change_token_new, ''),
       email_change           = COALESCE(email_change, '')
 WHERE id = 'dead0000-0000-4000-8000-000000000001';

DO $$
DECLARE
  col record;
  bad text[] := '{}';
  tomb_null boolean;
  others_null bigint;
  others bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = 'dead0000-0000-4000-8000-000000000001') THEN
    RAISE EXCEPTION '185: the Deleted-user row is missing';
  END IF;
  SELECT count(*) INTO others FROM auth.users WHERE id <> 'dead0000-0000-4000-8000-000000000001';
  IF others = 0 THEN
    RETURN; -- no account to compare with (an empty copy): nothing to prove here
  END IF;
  FOR col IN
    SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'auth' AND table_name = 'users' AND data_type IN ('character varying', 'text')
       AND column_name <> 'email'
     ORDER BY ordinal_position
  LOOP
    EXECUTE pg_catalog.format(
      'SELECT (SELECT %1$I IS NULL FROM auth.users WHERE id = %2$L), count(*) FILTER (WHERE %1$I IS NULL AND id <> %2$L) FROM auth.users',
      col.column_name, 'dead0000-0000-4000-8000-000000000001')
      INTO tomb_null, others_null;
    IF tomb_null AND others_null = 0 THEN
      bad := bad || col.column_name::text;
    END IF;
  END LOOP;
  IF pg_catalog.array_length(bad, 1) > 0 THEN
    RAISE EXCEPTION '185: the Deleted-user row is NULL where no other account is: %', pg_catalog.array_to_string(bad, ', ');
  END IF;
END
$$;
