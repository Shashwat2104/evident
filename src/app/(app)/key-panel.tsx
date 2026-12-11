"use client";

import { ExternalLink, KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { KEY_EVENT, clearUserKey, getUserKey, looksLikeKey, setUserKey } from "@/client/user-key";

/**
 * Lets the user use their own Gemini API key.
 * `quota` = an AI call just failed because the quota is used up. If a key is already saved, it is the user's own key that ran out.
 * `needsKey` = the server has no working AI key, so the user's own key is the way to continue.
 */
export function KeyPanel({ quota = false, needsKey = false }: { quota?: boolean; needsKey?: boolean }) {
  const [saved, setSaved] = useState<boolean | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The key lives in this browser only, so it is read after the page loads.
    const sync = () => setSaved(getUserKey() !== null);
    sync();
    window.addEventListener(KEY_EVENT, sync);
    return () => window.removeEventListener(KEY_EVENT, sync);
  }, []);

  function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!looksLikeKey(value)) return setError("That does not look like a Gemini API key.");
    setUserKey(value);
    setValue("");
    setError(null);
  }

  if (saved === null) return null;
  const ownKeyExhausted = quota && saved;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-card p-5" aria-label="Your Gemini API key">
      <h2 className="flex items-center gap-2 text-base font-medium">
        <KeyRound size={16} strokeWidth={1.5} aria-hidden />
        {saved ? "Using your own API key" : "Add your own API key"}
      </h2>

      {needsKey && !saved && (
        <p className="text-ink-2">
          This app has no working AI key right now. Please add your own Gemini API key to continue. Nothing else needs to be set up.
        </p>
      )}
      {quota && !saved && (
        <p className="text-ink-2">
          The project&apos;s AI quota has been used up. That is why we are asking: please provide your own Gemini API key to continue.
        </p>
      )}
      {ownKeyExhausted && <p className="text-ink-2">The quota of your own API key is used up for now. Try again later, or use a different key.</p>}
      {!quota && !needsKey && !saved && <p className="text-ink-2">Use your own Gemini API key instead of the project&apos;s shared one.</p>}

      <p className="text-sm text-ink-3">
        The key is stored only in this browser. It is sent to this app&apos;s server with each request so the server can call Gemini for you.
        The server does not save or log it. Gemini&apos;s terms for your key apply.
      </p>

      {saved && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-2">A key is saved in this browser.</span>
          <button className="btn btn-sm" onClick={clearUserKey}>
            Remove key
          </button>
        </div>
      )}

      {(!saved || ownKeyExhausted) && (
        <form onSubmit={onSave} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="gemini-key" className="sr-only">
            Gemini API key
          </label>
          <input
            id="gemini-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="field sm:flex-1"
            placeholder="Paste your Gemini API key"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <button className="btn btn-primary" disabled={value.trim().length === 0}>
            {saved ? "Replace key" : "Save key"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}

      <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" className="link flex items-center gap-1 self-start text-sm">
        Get a free key from Google AI Studio
        <ExternalLink size={16} strokeWidth={1.5} aria-hidden />
      </a>
    </section>
  );
}
