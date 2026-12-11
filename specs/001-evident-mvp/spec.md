# Spec 001: Evident MVP

> **Note:** the storage and accounts parts of this document (Vercel Blob, Auth.js, server-side catalog) are superseded by [ADR 0002](adrs/0002-browser-storage.md): all data lives in the browser (IndexedDB) and there are no accounts.

Status: Approved 2026-12-10 · Date: 2026-12-10 · Constitution: 2.0.0

## Summary

A signed-in user uploads PDFs, asks questions in plain language, and gets answers built only from their own documents. Every claim carries a citation (document, version, page, quoted passage) that code has verified. If the evidence is not sufficient, Evident abstains. Users can upload new versions and delete documents completely.

## Users

Individuals with a private collection of PDFs (contracts, policies, reports). One user, one private collection. No sharing, no teams.

## User stories and acceptance criteria

### US1 Sign in
- AC1.1 A visitor registers with email and password (password 10–128 characters) and signs in. Without a session, every page except the landing, sign-in and register pages redirects to sign-in, and every API route returns 401.
- AC1.2 A user can sign out.
- AC1.3 Before the first upload, the app shows the AI data-handling notice (ADR 0001).

### US2 Upload and processing
- AC2.1 The user uploads a PDF of at most 50 MB and 500 pages. The server enforces both limits. A file over a limit is rejected with a clear message, and its stored blob is deleted.
- AC2.2 Non-PDF files are rejected (content type and `%PDF-` header check).
- AC2.3 The document list shows each version's status: `uploaded`, `processing (n/m pages)`, `ready`, `failed (reason)`.
- AC2.4 Text is extracted per page. Every chunk records its page range.
- AC2.5 On table-like pages, cells that share a row stay together on one line, separated by ` | `, so a row's values remain in one chunk.
- AC2.6 Pages with no text layer are counted and shown as "scanned page, not searchable". A PDF with no text on any page fails with the message "Scanned PDFs are not supported in this version."
- AC2.7 Processing that is interrupted (tab closed, timeout, quota error) resumes from its last checkpoint. It never makes partial data searchable.
- AC2.8 Password-protected or corrupt PDFs fail with a clear reason.

### US3 Question answering
- AC3.1 The user types a question and gets either an answer or an abstention.
- AC3.2 Every claim in an answer shows at least one citation: document name, version number, page, quoted passage.
- AC3.3 Code verifies every citation: the cited passage was retrieved for this question, belongs to this user, and contains the quoted text. A citation that fails is removed. A claim left without citations is removed. If no claims remain, the result is an abstention.
- AC3.4 If retrieval finds no passage above the relevance threshold, Evident abstains without calling the LLM.
- AC3.5 When passages disagree, the answer says so and cites each side.
- AC3.6 Clicking a citation opens the cited PDF version at the cited page.
- AC3.7 Document text is passed to the LLM as delimited data. Instructions inside documents are not followed (tested with an injection fixture).
- AC3.8 If the Gemini quota is exhausted, the user sees "AI quota reached, try again later". No partial answer is shown.

### US4 Versioning
- AC4.1 The user uploads a new version of an existing document. It gets the next version number. The old version is kept.
- AC4.2 Searches use only the **active** version: the newest version in `ready` status. While a new version is processing or after it fails, the previous ready version stays active.
- AC4.3 Uploading a file whose SHA-256 equals an existing version of the same document creates no new version.
- AC4.4 Every citation names the exact version it came from.

### US5 Deletion
- AC5.1 The user deletes a document. Its PDF blobs, extracted text, chunks and embeddings for all versions are removed.
- AC5.2 The document disappears from search immediately, before the blob cleanup finishes.
- AC5.3 A deletion during processing does not leave chunks behind or bring the document back.
- AC5.4 An automated test confirms that no stored object remains under the document's path and that search returns none of its content.

### US6 Isolation
- AC6.1 User A cannot list, read, search, cite, open or delete user B's documents through any route. A guessed document ID returns 404.
- AC6.2 An upload token only permits writes under the requesting user's own path.
- AC6.3 Automated tests cover every route with two users.

## Edge cases

| Case | Expected behaviour |
|---|---|
| Scanned PDF (no text layer) | Fails with a clear message; mixed PDFs index text pages and flag scanned pages |
| Encrypted or corrupt PDF | `failed` with reason |
| File > 50 MB or > 500 pages | Rejected; blob deleted |
| Duplicate upload of same version | No new version (hash match) |
| New version fails processing | Previous ready version stays active |
| Delete while processing | Processing stops at its next checkpoint and leaves no data |
| Two tabs edit the catalog at once | Conditional write (ETag) and retry; no lost update |
| Gemini 429 / daily quota | Processing pauses with status "waiting for AI quota"; questions show a clear error |
| Prompt injection in a document | Treated as text; answer still follows the rules |
| Question about content not in documents | Abstention |
| Conflicting passages | Answer names the conflict and cites each side |

## Success criteria (Definition of done for this spec)

1. A reviewer opens the public Vercel URL, registers with email and password, and signs in.
2. A reviewer uploads a long PDF (≥ 100 pages) and a table-heavy PDF. Both reach `ready`.
3. Questions return answers whose citations open the correct page; an unanswerable question abstains.
4. A second account sees none of the first account's documents (manual check recorded, plus automated tests).
5. After a new version is uploaded, answers cite only the new version.
6. After deletion, the document's content cannot be found by search or opened.
7. CI (type check, lint, tests) passes; actual test output is in the README.

## Out of scope (v1)

OCR, full table reconstruction, non-PDF formats, choosing an earlier version for search, answer history, account deletion UI, sharing, teams, billing, admin dashboards, analytics.

## Known limitations (must appear in README)

- Gemini free tier: content may be used by Google to improve products and may be read by human reviewers (does not apply to users in the EEA, Switzerland and UK). Do not upload confidential documents.
- Processing runs only while the uploader's browser tab is open (no background worker allowed). It resumes when the user returns.
- Search loads each active document's index per question. Designed for tens of documents per user, not thousands.
- Vercel Hobby and Gemini free quotas cap total usage; when exhausted, features pause until the quota resets.
- Rate limiting is per serverless instance only (no shared store allowed). This includes sign-in attempts.
- There is no password reset and no email verification in v1. A forgotten password cannot be recovered. Registration reveals whether an email is already registered.
