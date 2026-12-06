import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Single-use secrets for account links (activation, password reset, set-password).
 * The raw token — 32 random bytes, base64url — exists only in the
 * email link; the database keeps its SHA-256 hash, so a database reader can
 * not use a pending link.
 */
export function newToken(): { raw: string; hash: string } {
  const raw = randomBytes(32).toString('base64url');
  return { raw, hash: hashToken(raw) };
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/** Constant-time comparison of two hex hashes. */
export function sameHash(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** An unusable password for an account that has not been activated (nobody knows it, it is never sent). */
export function unusablePassword(): string {
  return randomBytes(48).toString('base64url');
}

export const addHours = (d: Date, h: number): Date => new Date(d.getTime() + h * 3_600_000);
export const addMinutes = (d: Date, m: number): Date => new Date(d.getTime() + m * 60_000);
