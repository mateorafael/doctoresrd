# DoctoresRD

[![CI](https://github.com/mateorafael/doctoresrd/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mateorafael/doctoresrd/actions/workflows/ci.yml)
[![Smoke (producción)](https://github.com/mateorafael/doctoresrd/actions/workflows/smoke.yml/badge.svg)](https://github.com/mateorafael/doctoresrd/actions/workflows/smoke.yml)

**DoctoresRD** ([doctoresrd.com](https://www.doctoresrd.com)) is a medical platform for the Dominican Republic. It connects patients, doctors, pharmacies and laboratories around one shared, access-logged patient record, and lets patients find a doctor and book an appointment online.

It is its own product, built for how healthcare works in the Dominican Republic: cédula-based patient identity, exequátur verification for doctors, CIE-10 diagnosis codes as used in the country, DOP time, and Dominican data-protection law. The interface is in Spanish, with an English toggle.

Maintained by Rafael Mateo. Private repository.

## Who uses it

| Role | What they can do |
|---|---|
| **Visitor** | Search doctors (*Buscar Médico*) by specialty, language, gender, rating and distance (km); read profiles and reviews; browse specialty and city guides and clinic/hospital listings. |
| **Patient** | Book inline on a doctor's profile; manage appointments; keep a personal record; manage dependents under 18; see who opened their record (access log); leave reviews while logged in. |
| **Doctor** | Verified profile (admin-approved exequátur), offices, weekly availability grid, Google Calendar sync, patient search by cédula, electronic medical record, prescriptions, lab orders, referrals, reviews. |
| **Pharmacy** | Look up patients by cédula and handle prescriptions issued to them. |
| **Laboratory** | Look up patients and process doctor lab orders. |
| **Auxiliares** | Staff accounts for doctors and institutions, with granular permissions, supervisor approvals, electronic signing that re-prompts for the password, and an audit log. |

Clinics and hospitals can also register as institutions, affiliate doctors and appear in public listings.

## Main features

- **Doctor search and booking.** Search with filters, then pick an open hour in the week grid on the doctor's profile and book in place. The booking form requires the patient's cédula.
- **Electronic medical record (EMR).** Notes, medical and dental procedures, dental images, prescriptions, lab orders and results, and vaccinations. Entries are signed by their author; only the signer corrects their own entry, others add a new one. Doctors manage allergy, continuous-medication and condition tags from the patient header.
- **Clinical code suggestions.** Bundled keyword search over CIE-10 (WHO/PAHO, Spanish), LOINC and DSM-5 diagnosis codes while the doctor writes a comment. No AI; the doctor confirms every code.
- **Prescriptions.** Issued by doctors, visible to the dispensing pharmacy; a corrected prescription is marked *Anulada* and the pharmacy is alerted.
- **Referrals.** A doctor refers a patient to another doctor with a note and an electronic signature (name, exequátur, date, "Firmado electrónicamente"); the receiving doctor is emailed and gets a PDF.
- **Dependents.** Patients and doctors create dependents under 18 inside a patient profile; a dependent can migrate to its own account at 18.
- **Access log.** Patients, doctors and pharmacies/labs can see who opened a record; patients can report misuse.
- **SEO landing pages.** Prerendered specialty pages and specialty × city pages, city guides, a sitemap and structured data. Only pages with real content are indexable.
- **Plans and billing.** Plan pricing, institution and auxiliar seats, and HandyPay/AZUL integrations exist in code but are switched off while the platform runs in free mode (`FREE_MODE`). See [docs/billing-handypay.md](docs/billing-handypay.md).

## Architecture

```
apps/web        React + Vite + TypeScript SPA, prerendered SEO pages
apps/api        Node + Express + TypeScript API, Prisma
apps/e2e        Playwright end-to-end and production smoke tests
packages/shared Shared types and business rules
```

Everything runs on **Cloudflare Workers** (free plan, `wrangler`):

| Environment | Web | API | URL |
|---|---|---|---|
| Production | `drd-web` | `drd-api` | www.doctoresrd.com, api.doctoresrd.com |
| Demo | `drd-web-demo` | `drd-api-demo` | demo.doctoresrd.com |

- **`drd-web`** serves the built SPA as static assets plus a Worker that applies headers, redirects, rewrites and the SEO/sitemap endpoints.
- **`drd-api`** runs the Express app inside a single SQLite-backed Durable Object per environment, with hourly background jobs driven by a Durable Object alarm.
- **Postgres (Neon)**, accessed with Prisma, is the primary datastore. The runtime uses the least-privilege `drd_app` role ([docs/db-access.md](docs/db-access.md)).
- **D1 and KV** (`ECF_DB`, `ECF_KV`) are bound to the API for the platform's e-CF module (index, metadata and signed XML in D1, PDFs in KV). The module is off by default (`DRD_ECF`).
- Clinical fields are encrypted at rest with AES-256-GCM ([docs/field-encryption.md](docs/field-encryption.md)).

Production does not deploy from GitHub; deploys are run from a checkout with `npm run cf:deploy[:demo] -w apps/api|apps/web`.

## Local development

Requirements: Node 22 (`.nvmrc`) and npm 9+.

```bash
cp .env.example apps/api/.env
cp .env.example apps/web/.env
npm install                 # also installs the git hooks (core.hooksPath=.githooks)

npm run dev:api             # API on http://localhost:3001
npm run dev:web             # web on http://localhost:5173
```

By default the API uses in-memory fake data (`USE_FAKE_DATA=true`), so no database is needed. For Postgres, set `DATABASE_URL` and run `npm run db:generate`, `npm run db:migrate` and `npm run db:seed`. Never commit secrets; `.env.example` lists the variables.

## Checks, hooks and CI

```bash
npm run check          # ESLint + Prettier + typecheck + API and web unit tests (~2 min)
npm run test:e2e       # Playwright flows against a built web and the in-memory API
npm run check:mobile   # no horizontal scroll at 360-1280 px
```

- A **pre-push hook** (`.githooks/pre-push`) runs `npm run check` on every `git push`. Use `--no-verify` only for documentation-only changes.
- **CI** (`ci.yml`) runs on every PR and push to `main`: lint, build, typecheck, unit tests (also under other time zones), Prisma migrations from zero, Playwright, and DB integration tests on Postgres 16. A **smoke** workflow checks production read-only twice a day.
- Do not use `[skip ci]` on code or CI changes; reserve it for docs-only changes.

Details: [docs/ci.md](docs/ci.md) and [TESTING.md](TESTING.md) (Spanish).

## Compliance and security

DoctoresRD serves only the Dominican Republic and is built around **Ley 172-13** on personal data protection: patient consent, reasonable security, and a way for patients to view and delete their data. **HIPAA does not apply.**

Related measures: encrypted clinical fields, an append-only audit trail, a record access log visible to patients, encrypted nightly backups ([docs/backups.md](docs/backups.md)), least-privilege database access, and an internal [security assessment](docs/security-assessment.md).

## Documentation

- [docs/ci.md](docs/ci.md): CI, workflows, running checks locally
- [docs/hosting-region.md](docs/hosting-region.md): hosting, data location and providers
- [TESTING.md](TESTING.md): tests in plain language (Spanish)
- [docs/billing-handypay.md](docs/billing-handypay.md): billing, prices, free mode
- [docs/field-encryption.md](docs/field-encryption.md), [docs/db-access.md](docs/db-access.md), [docs/backups.md](docs/backups.md): data security, migrations, backups
- [docs/auxiliares/](docs/auxiliares), [docs/facturacion/](docs/facturacion): staff accounts and e-CF billing guides
