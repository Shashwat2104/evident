"use client";

import { useState } from "react";

type Citation = { docName: string; version: number; page: number; quote: string; url: string };
type Result = { answered: boolean; message?: string; claims: { text: string; citations: Citation[] }[] };

export function AskForm() {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error ?? "Could not answer. Try again.");
      else setResult(data);
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label htmlFor="question" className="font-medium">
          Your question
        </label>
        <textarea
          id="question"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={1000}
          rows={3}
          required
          className="rounded border border-foreground/30 bg-background p-2"
        />
        <button disabled={busy || question.trim().length < 3} className="self-start rounded bg-foreground px-4 py-2 text-background disabled:opacity-50">
          {busy ? "Searching…" : "Ask"}
        </button>
      </form>

      {error && <p role="alert" className="text-red-600">{error}</p>}

      {result && !result.answered && <p className="rounded border border-amber-500 p-4">{result.message}</p>}

      {result?.answered && (
        <ol className="flex flex-col gap-5">
          {result.claims.map((c, i) => (
            <li key={i} className="flex flex-col gap-2">
              <p>{c.text}</p>
              <ul className="flex flex-col gap-2 text-sm">
                {c.citations.map((x, j) => (
                  <li key={j} className="rounded border border-foreground/20 p-3">
                    <blockquote className="mb-1 italic">&ldquo;{x.quote}&rdquo;</blockquote>
                    <a href={x.url} target="_blank" rel="noopener" className="underline">
                      {x.docName} · version {x.version} · page {x.page}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
