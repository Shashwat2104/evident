# ADR 0001: Single Next.js app on Vercel Hobby, Vercel Blob as the only store, Gemini free tier

Status: Accepted 2026-12-10 (constitution amended to 2.0.0) · Date: 2026-12-10

## Context

The project owner set these constraints: one Next.js app, deployed as one Vercel Hobby project; no external database, no Redis, no queue, no worker, no external file storage; Vercel Blob only for persistent storage; Gemini free API; Google sign-in acceptable.

## Facts verified (2026-12-10)

| Fact | Source |
|---|---|
| Vercel Blob supports **private** stores (`access: 'private'`), GA; reads need auth; requires `@vercel/blob` ≥ 2.3 | Vercel changelog and docs |
| Private Blob reads are read-after-write consistent; `get(..., { useCache: false })` reads the latest | Vercel changelog, 2026-07-14 |
| `put` supports `ifMatch` (ETag) for optimistic concurrency; mismatch throws `BlobPreconditionFailedError` | `@vercel/storage` source |
| Client uploads go directly to Blob (bypass function body limit); token constraints: `maximumSizeInBytes`, `allowedContentTypes`, `validUntil` | `@vercel/storage` docs |
| `maximumSizeInBytes` is enforced client-side only for multipart, so the server must re-check size with `head()` | `@vercel/storage` source |
| Hobby functions (fluid compute): max duration 300 s, 2 GB memory | Vercel limits page (via third-party summaries) |
| Hobby Blob monthly quota reported as 1 GB storage, 10k simple ops, 2k advanced ops; over quota = feature blocked until the 30-day reset | third-party, **unverified** against Vercel's own page |
| Next.js `after()` is best-effort, not retried | Next.js docs |
| Gemini unpaid tier: content may be used to improve products and human-reviewed; not for EEA/CH/UK users | Gemini API Additional Terms |
| Gemini free quotas are per project and only authoritative in Google AI Studio | multiple sources disagree; **owner must check AI Studio** |
| `@google/genai` `embedContent` takes many texts per call; `outputDimensionality` is configurable | SDK docs |
| Auth.js (NextAuth v5) supports Google with JWT sessions and no database | authjs.dev |
| `unpdf` extracts per-page text and positioned text items (x, y) in serverless Node | unpdf docs |

## Decision

1. **App:** one Next.js App Router app; route handlers replace the Express API. All user-data access goes through `src/server/store/` (the "core" layer as a folder, not a package).
2. **Auth:** Auth.js with Google, JWT session strategy, no database. `ownerKey = sha256("google:" + sub)`.
3. **Storage:** one private Vercel Blob store. Layout:
   - `u/{ownerKey}/catalog.json`: documents, versions, statuses, active version. Updated only with `ifMatch`.
   - `u/{ownerKey}/v/{versionId}/file.pdf`: original upload (immutable).
   - `u/{ownerKey}/v/{versionId}/work.json`: processing checkpoint (deleted when ready).
   - `u/{ownerKey}/v/{versionId}/chunks.json` + `vectors.bin`: final index (immutable, written before the catalog marks `ready`).
4. **Processing without a worker:** the browser drives processing by calling `POST /api/versions/{id}/process` repeatedly. Each call does a bounded step (extract, or embed a batch) within ~240 s, saves a checkpoint and returns progress. Every step is idempotent. Only the final step, through a conditional catalog write, marks the version `ready`.
5. **Retrieval:** per question, load the active ready versions' indexes; cosine similarity + in-code BM25, merged with Reciprocal Rank Fusion; top-k to Gemini.
6. **AI:** Gemini free tier, one module each for embeddings and generation. Model IDs are set by env vars, chosen from what the owner's AI Studio shows as free.

## Rejected options

- Postgres/pgvector (Neon, Supabase): excluded by owner.
- Background queue or worker, Vercel Cron (Hobby: daily only), `after()` chains: excluded or not reliable.
- Local embeddings (transformers.js): avoids quota but adds a large native dependency and bundle risk; Gemini embeddings chosen for simplicity.

## Consequences and limits

- Processing needs the uploader's tab open; it resumes later from the checkpoint.
- Question latency grows with the number and size of documents (loads indexes per question).
- Free quotas (Blob operations, Gemini) cap total use; the app reports quota errors clearly.
- Per-instance rate limiting only.

## Constitution amendment proposed (1.0.0 → 2.0.0)

| Rule | Change |
|---|---|
| 2.2 | "PostgreSQL is the system of record" → "Private Vercel Blob is the system of record; mutable state changes only by conditional (ETag) writes." |
| 2.3 | "background job" → "processing step"; same idempotency rule |
| 3 | Table: Next.js route handlers; Vercel Blob (private); Auth.js Google; Vercel deploy; no Docker |
| 4.2 **[NN]** | Weakened: Gemini free tier allowed **with** clear disclosure to users before first upload and in README; send the provider only what a task needs |
| 4.6 | File access through an owner-checked route (or short-lived presigned URL) |
| 4.9 | Rate limits are per instance (known limitation) |
| 5.1 **[NN]** | "row carries `owner_id`" → "every stored object lives under `u/{ownerKey}/`; every access derives `ownerKey` from the session only" (intent unchanged) |
| 5.3 | RLS not applicable; isolation enforced in `src/server/store/` |
| 5.6 | Blob has no backups; deletion is final |
| 8.2 | Integration tests use an in-memory Blob fake with ETag semantics + a recorded manual smoke test on production |
| 10 | "Docker Compose" → "works on the production Vercel deployment" |

## Addendum 2026-12-10: email and password sign-in (replaces Google OAuth)

The owner chose email and password. Decisions:

- Users are stored in the same private Blob store at `users/{sha256(normalised email)}.json` with `{ id, email, passwordHash, createdAt }`. Registration uses create-if-absent (`allowOverwrite: false`), so two registrations of one email cannot both succeed.
- `id` is random (UUID) and is the `ownerKey` used in `u/{ownerKey}/…`. It is never derived from the email.
- Passwords are hashed with `scrypt` from `node:crypto` (OWASP parameters N=2^15, r=8, p=3, random 16-byte salt, constant-time compare). This is a standard primitive, so constitution 4.4 holds (no custom crypto).
- Auth.js Credentials provider with JWT sessions. Sign-in errors are generic. A dummy hash is verified when the email is unknown, to reduce timing differences.
- Attempts are limited per serverless instance (known limitation).
- Not in v1: password reset, email verification, account deletion UI.
- The `users/` path is a separate namespace from `u/`. Only `server/store/` modules build either path.
