-- =====================================================================================================================
-- Rollback for 20261225000186_otp_attempt_limit.sql (OTP-ATTEMPT-LIMIT). Only on an owner / architect instruction.
-- Removes fn_otp_attempt and the otp_attempts table. DATA: only short-lived try counters (HMAC keys, at most 15 minutes
-- old) are dropped. Deploy the code without the counter FIRST: the code fails closed, so with 186 rolled back but the
-- counter code live, every code check and resend answers "Something went wrong".
-- ROLLBACK-CHAIN: run first: none
-- =====================================================================================================================
DROP FUNCTION IF EXISTS public.fn_otp_attempt(text, text);
DROP TABLE IF EXISTS public.otp_attempts;
