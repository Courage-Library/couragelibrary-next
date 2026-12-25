"use client";

import { lazy } from "react";

/**
 * EMAIL-OTP: the code screen is only needed after the form was sent, so it is its own chunk: React's lazy() (no extra
 * runtime; next/dynamic made the AUTH-HARDEN-1 card BIGGER). The form starts loading it on its first touch
 * (onFocusCapture), so it is normally in before the answer comes back; the auth pages' first load stays small.
 */
export const loadCodeScreen = () => import("@/components/auth/code-screen");
export const LazyCodeScreen = lazy(loadCodeScreen);
