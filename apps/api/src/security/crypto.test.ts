import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, maskSecret } from './crypto.js';

const key = Buffer.alloc(32, 3).toString('base64');

describe('secret encryption (AES-256-GCM)', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const a = encryptSecret('sk-test-123', key);
    const b = encryptSecret('sk-test-123', key);
    expect(a).not.toBe(b);
    expect(a.startsWith('v1:')).toBe(true);
    expect(decryptSecret(a, key)).toBe('sk-test-123');
  });

  it('detects tampering', () => {
    const parts = encryptSecret('secret', key).split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => decryptSecret(parts.join(':'), key)).toThrow();
  });

  it('masks secrets for display', () => {
    expect(maskSecret('AIzaSyExample1234')).toBe('••••1234');
  });
});
