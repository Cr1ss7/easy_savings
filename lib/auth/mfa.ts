/**
 * Estado de MFA de una sesión válida (módulo puro, usable desde el proxy).
 * MFA es OBLIGATORIO:
 *  - "verified":  sesión AAL2 (contraseña + código). Acceso completo.
 *  - "challenge": tiene MFA configurado pero falta el código → /mfa
 *  - "enroll":    aún no configuró MFA → /mfa/configurar
 */
export type MfaStatus = "verified" | "challenge" | "enroll";

export const MFA_CHALLENGE_PATH = "/mfa";
export const MFA_ENROLL_PATH = "/mfa/configurar";

export function mfaStatusFrom(
  aal: { currentLevel: string | null; nextLevel: string | null } | null | undefined,
): MfaStatus {
  if (aal?.currentLevel === "aal2") return "verified";
  if (aal?.nextLevel === "aal2") return "challenge";
  return "enroll";
}

export function mfaPath(status: Exclude<MfaStatus, "verified">): string {
  return status === "challenge" ? MFA_CHALLENGE_PATH : MFA_ENROLL_PATH;
}
