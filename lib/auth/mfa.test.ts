import { describe, expect, it } from "vitest";

import { mfaPath, mfaStatusFrom } from "./mfa";

describe("estado de MFA (obligatorio)", () => {
  it("AAL2 = verificado", () => {
    expect(mfaStatusFrom({ currentLevel: "aal2", nextLevel: "aal2" })).toBe("verified");
  });
  it("con factor pero sin código = challenge → /mfa", () => {
    const status = mfaStatusFrom({ currentLevel: "aal1", nextLevel: "aal2" });
    expect(status).toBe("challenge");
    expect(mfaPath(status as "challenge")).toBe("/mfa");
  });
  it("sin factor = enroll → /mfa/configurar", () => {
    const status = mfaStatusFrom({ currentLevel: "aal1", nextLevel: "aal1" });
    expect(status).toBe("enroll");
    expect(mfaPath(status as "enroll")).toBe("/mfa/configurar");
  });
  it("sin datos se trata como no verificado (falla cerrado)", () => {
    expect(mfaStatusFrom(null)).toBe("enroll");
  });
});
