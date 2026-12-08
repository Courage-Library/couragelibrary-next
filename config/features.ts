/**
 * Server-side feature flags (DRIFT-1c feature quarantine).
 *
 * Features whose database objects are not deployed (DRIFT-1a/1b: migrations 038–051 are
 * SUPERSEDED_NOT_APPLIED) are switched off so their routes, actions and services are never
 * reached. Flags are read from server env only — not NEXT_PUBLIC_, no client override.
 *
 * Parsing: an explicit value enables a feature only when it is exactly "true"; any other
 * explicit value disables it. When the variable is unset, the documented default applies.
 *
 * LIVE-CERT-KEY-GUARD: LIVE_TESTS additionally requires a valid LIVE_CERTIFICATE_SIGNING_KEY_V1 (config/live-cert-key.ts);
 * without it the flag reads as off and one masked console.error names the reason (never the value).
 */

import { LIVE_CERT_KEY_MIN_LENGTH, readLiveCertSigningKey } from './live-cert-key';

export type FeatureKey = 'ADAPTIVE' | 'LIVE_TESTS' | 'PSYCHOMETRICS' | 'BATTLES' | 'COURSES';

export const FEATURE_ENV: Record<FeatureKey, string> = {
  ADAPTIVE: 'FEATURE_ADAPTIVE',
  LIVE_TESTS: 'FEATURE_LIVE_TESTS',
  PSYCHOMETRICS: 'FEATURE_PSYCHOMETRICS',
  BATTLES: 'FEATURE_BATTLES',
  COURSES: 'FEATURE_COURSES',
};

/** Defaults when the env var is unset. BATTLES decided by the DRIFT-1c functional check.
 *  COURSES (GAP2-2b): dormant packaging layer over learning_documents — off until enabled. */
export const FEATURE_DEFAULTS: Record<FeatureKey, boolean> = {
  ADAPTIVE: false,
  LIVE_TESTS: false,
  PSYCHOMETRICS: false,
  BATTLES: false,
  COURSES: false,
};

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  ADAPTIVE: 'Adaptive testing',
  LIVE_TESTS: 'Live tests',
  PSYCHOMETRICS: 'Performance intelligence',
  BATTLES: 'Quiz battles',
  COURSES: 'Courses',
};

let liveCertKeyRefusalLogged = false;

export function isFeatureEnabled(key: FeatureKey): boolean {
  const raw = process.env[FEATURE_ENV[key]];
  const on = raw === undefined || raw === '' ? FEATURE_DEFAULTS[key] : raw === 'true';
  if (on && key === 'LIVE_TESTS') {
    // LIVE-CERT-KEY-GUARD: live tests issue signed certificates — refused without a real signing key (no fallback).
    const k = readLiveCertSigningKey('v1');
    if (!k.ok) {
      if (!liveCertKeyRefusalLogged) {
        liveCertKeyRefusalLogged = true;
        console.error(`[LIVE-CERT-KEY-GUARD] FEATURE_LIVE_TESTS=true refused: ${k.envName ?? 'signing key'} ${k.reason} (need >= ${LIVE_CERT_KEY_MIN_LENGTH} chars, not the retired constant)`);
      }
      return false;
    }
  }
  return on;
}

export function getFeatureFlags(): Record<FeatureKey, boolean> {
  return {
    ADAPTIVE: isFeatureEnabled('ADAPTIVE'),
    LIVE_TESTS: isFeatureEnabled('LIVE_TESTS'),
    PSYCHOMETRICS: isFeatureEnabled('PSYCHOMETRICS'),
    BATTLES: isFeatureEnabled('BATTLES'),
    COURSES: isFeatureEnabled('COURSES'),
  };
}

export const FEATURE_DISABLED_CODE = 'FEATURE_DISABLED' as const;
