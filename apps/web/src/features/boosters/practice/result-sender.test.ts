import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoosterResult } from '@gvs/shared';
import { ApiError } from '@/lib/api';
import { ResultSender } from './result-sender';

const result = (id: string): BoosterResult => ({
  clientResultId: id,
  kind: 'article-quiz',
  noteId: 'n',
  correct: true,
  answeredAt: '2026-12-24T10:00:00.000Z',
});
const ids = (calls: unknown[][]) =>
  calls.map(([r]) => (r as BoosterResult[]).map((x) => x.clientResultId));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('ResultSender', () => {
  it('sends quick answers together and forgets them once confirmed', async () => {
    const send = vi.fn(async () => {});
    const s = new ResultSender('u', send);
    s.record(result('a'));
    s.record(result('b'));
    expect(localStorage).toHaveLength(2);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ids(send.mock.calls)).toEqual([['a', 'b']]);
    expect(s.getSnapshot()).toEqual({ pending: 0, sent: 1 });
    expect(localStorage).toHaveLength(0);
  });

  it('tries again after a failure with the same ids', async () => {
    const send = vi
      .fn<(r: BoosterResult[]) => Promise<void>>()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockRejectedValueOnce(new ApiError(503, {}))
      .mockResolvedValue();
    const s = new ResultSender('u', send);
    s.record(result('a'));
    await s.flush();
    expect(s.getSnapshot().pending).toBe(1);
    s.record(result('b'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ids(send.mock.calls)).toEqual([['a'], ['a', 'b'], ['a', 'b']]);
    expect(s.getSnapshot().pending).toBe(0);
  });

  it('keeps answers over a reload, for the same user only', async () => {
    const offline = async () => Promise.reject(new TypeError('offline'));
    const before = new ResultSender('u1', offline);
    before.record(result('a'));
    await before.flush();

    const other = vi.fn(async () => {});
    const second = new ResultSender('u2', other);
    await second.flush();
    expect(other).not.toHaveBeenCalled();

    const send = vi.fn(async () => {});
    const after = new ResultSender('u1', send);
    expect(after.getSnapshot().pending).toBe(1);
    await after.flush();
    expect(ids(send.mock.calls)).toEqual([['a']]);
  });

  it('an answer for a deleted word does not hold up the others', async () => {
    const stored: string[] = [];
    const s = new ResultSender('u', async (results) => {
      if (results.some((r) => r.clientResultId === 'gone')) throw new ApiError(404, {});
      stored.push(...results.map((r) => r.clientResultId));
    });
    for (const id of ['a', 'gone', 'b']) s.record(result(id));
    await s.flush();
    expect(stored).toEqual(['a', 'b']);
    expect(s.getSnapshot().pending).toBe(0);
  });

  it('keeps answers when the session has ended, and works without storage', async () => {
    let signedIn = false;
    const s = new ResultSender(
      'u',
      async () => {
        if (!signedIn) throw new ApiError(401, {});
      },
      null,
    );
    s.record(result('a'));
    await s.flush();
    expect(s.getSnapshot().pending).toBe(1);
    signedIn = true;
    await s.flush();
    expect(s.getSnapshot().pending).toBe(0);
  });

  it('sends an answer given while a request is under way', async () => {
    let release = () => {};
    const send = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    const s = new ResultSender('u', send);
    s.record(result('a'));
    const first = s.flush();
    s.record(result('b'));
    release();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await first;
    expect(ids(send.mock.calls)).toEqual([['a'], ['b']]);
    expect(s.getSnapshot().pending).toBe(0);
  });
});
