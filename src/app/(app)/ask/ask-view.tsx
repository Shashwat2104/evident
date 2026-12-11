"use client";

import { ArrowUpRight, Info } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ask, openPdf, type Answer } from "@/client/api";
import { activeVersion, listDocs } from "@/client/library";
import { NeedsKeyError, QuotaError } from "@/server/ai/errors";
import { KeyPanel } from "../key-panel";

export function AskView() {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [searchable, setSearchable] = useState<boolean | null>(null);

  useEffect(() => {
    listDocs().then((docs) => setSearchable(docs.some((d) => activeVersion(d))));
  }, []);

  async function onSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy || question.trim().length < 3 || searchable === false) return;
    setBusy(true);
    setError(null);
    setQuota(false);
    setNeedsKey(false);
    setAnswer(null);
    try {
      setAnswer(await ask(question.trim()));
    } catch (err) {
      if (err instanceof QuotaError) setQuota(true);
      if (err instanceof NeedsKeyError) setNeedsKey(true);
      else setError(err instanceof Error ? err.message : "Could not answer. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onOpen(versionId: string, page: number) {
    if (!(await openPdf(versionId, page))) setError("This file is no longer stored in this browser.");
  }

  return (
    <main className="mx-auto w-full max-w-4xl px-8 py-10">
      <h1 className="mb-8 font-serif text-3xl leading-tight font-medium">Ask</h1>

      {searchable === false && (
        <p className="mb-6 rounded-lg border border-line bg-card px-4 py-3 text-ink-2">
          No document is ready to search yet. <Link href="/documents" className="link">Go to documents</Link>
        </p>
      )}

      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <label htmlFor="question" className="text-sm text-ink-2">
          Your question
        </label>
        <textarea id="question" className="field" rows={3} maxLength={1000} required value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            // Enter asks; Shift+Enter adds a new line. isComposing keeps IME input (e.g. Japanese) working.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void onSubmit(e);
          }}
        />
        <button className="btn btn-primary self-start" disabled={busy || question.trim().length < 3 || searchable === false}>
          {busy ? "Searching" : "Ask"}
        </button>
      </form>

      {error && (
        <p role="alert" className="mt-6 text-danger">
          {error}
        </p>
      )}

      {(quota || needsKey) && (
        <div className="mt-6">
          <KeyPanel quota={quota} needsKey={needsKey} />
        </div>
      )}

      {answer && !answer.answered && (
        <div className="mt-8 flex items-start gap-3 rounded-xl border border-line bg-card p-5 text-ink-2">
          <Info size={16} strokeWidth={1.5} className="mt-1 shrink-0" aria-hidden />
          <div>
            <p className="font-medium text-ink">Not found in your documents</p>
            <p>{answer.message}</p>
          </div>
        </div>
      )}

      {answer?.answered && (
        <ol className="mt-10 flex flex-col gap-10">
          {answer.claims.map((c, i) => (
            <li key={i} className="flex flex-col gap-4">
              <p className="text-lg leading-7">{c.text}</p>
              <ul className="flex flex-col gap-3">
                {c.citations.map((x, j) => (
                  <li key={j} className="grid grid-cols-[3.5rem_1fr] gap-4 rounded-xl border border-line bg-card p-4">
                    <span className="pt-0.5 font-mono text-sm text-ink-3">p. {x.page}</span>
                    <div className="flex flex-col gap-2">
                      <blockquote className="text-ink-2">&ldquo;{x.quote}&rdquo;</blockquote>
                      <button className="link flex items-center gap-1 self-start text-sm" onClick={() => onOpen(x.versionId, x.page)}>
                        {x.docName} · version {x.version}
                        <ArrowUpRight size={16} strokeWidth={1.5} aria-hidden />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
