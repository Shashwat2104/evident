# Evident

Private document intelligence. Upload PDFs, ask questions in plain language, and get answers with verified citations: document, version, page and the exact quoted passage. If the evidence is not enough, Evident says so and does not answer.

**Your documents never leave your browser to be stored.** They live in the browser's IndexedDB. The server keeps no data. See [Status and evidence](#status-and-evidence) for what is tested and what is not.

Live URL: _not deployed yet_.

[![Evident launch video (22 s, with sound). Select to play.](brag-output/brag.jpg)](brag-output/brag.mp4)

The video uses sample documents and placeholder text only. It was made with [brag](https://github.com/latent-spaces/brag) (brag-slim workflow). The music and sound effects are synthesised for this project, so no extra credit is needed.

## What it does

- Upload PDFs (up to 50 MB and 500 pages). Upload a new version of a document at any time.
- Ask a question. Press Enter to ask, Shift+Enter for a new line.
- Evident searches the **active** version of each of your documents and returns short statements. Each statement has citations: document, version, page, the exact quote, and a link that opens that version's PDF at that page.
- If the documents do not hold enough evidence, Evident abstains.
- Delete a document: the file, text, chunks and embeddings of every version are removed from the browser. "Delete all data" clears everything.

There are no accounts. Data belongs to the browser profile (see [Limitations](#limitations)).

## How it works

One Next.js app (App Router) on Vercel Hobby. No database, no file storage, no queue, no worker.

| Part | Where | Choice |
| --- | --- | --- |
| PDF text, chunking | browser | `unpdf` (text layer only), loaded when first needed |
| Storage | browser | IndexedDB: documents, files, chunks, embeddings |
| Search | browser | BM25 + cosine similarity, merged by reciprocal rank fusion |
| Embeddings | server route `/api/embed` | Gemini, 768 dimensions, one text per request |
| Answers | server route `/api/ask` | Gemini `generateContent`, JSON output |
| Citation check | server route `/api/ask` | code, not the model |
| UI | browser | Tailwind, restyled with the [unslop](https://github.com/heydamir/unslop) rules (CC BY 4.0, Damir Sokolovsky) |
| Tests | Vitest | `fake-indexeddb` for the browser store |

### The two server routes

Both are stateless. They keep and log nothing about your content, and they only apply size caps (200 KB per request) and a per-IP rate limit.

- `POST /api/embed` takes up to 16 texts and returns their embeddings.
- `POST /api/ask` takes a question and up to 10 passages that the browser already found. It asks the model, checks every citation, and returns the verified claims.

### Your own API key

When the project's shared Gemini quota is used up, or the server has no working key or model access (a missing `GEMINI_API_KEY`, or Google answering 401, 403 or 404), the app shows a panel and asks the user for their own Gemini API key. No error page and nothing else to set up: the models are defaults in code. The key is saved in this browser only (localStorage). The browser sends it in the `x-gemini-key` header of each AI request, and the server uses it for that one call. The server never stores or logs it, and never reuses it for another request. If the user's own key runs out, the app says that instead. "Your API key" in the sidebar adds or removes the key at any time. Processing that was waiting for quota continues as soon as a key is saved.

### Processing

Processing runs in the browser, so there is no 300 s limit. It extracts text, splits it into chunks (about 3,200 characters, 400 overlap, with a page map), and embeds the chunks in batches of 16. Each batch is saved. If you close the tab, the next visit continues from the last saved batch. A version becomes `ready` only after all its chunks and vectors are saved. If you delete a document while it is processing, the next step removes what it wrote. When the Gemini quota runs out, processing waits 60 s and retries.

### Search and abstention

The browser embeds the question, scores every chunk of every active version by cosine similarity and BM25, and merges the two rankings. If the best cosine score is below 0.55 **and** the best chunks cover less than 60% of the question's key words, the app abstains **without calling the answer model**. The 0.55 value is an untuned default.

### Citations are checked by code

The model must return statements with `{passage id, exact quote}`. `src/server/answer/verify.ts` keeps a citation only if the passage id was one of the passages sent and the quote appears in that passage (ignoring case, spacing and curly quotes). The page is computed from where the quote sits, not taken from the model. Statements without a valid citation are dropped. If nothing is left, the answer is an abstention.

This proves the quote exists in your document. It does not prove the model understood it correctly.

### Versions and deletion

- The active version is the newest version with status `ready`. A failed or unfinished new version never replaces a working one.
- A citation names its version and opens that version's file, so it keeps working after a newer version is uploaded.
- Deleting a document is one IndexedDB transaction across all stores, so it is all or nothing.

## Setup

Requirements: Node.js 22 or newer.

```bash
npm install
cp .env.example .env.local     # then fill in the values
npm run dev
```

### Environment variables

| Name | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | no | The project's shared Google AI Studio key. Server only. Without it, the app asks each user for their own key. |
| `GEMINI_EMBED_MODEL` | no | Embedding model. Default in code: `gemini-embedding-001`. (`gemini-embedding-2` needs a paid billing account.) |
| `GEMINI_ANSWER_MODEL` | no | Answer model. Default in code: `gemini-4-hydrogen`. |

The models have defaults in `src/server/ai/config.ts`, so a user's own API key is all that is needed to use the app.

Never commit real values. `.env*` is git-ignored except `.env.example`.

### Deploy to Vercel

1. Create a Vercel project from this repository.
2. Optionally add `GEMINI_API_KEY`. Without it, every user adds their own key in the app.
3. Deploy. No storage or database is needed.

### Checks

```bash
npm run typecheck
npm run lint
npx vitest run --maxWorkers=2
```

On some Windows machines the default Vitest worker count causes `spawn UNKNOWN` errors. This is an environment limit, not a test failure.

## Status and evidence

Last full run (local, fake model, `fake-indexeddb`): **10 test files, 121 tests, all passed**. Typecheck and lint were clean.

Safety rules were checked by breaking the code on purpose. With the quote check disabled, 5 tests fail. With the stored-file and vector deletion skipped, 2 tests fail. With the cleanup after "deleted while processing" skipped, 1 test fails.

| Requirement | Code | Evidence |
| --- | --- | --- |
| Upload limits and PDF check | `src/client/library.ts` | automated tests |
| Text extraction, chunking, page map | `src/server/processing/` (runs in the browser) | automated tests with generated PDFs |
| Resumable processing, quota wait | `src/client/library.ts` | automated tests |
| Search of the active version only | `src/client/search.ts` | automated tests |
| Citations verified, abstention | `src/server/answer/`, `src/app/api/ask` | automated tests, injection fixture |
| Versioning | `src/client/library.ts` | automated tests |
| Complete deletion | `src/client/library.ts` | automated tests scan every store |
| Server keeps no data, input limits | `src/app/api/`, `src/server/guard.ts` | automated tests (plus a static import check) |
| Works in a real browser on production Vercel | | **not verified yet** |
| Answer quality and threshold | | **not measured yet** |

### Not yet verified

- **The deployed app.** No public URL exists yet.
- **`next build`.** The production build did not finish on the development machine (out of memory). CI runs it on the next push.
- **PDF reading in a real browser.** Extraction is tested in Node with generated PDFs. Bundling and running `unpdf` in a browser has not been checked.
- **Gemini, end to end.** Checked live once with a script: one embedding (768 dimensions, `gemini-embedding-001`) and one JSON answer with an exact quote (`gemini-4-hydrogen`, `generateContent`). Not checked from the running app, and the model can answer 503 when busy (the server retries twice).
- **The evidence threshold** (0.55) and answer quality. An evaluation set is planned.
- **The Enter-to-ask key** and the new interface were not tried in a browser.

## Decisions and trade-offs

The decision record is `specs/001-evident-mvp/adrs/0002-browser-storage.md`. The constitution (v3.0.0) was amended to match. Parts of `spec.md`, `plan.md` and `tasks.md` still describe the earlier Vercel Blob design.

- **Browser storage, no accounts.** The owner does not want external storage. Cookies and session/local storage are too small for PDFs. SQL needs an external service. IndexedDB fits.
- **Search in the browser.** The server cannot read the data, so it cannot search it.
- **One embedding request per text.** The embedding model treats a list as one input (checked live).
- **`generateContent` for answers.** The interactions API keeps requests by default and failed live with the chosen model (`TypeError: unusable`).
- **Code-checked citations** over trusting the model. A fabricated quote is dropped.
- **Abstain before asking the model** when evidence is weak. This saves quota and avoids guessing.

## Limitations

- **Data lives in one browser.** Clearing site data deletes everything. There is no backup, no second device and no recovery. Two people who share one browser profile share the documents.
- **No accounts, no sign-in, no password reset.** The original requirement "register with email and password" was dropped by ADR 0002.
- **The server routes are open.** Anyone who has the URL can call `/api/embed` and `/api/ask` with your Gemini key. Size caps and per-IP rate limits (per server instance, so not shared) reduce abuse but do not prevent it. The browser-side limits (50 MB, 500 pages) cannot be enforced by the server.
- **Gemini free tier.** Free-tier terms allow Google to use submitted content to improve its products, and people may read it. This does not apply in the EEA, Switzerland and the United Kingdom. Each chunk's text is sent when it is indexed, and the matching passages are sent with each question. The app does not show this in its interface; it is documented here only. Deleting a document removes it from the browser, but cannot remove copies Google already received. Free-tier quotas are small, so large PDFs can take a long time.
- **The tab must stay open** while a document is processed. It resumes on the next visit. Large PDFs use the browser's main thread while text is extracted.
- **No OCR.** Scanned pages are detected and reported, but not read. Complex tables are not rebuilt. Table text is kept as rows, with cells separated by ` | `.
- **Two tabs** can process the same version at once and embed some batches twice. The result is still correct.
- **A user key passes through the server.** It travels over HTTPS in a request header and the server code does not store or log it (tested), but a user still has to trust this deployment with it. Use a key you can revoke.
- **Evidence threshold is a guess** until it is measured.

## Project rules and plans

`.specify/memory/constitution.md` holds the non-negotiable rules. `specs/001-evident-mvp/` holds the spec, plan, tasks and decision records.
