/**
 * COURAGE LIBRARY — EXTERNAL AI CITATION ARTIFACT SANITIZER & DETECTOR
 * Phase 3K.16: External AI Citation Artifact Forensic Audit & Sanitization
 * 
 * Provides deterministic detection, validation, and sanitization of external-AI
 * citation markers and footnote artifacts (from ChatGPT/OpenAI, Claude, Perplexity, Gemini)
 * without altering legitimate Markdown links, normal punctuation, or official source provenance.
 * 
 * SUPPORTED ARTIFACT PATTERNS:
 * 1. OpenAI / ChatGPT citation directives:
 *    - :contentReference[oaicite:0]{index=0}
 *    - :contentReference[oaicite:N]{index=N}
 *    - [oaicite:N]{index=N}
 *    - [oaicite:N]
 *    - :contentReference[...]
 * 2. OpenAI / ChatGPT search footnote markers:
 *    - 【N†source】
 *    - 【N:M†source】
 *    - 【N†...】
 * 3. Assistant / Perplexity raw citation markers:
 *    - [cite: N] / [citation: N]
 *    - :citationReference[...]{...}
 *    - :sourceReference[...]{...}
 * 
 * SACRED INVARIANTS:
 * - NEVER remove legitimate URLs (http://, https://).
 * - NEVER remove valid Markdown links [Title](https://...).
 * - NEVER remove official sources from exam_sources / officialSources table.
 * - NEVER remove valid LaTeX math or mathematical punctuation ($...$, $$...$$).
 * - NEVER mutate immutable published records directly.
 */

import { nextIndexFinder } from '@/lib/text/next-index';

// KNOWLEDGE-SANITIZER-PERF: all known external AI citation and footnote syntax. The markers with free text inside stop at
// their opening here; findCitationArtifacts() finds their close, so an unclosed marker never rescans the rest of the text.
// This file is also bundled for the browser: no regex lookbehind (older Safari cannot parse it).
// Group 1 = an opened :contentReference[ / :citationReference[ / :sourceReference[   Group 2 = an opened 【N† / 【N:M†
const AI_CITATION_START_REGEX =
  /:contentReference\[oaicite:\d+\](?:\{index=\d+\})?|\[oaicite:\d+\](?:\{index=\d+\})?|\[(?:cite|citation):\s*\d+\]|(:(?:contentReference|citationReference|sourceReference)\[)|(【\d+(?::\d+)?†)/gi;

interface ArtifactRange {
  start: number;
  end: number;
}

/** Every citation artifact in the text, left to right, in time proportional to its length. */
function findCitationArtifacts(text: string): ArtifactRange[] {
  const ranges: ArtifactRange[] = [];
  const start = new RegExp(AI_CITATION_START_REGEX.source, 'gi');
  const nextBracket = nextIndexFinder(text, ']');
  const nextBrace = nextIndexFinder(text, '}');
  const nextLenticular = nextIndexFinder(text, '】');
  let match: RegExpExecArray | null;

  while ((match = start.exec(text)) !== null) {
    let end = start.lastIndex;
    if (match[1] || match[2]) {
      const close = match[1] ? nextBracket(end) : nextLenticular(end);
      if (close === -1) {
        // never closed, so not an artifact: go on from the next character
        start.lastIndex = match.index + 1;
        continue;
      }
      end = close + 1;
      // the optional {…} directly after ]
      if (match[1] && text[end] === '{') {
        const brace = nextBrace(end + 1);
        if (brace !== -1) end = brace + 1;
      }
    }
    ranges.push({ start: match.index, end });
    start.lastIndex = end;
  }

  return ranges;
}

export interface DetectedArtifact {
  token: string;
  index: number;
  line: number;
}

/**
 * Detects any external AI citation artifacts present in the given text.
 */
export function detectAiCitationArtifacts(content: string): DetectedArtifact[] {
  if (!content || typeof content !== 'string') {
    return [];
  }

  const results: DetectedArtifact[] = [];
  const lines = content.split('\n');
  let runningIndex = 0;

  lines.forEach((line, lineIdx) => {
    for (const { start, end } of findCitationArtifacts(line)) {
      results.push({
        token: line.slice(start, end),
        index: runningIndex + start,
        line: lineIdx + 1,
      });
    }

    runningIndex += line.length + 1; // +1 for newline
  });

  return results;
}

/**
 * Sanitizes external AI citation artifacts from text while preserving legitimate
 * Markdown, URLs, punctuation, and structural spacing.
 */
export function sanitizeAiCitationArtifacts(content: string): string {
  if (!content || typeof content !== 'string') {
    return content;
  }

  // Fast check: if no artifact pattern exists, return unchanged
  const artifacts = findCitationArtifacts(content);
  if (artifacts.length === 0) {
    return content;
  }

  // Replace each artifact with one space (the spacing is cleaned up below)
  const kept: string[] = [];
  let position = 0;
  for (const { start, end } of artifacts) {
    kept.push(content.slice(position, start));
    position = end;
  }
  kept.push(content.slice(position));
  let cleaned = kept.join(' ');

  // Clean up punctuation spacing:
  // e.g. "word , next" -> "word, next"
  // KNOWLEDGE-SANITIZER-PERF: the mark is optional so that every run of spaces is matched once; a run without one stays
  cleaned = cleaned.replace(/[ \t]+([,.;:!?])?/g, (run: string, mark?: string) => mark ?? run);

  // e.g. " ( " -> " ("
  cleaned = cleaned.replace(/([(\[])[ \t]+/g, '$1');
  cleaned = cleaned.replace(/[ \t]+([)\]])?/g, (run: string, close?: string) => close ?? run);

  // e.g. "word   next" -> "word next" (collapse duplicate inline whitespace)
  cleaned = cleaned.replace(/([^\n\S]){2,}/g, ' ');

  // e.g. "()" -> ""
  cleaned = cleaned.replace(/\(\s*\)/g, '');

  return cleaned.trim();
}

/**
 * Deeply traverses an object or array and sanitizes all string properties recursively.
 */
export function sanitizeObjectCitationArtifacts<T>(target: T): T {
  if (target === null || target === undefined) {
    return target;
  }

  if (typeof target === 'string') {
    return sanitizeAiCitationArtifacts(target) as unknown as T;
  }

  if (Array.isArray(target)) {
    return target.map((item) => sanitizeObjectCitationArtifacts(item)) as unknown as T;
  }

  if (typeof target === 'object') {
    const result: Record<string, any> = {};
    for (const [key, value] of Object.entries(target)) {
      result[key] = sanitizeObjectCitationArtifacts(value);
    }
    return result as T;
  }

  return target;
}
