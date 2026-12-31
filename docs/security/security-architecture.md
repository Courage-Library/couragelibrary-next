# Courage Library — Platform Security Architecture

## 1. Security Principles & Defense-in-Depth

Courage Library processes high-stakes assessment data, intellectual property (curriculum, questions), and candidate performance analytics. The platform employs a **Multi-Layered Defense-in-Depth** security model designed to eliminate common web vulnerabilities, ensure absolute data isolation, and prevent unauthorized elevation of privilege.

```
+-------------------------------------------------------------+
| Layer 1: Edge & Network Security (Cloudflare / TLS 1.3 / DDOS)|
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Layer 2: Application Entry (Next.js Middleware; no CSP yet) |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Layer 3: Server Action Guards & Session Validation (RBAC)    |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Layer 4: Content Sanitization & AST Compilation Safety      |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Layer 5: Database Row-Level Security (PostgreSQL RLS)       |
+-------------------------------------------------------------+
                              |
+-------------------------------------------------------------+
| Layer 6: Static Cryptographic & Time Authority Isolation    |
+-------------------------------------------------------------+
```

---

## 2. Core Security Invariants

1. **Zero-Trust Client Input**: All client inputs (form submissions, JSON payloads, search parameters, URL slugs) are validated against strict Zod runtime schemas before processing.
2. **Server-Authoritative Test Environment**: In mock test assessments, the candidate's browser has zero authority over timing, scoring, question eligibility, or response evaluation. The server maintains the sole source of truth.
3. **Database-Enforced Multi-Tenancy**: Authorization is not left to application code alone. Even if a bug existed in a server route, PostgreSQL RLS policies unconditionally block unauthorized data access.
4. **Untrusted AI Content Quarantine**: AI-generated responses are treated as untrusted strings until they pass through schema validation, 5-gate structural checks, XSS sanitization, and explicit human academic approval.
5. **No Dangerous Evaluation**: Zero usage of `eval()`, `dangerouslySetInnerHTML`, `new Function()`, or dynamic runtime script injection anywhere in the repository.

---

## 3. Security Boundary Architecture

### 3.1 Public Candidate Zone
- **Access**: Anonymous visitors and authenticated candidates.
- **Allowed Operations**:
  - Read published exam catalog and published knowledge modules.
  - Read published curriculum units.
  - Start, resume, and submit mock test attempts (authenticated only).
  - Read and manage personal Mistake Vault entries (authenticated only).
- **Security Boundary**: Candidates cannot access any drafts, unapproved versions, question answer keys during an active test, or other candidates' data.

### 3.2 Staff Authoring & Review Zone (`/staff`, `/admin`)
- **Access**: Verified staff members and academic reviewers (`STAFF`, `ACADEMIC_REVIEWER`).
- **Allowed Operations**:
  - Author, edit, and fork knowledge module drafts.
  - Run AI prompt generation.
  - Submit drafts to Academic Review.
  - Perform structured diff comparisons.
  - Execute 5-gate validation.
- **Security Boundary**: Staff cannot directly modify core platform roles or execute destructive database operations without Admin clearance.

### 3.3 Platform Administration Zone (`/admin`)
- **Access**: Global administrators (`ADMIN`).
- **Allowed Operations**:
  - User role assignment.
  - Conducting authority registry management.
  - Final publication approval and system configuration.

---

## 4. Web Application Security Configuration

### 4.1 Content Security Policy (CSP)
**Not set.** Production sends no `Content-Security-Policy` header today (checked 31 Dec 2026, RESIL-ACCESS). An earlier
version of this section described a nonce-based policy that was never deployed. Adding one is backlog item **CSP-1**
(docs/ops/BACKLOG.md); until it ships, do not rely on a CSP for XSS protection.

### 4.2 HTTP Security Headers
- `X-Frame-Options: DENY` (prevents clickjacking attacks).
- `X-Content-Type-Options: nosniff` (prevents MIME type sniffing).
- `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- `Strict-Transport-Security: max-age=31536000` — production builds only, this host only: **no** `includeSubDomains`, **no**
  `preload` (owner decision D2, RESIL-ACCESS, 31 Dec 2026). Set in `next.config.ts`, so it reaches every page the Worker
  renders; static files served by Workers assets do not get `next.config.ts` headers.

These headers come from `next.config.ts` (`headers()`). They are on rendered pages and API answers, not on files in
`public/` (Cloudflare Workers assets).

---

## 5. Vulnerability Classification & Mitigation Matrix

| Vulnerability Type | Risk Level | Courage Library Mitigation Strategy |
| :--- | :--- | :--- |
| **SQL Injection** | Critical | 100% Parameterized queries via Supabase JS SDK / PostgREST; no raw string concatenation in queries. |
| **Cross-Site Scripting (XSS)** | Critical | MDX sanitization pipeline, rehype-sanitize, zero `dangerouslySetInnerHTML`. No CSP yet (§4.1, backlog CSP-1). |
| **Broken Access Control (IDOR)**| Critical | PostgreSQL Row-Level Security policies tied to `auth.uid()` on all user-owned tables. |
| **Client-Side Test Cheating** | High | Server-authoritative timer, obfuscated question delivery, server-side score calculation. |
| **CSRF Attacks** | Medium | Next.js Server Actions with automatic built-in origin validation and SameSite cookies. |
| **AI Prompt Injection / Poisoning**| Medium | Multi-gate JSON schema validation, structural regex filters, human reviewer in the loop. |
