/** Length of every embedding vector. Requested from the model with `outputDimensionality`. */
export const EMBED_DIM = 768;

/** The AI provider is not set up (missing key or model name). The message is safe to show to the app owner. */
export class ConfigError extends Error {}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new ConfigError(`${name} is not set`);
  return value;
}
