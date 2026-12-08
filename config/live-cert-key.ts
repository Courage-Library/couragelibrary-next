/**
 * LIVE-CERT-KEY-GUARD (2026-12-08): the live-test certificate signing key.
 *
 * Certificates are signed with HMAC-SHA256 under LIVE_CERTIFICATE_SIGNING_KEY_V1. There is NO fallback: a missing, short
 * or retired key is refused, so FEATURE_LIVE_TESTS cannot turn on without a real key (config/features.ts) and the
 * certificate service throws instead of signing (services/live-test-certificate.service.ts).
 *
 * Server-only. The key value is never logged or returned in an error — only the env-var name and a fixed reason.
 */

export const LIVE_CERT_KEY_ENV: Record<string, string> = {
  v1: 'LIVE_CERTIFICATE_SIGNING_KEY_V1',
};

export const LIVE_CERT_KEY_MIN_LENGTH = 32;

/** Values that were once committed to the repository as a signing key. Refused — never used to sign. */
const RETIRED_KEYS: readonly string[] = ['COURAGE_LIVE_CERT_SIGNING_KEY_V1'];

/** Test-only keys (any value starting "test-only" / "test_only" / "testonly", any case) are refused as well: the
 *  gates generate a random key per run instead (scripts/test_live_cert_key_guard.cjs K-06). */
const TEST_ONLY_KEY_RX = /^test[-_ ]?only/i;

export type LiveCertKeyReason = 'MISSING' | 'TOO_SHORT' | 'RETIRED_CONSTANT' | 'UNKNOWN_VERSION';

export type LiveCertKeyResult =
  | { ok: true; key: string }
  | { ok: false; reason: LiveCertKeyReason; envName: string | null };

/** Reads the signing key for a version from the environment at call time and checks it. */
export function readLiveCertSigningKey(version: string = 'v1'): LiveCertKeyResult {
  const envName = Object.prototype.hasOwnProperty.call(LIVE_CERT_KEY_ENV, version) ? LIVE_CERT_KEY_ENV[version] : null;
  if (!envName) return { ok: false, reason: 'UNKNOWN_VERSION', envName: null };
  const raw = process.env[envName];
  if (raw === undefined || raw.trim() === '') return { ok: false, reason: 'MISSING', envName };
  if (RETIRED_KEYS.includes(raw.trim())) return { ok: false, reason: 'RETIRED_CONSTANT', envName };
  if (TEST_ONLY_KEY_RX.test(raw.trim())) return { ok: false, reason: 'RETIRED_CONSTANT', envName };
  if (raw.trim().length < LIVE_CERT_KEY_MIN_LENGTH) return { ok: false, reason: 'TOO_SHORT', envName };
  return { ok: true, key: raw };
}

export const LIVE_CERT_KEY_ERROR_CODE: Record<LiveCertKeyReason, string> = {
  MISSING: 'LIVE_CERT_KEY_MISSING',
  TOO_SHORT: 'LIVE_CERT_KEY_TOO_SHORT',
  RETIRED_CONSTANT: 'LIVE_CERT_KEY_RETIRED',
  UNKNOWN_VERSION: 'LIVE_CERT_KEY_UNKNOWN_VERSION',
};
