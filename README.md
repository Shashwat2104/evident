# Evident

Private document intelligence. Upload PDFs, ask questions in plain language, and get answers with verified citations: document, version, page and the exact quoted passage. If the evidence is not enough, Evident says so and does not answer.

**Status:** all features are implemented and tested against fakes. The production deploy, the live Gemini answer call and the real Vercel Blob store are **not yet verified**. See [Status and evidence](#status-and-evidence).

Live URL: _not deployed yet_.

## What it does

- Register and sign in with email and password. Each user sees only their own documents.
- Upload PDFs (up to 50 MB and 500 pages, checked on the server). Upload a new version of a document at any time.
- Ask a question. Evident searches the **active** version of each of your documents and returns short statements. Each statement has citations: document, version, page, the exact quote, and a link that opens the PDF at that page.
- If the documents do not hold enough evidence, Evident abstains.
- Delete a document. The file, extracted text, chunks and embeddings of every version are removed.

## How it works

One Next.js app (App Router) on Vercel Hobby. No database, queue, worker or cache service.

| Part | Choice |
| --- | --- |
| App and API | Next.js 16 route handlers and server actions |
| Auth | Auth.js v5 Credentials provider, JWT session, scrypt password hashes |
| Storage | Vercel Blob, **private** store, the only storage |
| PDF text | `unpdf` (text layer only) |
| Embeddings | Gemini (`GEMINI_EMBED_MODEL`), 768 dimensions |
| Answers | Gemini interactions API (`GEMINI_ANSWER_MODEL`), JSON output, `store: false` |
| Tests | Vitest, in-memory Blob fake with ETag behaviour |

### Storage layout

```
users/{sha256(email)}.json                 user record (created only if absent, so one email cannot register twice)
u/{ownerKey}/catalog.json                  documents and versions of one user
u/{ownerKey}/v/{versionId}/file.pdf        the PDF
u/{ownerKey}/v/{versionId}/work.json       processing checkpoint
u/{ownerKey}/v/{versionId}/chunks.json     text chunks with a page map
u/{ownerKey}/v/{versionId}/vectors.bin     embeddings (float32)
```

`ownerKey` is a random UUID, not derived from the email. Only `src/server/store/` builds paths, and it accepts only UUIDs. The catalog changes only through `updateCatalog`, which uses ETags and retries, so two requests cannot overwrite each other.

### Processing without a worker

Vercel Hobby has no background jobs. The browser drives processing: it calls `POST /api/versions/{id}/process` again and again. Each call does one bounded step (extract, then embed in batches) and saves a checkpoint (`work.json`). A version becomes `ready` only after `chunks.json` and `vectors.bin` are both written. If the request stops, the next call resumes. If the document was deleted meanwhile, the step removes what it wrote.

### Retrieval

BM25 (keywords) and cosine similarity (embeddings) over one pool of chunks from all active versions, merged with reciprocal rank fusion. If the best cosine score is below `MIN_SIMILARITY` and the best chunks cover less than 60% of the question's key words, the route abstains **without calling the answer model**.

### Citations are checked by code

The model must return statements with `{passage id, exact quote}`. `src/server/answer/verify.ts` keeps a citation only if the passage id was one of the retrieved passages and the quote appears in that passage (ignoring case, spacing and curly quotes). The page is computed from where the quote sits, not taken from the model. Statements without a valid citation are dropped. If nothing is left, the answer is an abstention.

This proves the quote exists in your document. It does not prove the model understood it correctly.

### Versions and deletion

- The active version is the newest version with status `ready`. A failed new version never replaces a working one.
- A citation names its version and links to that version's file, so it keeps working after a newer version is uploaded.
- Delete marks the document `deleting` first. This hides it from lists, search, answers and file access at once. Then every blob is removed, then the catalog entry. A delete that stops half way is finished on the next read of the document list.

## Setup

Requirements: Node.js 22 or newer.

```bash
npm install
cp .env.example .env.local     # then fill in the values
npm run dev
```

For a local run without a Blob store, set `EVIDENT_STORE=memory` in `.env.local`. Data is lost on restart. This mode is refused in production.

### Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `AUTH_SECRET` | yes | Signs sessions. Random value, for example `npx auth secret`. |
| `BLOB_READ_WRITE_TOKEN` | yes in production | Token of the **private** Blob store. Vercel sets it when the store is linked to the project. |
| `GEMINI_API_KEY` | yes | Google AI Studio key. Server only. |
| `GEMINI_EMBED_MODEL` | yes | Embedding model id, for example `gemini-embedding-2`. |
| `GEMINI_ANSWER_MODEL` | yes | Answer model id, for example `gemini-4-hydrogen`. |
| `EVIDENT_STORE` | no | `memory` for local runs only. |
| `MAX_UPLOAD_MB` | no | Default 50. |
| `MAX_PAGES` | no | Default 500. |
| `MIN_SIMILARITY` | no | Evidence threshold. Default 0.55. **Not tuned yet.** |

Never commit real values. `.env*` is git-ignored except `.env.example`.

### Deploy to Vercel

1. Create a Vercel project from this repository.
2. In Storage, create a Blob store with **private** access and link it to the project. This adds `BLOB_READ_WRITE_TOKEN`.
3. Add `AUTH_SECRET`, `GEMINI_API_KEY`, `GEMINI_EMBED_MODEL` and `GEMINI_ANSWER_MODEL`.
4. Deploy, then register two accounts and run the checks in the smoke list below.

### Checks

```bash
npm run typecheck
npm run lint
npx vitest run --maxWorkers=2
```

On some Windows machines the default Vitest worker count causes `spawn UNKNOWN` errors. This is an environment limit, not a test failure. Use `--maxWorkers=2`.

## Status and evidence

Last full run (local, fake model and fake Blob store): **19 test files, 154 tests, all passed**. Typecheck and lint were clean.

Safety rules were checked by breaking the code on purpose. With the quote check disabled, 5 tests fail. With the blob deletion skipped, 3 tests fail. With the `deleting` mark skipped, 1 test fails.

| Requirement | Code | Evidence |
| --- | --- | --- |
| Register and sign in, isolation between users | `src/auth.ts`, `src/server/auth/`, `src/server/store/` | automated tests (credentials, session, paths, catalog, API isolation) |
| Upload limits (50 MB, 500 pages) on the server | `src/app/api/uploads`, `src/app/api/documents`, `src/server/processing/extract.ts` | automated tests |
| Text extraction, chunking, page map | `src/server/processing/` | automated tests with generated PDFs |
| Resumable processing | `src/server/processing/steps.ts` | automated tests (crash, quota wait, delete during processing) |
| Search of the active version only | `src/server/retrieval/` | automated tests |
| Citations verified, abstention | `src/server/answer/`, `src/app/api/ask` | automated tests, injection fixture |
| Versioning | `src/server/store/catalog.ts` | automated tests |
| Complete deletion | `src/server/store/delete.ts` | automated tests |
| Works on production Vercel with real Blob and real Gemini | | **not verified yet** |
| Answer quality and threshold (`MIN_SIMILARITY`) | | **not measured yet** (planned: evaluation script) |

### Not yet verified

- The deployed app. No public URL exists yet.
- The Gemini answer model. One live call failed with HTTP 503 ("high demand"). The request shape reaches the server, but no real answer has been received. Embeddings work for a single text per request.
- Real Vercel Blob behaviour: the create-if-absent error and the private browser upload were checked only against types and the in-memory fake.

## Decisions and trade-offs

- **One app, no Express, no database.** The deploy target is Vercel Hobby only. Catalog and user records are JSON objects with ETag checks.
- **Browser-driven processing.** No worker exists, so processing needs the page to stay open. It resumes when the user returns.
- **Email and password with Auth.js v5.** Auth.js v5 is still a beta release. A custom password check is not needed, but password reset and email verification are not built.
- **One embedding request per text.** The embedding model treats a list as one input (checked live), so batches would return the wrong number of vectors.
- **`store: false` on every answer call.** The interactions API stores requests by default. Evident turns that off.
- **Code-checked citations over trusting the model.** A fabricated quote is dropped.
- **Abstain before asking the model** when evidence is weak. This saves quota and avoids guessing.

## Limitations

- **No OCR.** Scanned pages are detected and reported, but not read. Complex tables are not rebuilt. Table text is kept as rows, with cells separated by ` | `.
- **No password reset, no email verification, no teams, sharing, billing or admin tools.** These were out of scope.
- **Rate limits are per server instance.** On serverless hosting a determined user can exceed them. Upload and registration limits are a basic guard only.
- **Orphan files.** A browser upload that is never registered leaves a file in the user's private folder.
- **The page must stay open** while a document is processed.
- **Gemini free tier.** Free-tier terms allow Google to use submitted content to improve its products, and people may read it. This does not apply in the EEA, Switzerland and the United Kingdom. Evident shows a notice before the first upload. Deleting a document removes it from Evident, but cannot remove copies Google already holds. Free-tier quotas are small, so large PDFs can take a long time. Processing waits and retries when the quota is used up.
- **Evidence threshold is a guess** until it is measured.
- **Known audit finding.** `npm audit` reports a high-severity `zod` copy nested inside `@vercel/cli-config`, a dependency of `@vercel/blob`. The project's own `zod` is not affected. The suggested fix downgrades `@vercel/blob`, so it was not applied.
- **Passage text is sent to Google** for every question that passes the evidence check.

## Project rules and plans

`.specify/memory/constitution.md` holds the non-negotiable rules. `specs/001-evident-mvp/` holds the spec, plan, tasks and decision records.
