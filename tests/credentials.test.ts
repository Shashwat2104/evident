import { beforeEach, describe, expect, it } from "vitest";
import { registerUser, verifyLogin } from "@/server/auth/credentials";
import { rateLimit, resetRateLimits } from "@/server/rate-limit";
import { MemoryBlobStore } from "@/server/store/blob-memory";
import { setStore } from "@/server/store/blob";

let store: MemoryBlobStore;
beforeEach(() => {
  store = new MemoryBlobStore();
  setStore(store);
  resetRateLimits();
});

const PW = "a-long-enough-password";

describe("registration", () => {
  it("creates a user with a random id that is not derived from the email", async () => {
    const r = await registerUser({ email: "Ann@Example.com ", password: PW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.user.email).toBe("ann@example.com");
    expect(r.user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.user.id).not.toContain("ann");
  });

  it("stores only a hash of the password", async () => {
    await registerUser({ email: "ann@example.com", password: PW });
    const raw = new TextDecoder().decode((await store.get(store.keys()[0]))!.data);
    expect(raw).not.toContain(PW);
    expect(raw).toContain("scrypt$");
  });

  it("rejects bad input", async () => {
    for (const input of [
      { email: "not-an-email", password: PW },
      { email: "a@b.co", password: "short" },
      { email: "a@b.co", password: "x".repeat(129) },
      { email: "a@b.co" },
      null,
    ]) {
      expect(await registerUser(input)).toEqual({ ok: false, error: "invalid" });
    }
    expect(store.keys()).toHaveLength(0);
  });

  it("treats the same email in another case as taken", async () => {
    expect((await registerUser({ email: "ann@example.com", password: PW })).ok).toBe(true);
    expect(await registerUser({ email: "ANN@example.com", password: PW })).toEqual({ ok: false, error: "taken" });
  });

  it("lets exactly one of two simultaneous registrations win", async () => {
    const results = await Promise.all([
      registerUser({ email: "race@example.com", password: PW }),
      registerUser({ email: "race@example.com", password: PW + "2" }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error === "taken")).toHaveLength(1);
  });

  it("limits sign-ups per instance", async () => {
    // Fill the limiter directly: 30 real scrypt hashes would make this test slow.
    for (let i = 0; i < 30; i++) expect(rateLimit("register", 30, 60 * 60 * 1000)).toBe(true);
    expect(await registerUser({ email: "one-too-many@example.com", password: PW })).toEqual({
      ok: false,
      error: "rate_limited",
    });
    expect(store.keys()).toHaveLength(0);
  });
});

describe("sign-in", () => {
  it("returns the user for the right password, email case ignored", async () => {
    const reg = await registerUser({ email: "ann@example.com", password: PW });
    const user = await verifyLogin({ email: "ANN@example.com", password: PW });
    expect(user?.id).toBe(reg.ok ? reg.user.id : "x");
  });

  it("returns null for a wrong password, an unknown email and bad input", async () => {
    await registerUser({ email: "ann@example.com", password: PW });
    expect(await verifyLogin({ email: "ann@example.com", password: "wrong-password-1" })).toBeNull();
    expect(await verifyLogin({ email: "nobody@example.com", password: PW })).toBeNull();
    expect(await verifyLogin({ email: "", password: "" })).toBeNull();
    expect(await verifyLogin(undefined)).toBeNull();
  });

  it("locks an email out after 10 attempts, even with the right password", async () => {
    await registerUser({ email: "ann@example.com", password: PW });
    // Fill the limiter directly: 10 real scrypt hashes would make this test slow.
    for (let i = 0; i < 10; i++) expect(rateLimit("login:ann@example.com", 10, 15 * 60 * 1000)).toBe(true);
    expect(await verifyLogin({ email: "ann@example.com", password: PW })).toBeNull();
    // Control: without the lockout the same password works, so the limiter was the cause.
    resetRateLimits();
    expect(await verifyLogin({ email: "ann@example.com", password: PW })).not.toBeNull();
  });

  it("keeps two users separate", async () => {
    const a = await registerUser({ email: "a@example.com", password: PW });
    const b = await registerUser({ email: "b@example.com", password: PW + "b" });
    expect(a.ok && b.ok && a.user.id !== b.user.id).toBe(true);
    expect(await verifyLogin({ email: "a@example.com", password: PW + "b" })).toBeNull();
  });
});
