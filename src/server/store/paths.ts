import { z } from "zod";

// The only place that builds user-data paths (besides users.ts for the separate `users/` namespace).
// Every id is checked to be a UUID first, so no request value can add `/`, `..` or another owner's prefix.
const uuid = z.uuid();
export const isId = (s: unknown): s is string => uuid.safeParse(s).success;

function id(s: string): string {
  if (!isId(s)) throw new Error("Invalid id");
  return s.toLowerCase();
}

export const catalogPath = (owner: string) => `u/${id(owner)}/catalog.json`;
export const versionDir = (owner: string, version: string) => `u/${id(owner)}/v/${id(version)}/`;
export const filePath = (owner: string, version: string) => `${versionDir(owner, version)}file.pdf`;
export const workPath = (owner: string, version: string) => `${versionDir(owner, version)}work.json`;
export const chunksPath = (owner: string, version: string) => `${versionDir(owner, version)}chunks.json`;
export const vectorsPath = (owner: string, version: string) => `${versionDir(owner, version)}vectors.bin`;

/** Every blob a version can own. Used by deletion. */
export const versionPaths = (owner: string, version: string) => [
  filePath(owner, version),
  workPath(owner, version),
  chunksPath(owner, version),
  vectorsPath(owner, version),
];

/** If `pathname` is exactly `u/{owner}/v/{versionId}/file.pdf`, return the versionId. Otherwise null. */
export function parseUploadPath(owner: string, pathname: string): string | null {
  const m = /^u\/([0-9a-f-]{36})\/v\/([0-9a-f-]{36})\/file\.pdf$/.exec(pathname);
  if (!m || !isId(owner) || m[1] !== owner.toLowerCase() || !isId(m[2])) return null;
  return m[2];
}
