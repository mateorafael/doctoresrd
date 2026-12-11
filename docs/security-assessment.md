# DoctoresRD — Security review & compliance readiness (Oct 2026)

Scope: `apps/api` (Express + Prisma, InstaCloud), `apps/web` (Vite/React, Vercel), `packages/shared`,
CI workflows, Docker image, git history, and read-only probes of the live API (`api.doctoresrd.com`).
Data handled: doctor accounts, patient booking info (name, phone, email, appointment/specialty), reviews,
Google Calendar refresh tokens. Jurisdiction: República Dominicana — **Ley 172-13** (protección de datos
personales). HIPAA does not apply.

## 1. Findings

| # | Severity | Finding | Fix (branch `fix/security-hardening`) | Status |
|---|----------|---------|----------------------------------------|--------|
| 1 | High | Unsigned `POST /billing/webhook` accepted in production (forged billing events/plan activation) | Unsigned webhooks refused when `NODE_ENV=production` (escape hatch `ALLOW_UNSIGNED_WEBHOOKS`); error body no longer echoes exception text | Fixed |
| 2 | High | Stored XSS in admin panel: problem-report `pageUrl` rendered as link, `javascript:` accepted | `isHttpPageUrl` drops non-http(s) on intake; admin panel links only through `safeHttpUrl` | Fixed |
| 3 | High | No brute-force protection on doctor/admin login, registration, reset, reviews, bookings | Rate limits (global 300/min/IP; register 5/h; reset 10/h; reviews 5/h; bookings 10/h) + login failure lockout (20/IP, 10/account per 15 min, 429 + Retry-After); `trust proxy` configured so `X-Forwarded-For` cannot be spoofed past the proxy | Fixed |
| 4 | High | Google refresh tokens stored in plaintext in Postgres | AES-256-GCM (`enc:v1:`), key `TOKEN_ENCRYPTION_KEY` (required in prod DB mode); legacy rows transparently re-encrypted on next flush | Fixed |
| 5 | High | Uploads trusted client MIME type; SVG/HTML could be stored and served from `/media` (stored XSS) | Magic-byte sniffing (JPEG/PNG/WebP only), SVG/HTML rejected, `/media` only serves image types with `nosniff`, `Content-Disposition: inline`, `CSP: default-src 'none'; sandbox` | Fixed |
| 6 | Medium | No security headers on the API (no helmet) | helmet: CSP `default-src 'none'; frame-ancestors 'none'`, HSTS 1y+subdomains, `Referrer-Policy: no-referrer`, X-Frame-Options DENY, CORP/COOP | Fixed |
| 7 | Medium | Vercel site only sends HSTS (no CSP, frame protection, nosniff) | `vercel.json` headers: CSP (`script-src 'self'` plus Cloudflare Web Analytics, `connect-src` the API and `cloudflareinsights.com`), X-Frame-Options DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP | Fixed |
| 8 | Medium | JWT: algorithm not pinned, no issuer, long lifetime, weak secret allowed at startup | HS256 pinned, issuer `doctoresrd-api`, strict role claim, TTL doctor 3d / admin 8h; production refuses to start with short/default JWT secret; OAuth state JWT pinned + audience | Fixed |
| 9 | Medium | Weak password policy (min 6) | Shared `checkPasswordPolicy`: ≥10 chars, ≤72 bytes (bcrypt), common-password list, ≠ email; enforced on register and reset | Fixed |
| 10 | Medium | Password reset tokens stored in plaintext, no completion endpoint | Tokens stored as SHA-256, single use, 1 h expiry; `POST /auth/doctor/password-reset` + web form (token stripped from URL) | Fixed |
| 11 | Medium | Open redirect: billing `successUrl`/`cancelUrl` taken from client | `safeReturnUrl` restricts to own origins | Fixed |
| 12 | Medium | Missing input bounds / mass-assignment-ish fields on doctor profile, locations, hours, reviews, bookings; `photoUrl` accepted any scheme; slot range unbounded (DoS) | Length caps, http(s)-only URLs, hours/locations validation, max 20 locations, slot range ≤120 days, booking name/phone/email validation, 200 kb JSON limit (8 mb only on photo routes) | Fixed |
| 13 | Medium | Production CORS allowlist included `http://localhost:5173` | Production keeps only https, non-localhost origins; explicit methods/headers, no credentials | Fixed |
| 14 | Medium | Dependencies: prisma→deepmerge-ts (high), vite ≤6.4.2 (high, dev), esbuild (moderate) | vite ^6.4.3, plugin-react ^4.7, override `deepmerge-ts ^8.0.2`; `npm audit` = 0 | Fixed |
| 15 | Low | Admin compare not constant-time; empty admin password would match | `crypto.timingSafeEqual` on hashes; empty expected password always fails | Fixed |
| 16 | Low | GitHub Actions not pinned to SHAs; checkout persisted credentials | Actions pinned to commit SHAs, `persist-credentials: false` (workflows already had `contents: read`, no `pull_request_target`) | Fixed |
| 17 | Low | Demo credentials prefilled on doctor login in production build | Only when `import.meta.env.DEV` | Fixed |
| 18 | Medium | Postgres `db` is reachable from the internet (password + TLS) | Needs `insta` private access — infra decision | **Open (decision)** |
| 19 | Medium | Fake billing mode in production: any registrant can self-activate a paid plan | Business decision (enable Stripe live mode or hide plans) | **Open (decision)** |
| 20 | Low | JWT stored in `localStorage` (readable by XSS) | Mitigated by strict CSP + shorter TTLs; httpOnly-cookie migration (with CSRF protection) is a larger refactor | Accepted risk |
| 21 | Low | No server-side token revocation / logout-everywhere | Short TTLs; add token version column later | Accepted risk |
| 22 | Low | Registration reveals existing emails (409) | Rate-limited; generic message would hurt UX | Accepted risk |
| 23 | Low | Rate limiter is in-memory (per instance, resets on deploy) | Fine for single instance; move to Postgres/Redis if scaled out | Accepted risk |
| 24 | Low | `ADMIN_USERNAME` is the default `admin` | Startup warning added; rotate to a non-obvious username | **Open (decision)** |
| 25 | Info | `smoke.yml` expects ≥1 public doctor; production has 0 → scheduled smoke fails (pre-existing) | Seed a real doctor or relax check | Open |

Verified OK (no change needed): no SQL injection (only `$queryRaw` is a tagged template with escaped LIKE);
no SSRF (geocoder/Google endpoints are constants); OAuth callback redirects only to `FRONTEND_URL` with a
signed single-use state; IDOR checks on `/doctors/me*`, booking cancel, review moderation, blocks, admin
routes; no stack traces in production errors; log redaction of passwords/tokens; no `dangerouslySetInnerHTML`
with user data; Docker image multi-stage, slim, non-root (`USER node`) with tini; gitleaks over full history:
only test-fixture false positives, no real secrets.

New env vars: `TOKEN_ENCRYPTION_KEY` (required prod DB mode), `TRUST_PROXY_HOPS`, `JWT_DOCTOR_TTL`,
`JWT_ADMIN_TTL`, `RATE_LIMIT_MULTIPLIER` (tests), `ALLOW_UNSIGNED_WEBHOOKS`, `ALLOW_INSECURE_CORS_ORIGINS`.

## 2. SOC 2 readiness gap assessment

SOC 2 is an attestation by a CPA firm over the **company's controls** over a period (Type II: usually
3–12 months). Code changes help but cannot by themselves make DoctoresRD "SOC 2 compliant".

| Area (TSC) | Has today | Gaps |
|------------|-----------|------|
| Access control (CC6) | bcrypt passwords, JWT with role checks, admin via env credentials, GitHub 2FA likely, secrets in InstaCloud/Vercel | Single shared admin account (no per-person accounts, no MFA, no audit of who acted); no documented access reviews; no onboarding/offboarding process; no MFA enforcement on InstaCloud/Vercel/Cloudflare/GitHub documented |
| Change management (CC8) | Git + PRs, CI (unit, e2e fake + DB), pinned actions | Branch protection / required reviews not enforced (solo maintainer self-merges); no documented release/rollback procedure; no separation of duties |
| Logging & monitoring (CC7) | Structured logs with request IDs and redaction; `event_logs` table; `/health` | No centralized log retention/alerting, no uptime/error alerting, no security-event alerts (lockouts, admin logins), no log retention policy |
| Backups / DR (A1) | Managed Postgres on InstaCloud | No verified backup schedule, no restore test, no RPO/RTO, no DR runbook; photos live in the same DB |
| Vendor management (CC9) | — | **InstaCloud: no SOC 2 report or DPA known** (it hosts all patient data); Vercel, Cloudflare, Resend, Google, Stripe have SOC 2 reports but none collected; no vendor inventory or risk review; no DPAs signed |
| Incident response (CC7.3–7.5) | — | No IR plan, contacts, severity levels, breach notification procedure, or post-mortem practice |
| Policies / governance (CC1–CC5) | This document | No information security policy, acceptable use, data classification, risk assessment, security awareness training, or vulnerability management cadence (add Dependabot/`npm audit` schedule) |
| Confidentiality / Privacy | TLS everywhere, tokens encrypted at rest | No data retention schedule, DB publicly reachable, no encryption-at-rest attestation from InstaCloud |

Suggested path: (1) write the policy set + IR plan, (2) enable MFA everywhere and branch protection,
(3) get InstaCloud's security documentation/DPA or plan a move to a provider with SOC 2,
(4) set up monitoring/alerting and backup restore tests, (5) adopt a compliance tool and start a
Type I, then Type II observation window.

## 3. Ley 172-13 (República Dominicana) gaps

- **Política de privacidad**: no published privacy policy describing purposes, data controller, recipients
  (doctors, InstaCloud, Vercel, Cloudflare, Resend, Google), international transfers, and contact.
- **Consentimiento**: booking form collects patient name/phone/email (health-related context: specialty,
  appointment) with no explicit consent checkbox or notice; health data is sensitive and needs express consent.
- **Derechos ARCO** (acceso, rectificación, cancelación, oposición): no self-service or documented process
  for patients to access/correct/delete their booking data; doctors can't export or delete their account.
- **Retención y eliminación**: no retention period for bookings, reviews, reports, event logs; no deletion job.
- **Transferencia internacional**: data hosted outside DR (InstaCloud/Vercel/Cloudflare) — needs disclosure
  and contractual safeguards.
- **Seguridad**: Postgres reachable from the internet; restrict network access.
- **Notificación de brechas**: no procedure to notify affected people/authorities.
