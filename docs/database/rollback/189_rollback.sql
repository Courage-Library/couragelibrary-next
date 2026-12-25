-- =====================================================================================================================
-- Rollback for 20261226000189_signed_in_devices.sql (SIGNED-IN-DEVICES). Only on an owner / architect instruction.
-- Removes fn_my_sessions and fn_sign_out_session. DATA: none (189 creates no table). A session that was signed out
-- through fn_sign_out_session stays signed out (that was the intended effect; Supabase's own sign-out is the same).
-- The app tolerates the missing functions: the Devices card falls back to "This device" + the sign-out rows, and
-- "Sign out" on one device answers "Something went wrong". Deploy the code without the list first if a clean UI matters.
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
DROP FUNCTION IF EXISTS public.fn_sign_out_session(uuid);
DROP FUNCTION IF EXISTS public.fn_my_sessions();
