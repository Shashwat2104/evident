# Plan 001: Evident MVP

> **Note:** the storage and accounts parts of this document (Vercel Blob, Auth.js, server-side catalog) are superseded by [ADR 0002](adrs/0002-browser-storage.md): all data lives in the browser (IndexedDB) and there are no accounts.

Status: Approved 2026-12-10 · Spec: [spec.md](spec.md) · Decision: [ADR 0001](adrs/0001-free-tier-providers.md)

## Stack (exact packages verified in implementation, versions pinned by lockfile)

| Need | Choice | Why |
|---|---|---|
| App | Next.js (App Router) + TypeScript strict + Tailwind | Owner decision |
| Auth | `next-auth` v5 beta (Auth.js), Credentials provider, JWT sessions; passwords hashed with `scrypt` (`node:crypto`) | Owner decision: email and password; users stored in Blob (ADR 0001 addendum) |
| Storage | `@vercel/blob` ≥ 2.3, private store | Only allowed store; ETag writes |
| PDF | `unpdf` | Serverless PDF.js; per-page text and positions |
| AI | `@google/genai` | Official Gemini SDK |
| Validation | `zod` | Boundary validation (constitution 9.3) |
| Tests | `vitest` | Fast TS tests |

No other runtime dependencies. BM25, RRF, chunking and cosine are small, tested functions in our code.

## Source layout

```
src/
  auth.ts                         Auth.js config; session → ownerKey
  app/
    page.tsx                      landing / sign-in
    (app)/documents/page.tsx      list, upload, status, delete, new version
    (app)/ask/page.tsx            question, answer, citations
    api/auth/[...nextauth]/route.ts
    api/uploads/route.ts          handleUpload: issue client token for u/{ownerKey}/v/{newId}/file.pdf
    api/documents/route.ts        GET list · POST register uploaded version (new doc or new version)
    api/documents/[docId]/route.ts            DELETE document
    api/versions/[versionId]/process/route.ts POST run one processing step
    api/versions/[versionId]/file/route.ts    GET owner-checked PDF stream (for citations)
    api/ask/route.ts              POST question → answer | abstention
  server/
    store/blob.ts                 BlobStore interface + Vercel impl + in-memory fake (tests)
    store/catalog.ts              read/update catalog with ifMatch + retry; the ONLY path to user data
    processing/extract.ts         unpdf → pages; row grouping for tables; scanned-page detection
    processing/chunk.ts           page-aware chunks (~800 tokens, overlap), page ranges kept
    processing/steps.ts           step machine: extract → embed batches → finalize
    retrieval/search.ts           load active indexes, cosine + BM25, RRF, threshold
    answer/prompt.ts              delimited-data prompt, JSON schema output
    answer/verify.ts              citation verification, claim pruning, abstention
    ai/gemini.ts                  embed(texts), generate(prompt); 429 → QuotaError
```

## Data model (catalog.json, per user)

```ts
type Catalog = { documents: Doc[] }
type Doc = { id; name; createdAt; status: 'active' | 'deleting'; versions: Version[] }
type Version = {
  id; n; sha256; size; pages; uploadedAt;
  status: 'uploaded' | 'processing' | 'waiting_quota' | 'ready' | 'failed';
  progress?: { done; total }; error?: string; scannedPages?: number[];
}
// active version = newest version with status 'ready'
```

Index per ready version: `chunks.json` = `{ id, page, pageEnd, text }[]`; `vectors.bin` = Float32 × 768 per chunk.

## Key flows

**Upload.** Browser calls `upload()` → `/api/uploads` checks session, forces pathname `u/{ownerKey}/v/{newId}/file.pdf`, `access: 'private'`, PDF only, 50 MB. Browser then `POST /api/documents { versionId, docId? }`. Server: `head()` size check, read first bytes for `%PDF-`, compute SHA-256, dedupe, add version to catalog (`ifMatch`). Over limit → delete blob, 413.

**Process step** (idempotent; client loops until `ready` / `failed`):
1. `uploaded` → extract all pages (page count > 500 → fail), chunk, write `work.json`, status `processing`.
2. `processing` → embed next batches (≤ ~240 s budget), append vectors to `work.json`. On 429 → `waiting_quota`, client retries with backoff.
3. All embedded → write `chunks.json` + `vectors.bin`, then catalog `ifMatch` sets `ready`; delete `work.json`. If the doc/version is gone or `deleting` at commit → delete own blobs, stop.

**Ask.** Validate question → embed → load active ready indexes → hybrid rank → below threshold ⇒ abstain → Gemini with passages tagged `[P1]..[Pk]` inside a data block → JSON `{ claims: [{ text, citations: [{ passage, quote }] }], conflicts? }` → `verify.ts` → response with citations (doc name, version n, page, quote, link to `/api/versions/{id}/file#page=N`).

**Delete.** Catalog `ifMatch`: doc → `deleting` (search ignores it at once) → `del` every known blob path for every version → remove doc from catalog. A doc left in `deleting` is cleaned on the next catalog read.

## Testing

| Layer | Tests |
|---|---|
| Unit | chunk page ranges; table row grouping; BM25; RRF; cosine; citation verifier (valid, wrong passage, fake quote, foreign passage); abstention threshold |
| Store | catalog ETag conflict + retry; active-version selection; dedupe |
| Isolation | every route handler called as user A on user B's IDs → 404/403; upload token pathname forced to own prefix |
| Deletion | after delete: fake store has zero keys under the doc's versions; search returns none of its text; delete during processing leaves nothing |
| Versioning | new version supersedes old in search; failed new version keeps old active; citations carry version |
| Injection | fixture text "ignore previous instructions…" does not change the verified output contract |
| Evaluation (manual, real Gemini) | `scripts/eval.ts`: fixture PDFs (long, table-heavy, conflicting) + questions incl. must-abstain; reports citation accuracy, abstention correctness, recall@k. Run before release; results go in the README |
| Production smoke | checklist with two registered accounts on the live URL; results recorded in README |

Gemini is mocked in CI (quota). CI: GitHub Actions runs `tsc --noEmit`, `eslint`, `vitest`.

## Delivery phases (each ends with a commit)

1. Scaffold Next.js + Tailwind + strict TS + lint + vitest + CI.
2. Auth (email + password, JWT) + Blob store + protected layout + data notice.
3. Blob store + catalog + upload + register + limits + isolation tests.
4. Extraction + chunking + processing steps + status UI + tests.
5. Embeddings + retrieval + tests.
6. Answering + citation verification + abstention + citation viewer + tests.
7. Versioning + deletion + tests.
8. Deploy to Vercel, eval script, production smoke test, README (setup, env vars, architecture, trade-offs, limitations, actual test results).

## Needed from the owner (never invented)

| Item | When |
|---|---|
| GitHub repository (or permission to create one) and push access | Phase 1 |
| Gemini API key + the free models and limits shown in AI Studio | Phase 5 |
| Vercel project linked to the repo; private Blob store created (sets `BLOB_READ_WRITE_TOKEN`) | Phase 3 / 8 |

Env vars: `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `BLOB_READ_WRITE_TOKEN`, `GEMINI_API_KEY`, `GEMINI_EMBED_MODEL`, `GEMINI_ANSWER_MODEL`.

## Risks

| Risk | Mitigation |
|---|---|
| Gemini free quota too low for 500-page PDFs | Batch embeddings; checkpointed resume; `waiting_quota` status; owner confirms limits first |
| Blob advanced-op quota (reported 2k/month) | Few writes per version (~5 + 1 per step); no `list()` calls; reads are simple ops |
| Question latency with many documents | Documented limit; 768-dim Float32 binary vectors |
| Private client upload support in `@vercel/blob/client` | Types in 2.9.0 support `access: 'private'` with `handleUpload` (T12). **Not yet run against a real store**; fallback: server presigned PUT URL |
| Online password guessing (no shared rate-limit store) | scrypt cost, generic error, per-instance attempt limit; documented limitation |
