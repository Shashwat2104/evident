/** Length of every embedding vector. Requested from the model with `outputDimensionality`. */
export const EMBED_DIM = 768;

/** The AI provider is not set up (missing key or model name). The message is safe to show to the app owner. */
export class ConfigError extends Error {}

/** Models used when the environment does not name one. A user's own key works with these, so no setup is needed. */
export const DEFAULT_EMBED_MODEL = "gemini-embedding-001";
export const DEFAULT_ANSWER_MODEL = "gemini-4-hydrogen";

/** A model name from the environment, or the default in code. */
export const modelFromEnv = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ConfigError(`${name} is not set`);
  return value;
}
