import { hash, verify } from '@node-rs/argon2';
import type { Algorithm } from '@node-rs/argon2';

/**
 * Argon2id with the OWASP Password Storage Cheat Sheet minimum (m=19 MiB, t=2, p=1).
 * Chosen to stay fast enough on a Raspberry Pi (ADR-003).
 */
const ARGON2ID = 2 as Algorithm; // Algorithm.Argon2id (const enum; not importable at runtime)

export const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword({
  hash: hashed,
  password,
}: {
  hash: string;
  password: string;
}) {
  try {
    return await verify(hashed, password);
  } catch {
    return false;
  }
}
