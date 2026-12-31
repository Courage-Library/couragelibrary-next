# Archived: phase 3e AI suites (RESIL-ACCESS)

These five suites tested `services/ai/gemini-provider.service.ts` and `services/ai/ai-generation-orchestrator.service.ts`.
Both files were deleted on 31 Dec 2026 (RESIL-ACCESS, owner brief): nothing in the app imported them, and the Gemini
provider sent its API key in the request URL (`?key=`), where proxies and logs can keep it.

- **Never run them.** Each refuses to start (an exit guard at the top). None was in any CI list.
- `scripts/smoke_test_gemini_provider.cjs` (it also put the key in the URL) was deleted outright.
- The admin AI flow that is live (copy-paste prompts, strict parsing, `structured-content-importer.service.ts`) is untouched.
- If an AI provider comes back, it sends the key in a header, never in the URL, and gets its own reviewed lane.
