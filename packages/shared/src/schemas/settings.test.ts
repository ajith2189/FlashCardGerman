import { describe, expect, it } from 'vitest';
import { defaultUserSettings, updateUserSettingsSchema } from './settings.js';
import { registerWithInviteSchema } from './auth.js';

describe('user settings', () => {
  it('defaults swipe left = hard and right = easy (owner requirement)', () => {
    expect(defaultUserSettings.swipeLeft).toBe('hard');
    expect(defaultUserSettings.swipeRight).toBe('easy');
  });

  it('defaults desired retention to 0.9 and day start to 04:00', () => {
    expect(defaultUserSettings.desiredRetention).toBe(0.9);
    expect(defaultUserSettings.dayStartHour).toBe(4);
  });

  it('a partial update contains only the given fields (defaults must not overwrite saved settings)', () => {
    expect(updateUserSettingsSchema.parse({ theme: 'dark' })).toEqual({ theme: 'dark' });
    expect(updateUserSettingsSchema.parse({})).toEqual({});
  });

  it('rejects out-of-range retention', () => {
    expect(updateUserSettingsSchema.safeParse({ desiredRetention: 1.2 }).success).toBe(false);
  });
});

describe('registration', () => {
  it('normalises email and enforces password length', () => {
    const ok = registerWithInviteSchema.safeParse({
      code: 'abcdefghijklmnopqrstuvwxyz',
      name: 'Anna',
      email: ' Anna@Example.COM ',
      password: 'correct horse battery',
    });
    expect(ok.success && ok.data.email).toBe('anna@example.com');
    const short = registerWithInviteSchema.safeParse({
      code: 'abcdefghijklmnopqrstuvwxyz',
      name: 'Anna',
      email: 'anna@example.com',
      password: 'short',
    });
    expect(short.success).toBe(false);
  });
});
