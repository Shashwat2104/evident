import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// OWASP scrypt parameters (N=2^15, r=8, p=3). Stored in the hash string so they can be raised later.
const N = 2 ** 15;
const R = 8;
const P = 3;
const KEYLEN = 32;
const MAX_N = 2 ** 17; // refuse absurd parameters from a corrupted record

function derive(password: string, salt: Buffer, n: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keylen, { N: n, r, p, maxmem: 256 * n * r }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEYLEN);
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, key] = stored.split("$");
  if (alg !== "scrypt" || !salt || !key) return false;
  const nn = Number(n);
  const rr = Number(r);
  const pp = Number(p);
  if (![nn, rr, pp].every(Number.isInteger) || nn < 2 || nn > MAX_N || rr < 1 || pp < 1) return false;
  const expected = Buffer.from(key, "base64");
  if (expected.length < 16) return false;
  const actual = await derive(password, Buffer.from(salt, "base64"), nn, rr, pp, expected.length);
  return timingSafeEqual(actual, expected);
}

let dummy: Promise<string> | undefined;

/** Verify against a throwaway hash so an unknown email costs about the same as a wrong password. */
export async function verifyDummy(password: string): Promise<void> {
  dummy ??= hashPassword("not-a-real-password");
  await verifyPassword(password, await dummy);
}
