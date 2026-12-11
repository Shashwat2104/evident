# ADR 0002: Browser storage (IndexedDB) replaces Vercel Blob and server accounts

Status: accepted by the product owner on 2026-12-10. Supersedes the storage and auth parts of ADR 0001.

## Decision

All user data lives in the user's browser, in IndexedDB: PDF files, document and version records, extracted chunks and embeddings. The server stores nothing. There are no accounts.

The server keeps two stateless routes:

- `POST /api/embed` takes a short list of texts and returns embeddings. It calls Gemini with the server key.
- `POST /api/ask` takes a question and up to 8 retrieved passages, calls the answer model, verifies the citations in code, and returns the verified claims.

The browser does extraction, chunking, search (BM25 + cosine, reciprocal rank fusion) and the evidence check.

## Why

The product owner does not want any external storage. Cookies and session/local storage are too small for PDFs. SQL needs an external service on Vercel Hobby. IndexedDB is the only browser store that fits files of 50 MB.

## Consequences

- No registration or sign-in. Email and password need a server-side store, which this decision removes. The original requirement "register with email and password" is dropped by this ADR.
- Isolation between people comes from the browser profile, not from server checks. Two people who share one browser profile share the documents.
- Data is lost if the user clears site data. There is no backup and no second device.
- The 50 MB and 500 page limits are enforced in the browser. The server cannot check them because it never sees the file. The server caps the size of each request it accepts.
- The server routes are open to anyone who has the URL, and they use the owner's Gemini key. Per-instance rate limits and size caps reduce abuse, but do not prevent it. This is a known limitation.
- Question text and the passages for that question go to Gemini (free tier terms apply, see ADR 0001). The disclosure notice stays.
- Deletion is complete and local: the browser removes the file, chunks and embeddings. Copies already sent to Google cannot be removed by Evident.
- Processing no longer has a 300 s limit, and needs no server checkpoint. A reload resumes from the last saved batch.

## Rejected

- Vercel Blob (previous design): external storage.
- SQL (Neon, Turso, Supabase): external storage.
- Cookies, `sessionStorage`, `localStorage`: far too small for PDFs.
