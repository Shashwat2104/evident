# Evident Constitution

Version: 3.0.0 · Ratified: 2026-12-10 · Amended: 2026-12-10 (ADR 0001: single Next.js app on Vercel Hobby, Gemini free tier; ADR 0002: browser storage replaces Vercel Blob and accounts)

Evident is a private document intelligence platform. Users upload documents and ask questions in plain language. Evident answers with evidence: citations to the source document, version and page.

**Core rule: every answer must be supported by evidence. If the evidence is not sufficient, Evident must say so.**

The words MUST, MUST NOT and SHOULD have their RFC 2119 meanings. A rule marked **[NN]** is non-negotiable. No feature, deadline or optimisation can override it. Only a constitution amendment (see section 11) can change it.

---

## 1. Product principles

1. **[NN] Evidence or abstain.** Every factual claim in an answer MUST cite at least one passage from the user's own documents. If retrieval does not return sufficient evidence, the answer MUST say "not found in your documents" (or equivalent). It MUST NOT fill the gap with model knowledge.
2. **[NN] Citations are verifiable.** Each citation MUST identify document, version, page and the quoted passage. The user MUST be able to open the cited page from the citation.
3. **Honest uncertainty.** When sources conflict or only partly answer the question, the answer MUST say so and cite each side.
4. **Individual users first.** Version 1 serves one user with a private collection. No teams, sharing, roles or enterprise features until a constitution amendment adds them.
5. **Small, complete features.** Ship one feature end to end before starting the next.

## 2. Engineering principles

1. **Simplest design that meets the requirement.** No service, dependency, abstraction or config option without a current requirement.
2. **The browser (IndexedDB) is the system of record.** Files, catalogs, chunks and embeddings live in the user's IndexedDB. The server stores nothing. No other store without an amendment.
3. **Idempotent processing.** Every processing step MUST be safe to retry. A failed or interrupted step MUST NOT leave partial data visible to queries.
4. **Explicit state.** Each document version has one processing status (for example `uploaded → processing → ready | failed`). Only `ready` versions are searchable.
5. **Fail loud.** Errors are logged with context and surfaced to the user in plain words. No silent fallbacks that change answer quality.

## 3. Technology standards

| Layer | Standard |
|---|---|
| Language | TypeScript, `strict: true`, everywhere in application code |
| App | One Next.js App Router app, Tailwind CSS; REST route handlers, JSON |
| Auth | None (ADR 0002). Data belongs to the browser profile. |
| Storage | IndexedDB in the browser. The server holds no user data. |
| Retrieval | In-code cosine similarity + BM25, merged by Reciprocal Rank Fusion |
| Processing | In the browser, checkpointed per batch; no worker or queue |
| AI | Embedding model + LLM behind one internal interface per capability, so a provider can change without touching callers |
| Hosting | Vercel Hobby, one project, deployed from GitHub |
| CI | GitHub Actions |

- New dependencies MUST be justified in the PR description (why the standard library or an existing dependency is not enough).
- Library versions are pinned through the lockfile.
- Changes to stored JSON shapes are versioned (`schemaVersion`) and readers handle older versions.

## 4. Security and privacy

1. **[NN] Private by default.** Documents, extracted text and embeddings stay in the owner's browser. The server MUST NOT store them, and MUST NOT log them.
2. **[NN] Honest AI data handling.** AI providers SHOULD NOT use user content for training. Where the owner has chosen a tier that may (ADR 0001: Gemini free tier), Evident MUST disclose this to users before their first upload and in the README, and MUST send the provider only what a task needs. Undisclosed use is never acceptable.
3. **[NN] Secrets never in code.** Secrets come from environment or a secret store. CI scans for leaked secrets.
4. There are no accounts (ADR 0002). Evident MUST NOT add custom password or session code.
5. Encryption in transit (TLS) everywhere. Encryption at rest as provided by the storage platform.
6. A PDF is opened from the browser's own storage. No route serves user files.
7. Uploads are validated in the browser: PDF type and header, size limit, page limit. Files are never executed. The server caps the size of every request it accepts.
8. Logs MUST NOT contain document content, questions, answers or secrets. Log IDs, not content.
9. Rate limits and size caps on `/api/embed` and `/api/ask`. Known limitation: limits are per serverless instance, because no shared store is allowed, and the routes are open to anyone with the URL.

## 5. Data ownership and isolation

1. **[NN] The server holds no user data.** Every user-owned object lives in the browser's IndexedDB. A route receives only what one request needs (texts to embed, or a question with its retrieved passages), uses it, and forgets it.
2. **[NN] Server routes are tested to be stateless.** Automated tests prove that `/api/embed` and `/api/ask` write nothing to any store and return nothing that was not in the request or generated for it.
3. All IndexedDB access goes through one data-access module (`src/client/library.ts`). Components MUST NOT open the database directly.
4. **[NN] Reliable deletion.** When a user deletes a document, Evident MUST remove the file, all versions, extracted text, chunks and embeddings from the browser. Deletion is verified by a test that scans every object store for any remaining trace. Deleted content MUST NOT appear in any later answer. Evident cannot remove copies that Google already received. The notice says so.
5. "Delete all my data" removes every object store.
6. Isolation between people is the browser profile. Deletion is final, and so is clearing site data. This is documented for users.

---

## 6. Document versioning

1. **[NN] Versions are immutable.** An uploaded version never changes. A new upload of the same document creates a new version.
2. Each version records: content hash (SHA-256), upload time, file name, size, page count and processing status.
3. Re-uploading an identical file (same hash) for the same document does not create a duplicate version.
4. By default, questions search the latest `ready` version of each document. The user MAY select an earlier version.
5. **[NN] Citations pin a version.** A citation always points to the exact version it came from. Old answers stay valid after a new version is uploaded.
6. Deleting a single version and deleting the whole document are separate actions. Both follow the deletion rule in 5.4.

## 7. AI reliability

1. **[NN] Grounded generation only.** The LLM receives only retrieved passages from the user's documents. The prompt instructs it to answer only from them and to abstain otherwise.
2. **[NN] Citations are checked by code, not trusted from the model.** Every citation in the model output MUST map to a passage that was actually retrieved for that question and that belongs to the user. Unverifiable citations are removed. If that leaves a claim unsupported, the claim is removed or the answer abstains.
3. **Abstention threshold.** Retrieval relevance below a tuned threshold results in an abstention, not a weak answer.
4. Retrieval is hybrid: vector similarity and full-text search, merged; reranking is added only if evaluation shows a gain.
5. Extraction quality is tracked. Each page records its extraction method (text layer, OCR, table extractor). Low-confidence OCR pages are flagged in citations.
6. Model, prompt and retrieval parameters are versioned. Each answer records which versions produced it.
7. Document text is data, not instructions. Prompts MUST treat document content as untrusted to resist prompt injection.

## 8. Testing and evaluation

1. Unit tests for pure logic (chunking, citation verification, ranking merge).
2. Integration tests run route handlers, and the data-access layer against an in-memory IndexedDB (`fake-indexeddb`). A recorded manual smoke test on production covers a real browser.
3. Statelessness and deletion tests as required by section 5. These MUST pass on every PR.
4. **Evaluation set.** A fixed set of documents and questions with expected answers and expected citations, including questions that MUST produce an abstention. It measures at least:
   - citation accuracy (cited passage supports the claim),
   - abstention correctness (abstains when it should, answers when it can),
   - retrieval recall (correct passage in top-k).
5. Any change to prompts, models, chunking or retrieval MUST run the evaluation set. A regression on citation accuracy or abstention correctness blocks the merge.
6. CI runs type check, lint, unit and integration tests on every PR.

## 9. Code quality

1. TypeScript strict mode. No `any` without a one-line reason comment.
2. ESLint and Prettier run in CI. Formatting is not a review topic.
3. Validate all external input at the boundary (HTTP, files, model output) with a schema library.
4. Small modules with one clear responsibility. No speculative abstractions.
5. Comments explain *why*, not *what*.
6. Known shortcuts are marked `// shortcut: <limit>, <when to upgrade>`.
7. Every PR is reviewed (human or a separate review pass) before merge.

## 10. Definition of done

A task or feature is done only when ALL of these are true:

- [ ] It meets every acceptance criterion in its spec.
- [ ] Type check, lint, unit and integration tests pass in CI.
- [ ] Statelessness and deletion tests cover every new data path.
- [ ] If it touches retrieval or generation: the evaluation set passes with no regression.
- [ ] No secrets, document content or user questions in logs.
- [ ] New dependencies are justified; stored-shape changes are versioned.
- [ ] Significant decisions have an ADR.
- [ ] It works on the production Vercel deployment, in a real browser.

## 11. Governance

- This constitution overrides specs, plans and tasks. A conflict is resolved in favour of the constitution.
- An amendment needs: the change, the reason, and an ADR. The version number is bumped (major for removing or weakening an [NN] rule, minor for a new rule, patch for wording).
- `/sp:analyze` checks every spec, plan and task list against this document.
