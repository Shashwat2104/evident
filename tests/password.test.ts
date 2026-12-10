import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/server/auth/password";

describe("password hashing", () => {
  it("verifies the right password and rejects a wrong one", async () => {
    const h = await hashPassword("correct horse battery");
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("correct horse batterY", h)).toBe(false);
  });

  it("never stores the plain password and salts every hash", async () => {
    const a = await hashPassword("same-password-1");
    const b = await hashPassword("same-password-1");
    expect(a).not.toContain("same-password-1");
    expect(a).not.toBe(b);
  });

  it("rejects malformed or tampered records without throwing", async () => {
    for (const bad of ["", "plain", "scrypt$x$y$z$a$b", "scrypt$99999999$8$3$AAAA$AAAAAAAAAAAAAAAAAAAAAA==", "bcrypt$1$2$3$a$b"]) {
      expect(await verifyPassword("anything", bad)).toBe(false);
    }
  });
});
