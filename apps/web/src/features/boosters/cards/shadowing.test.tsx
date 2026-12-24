import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Shadowing } from './shadowing';

const saved = vi.hoisted(() => new Map<string, Blob>());
vi.mock('@/lib/study/recordings', () => ({
  recordingId: (n: string, a: string) => `${n}:${a}`,
  watchSignOut: () => {},
  deleteRecordingsExcept: async () => {},
  recordingStore: (user: string) => ({
    load: async (id: string) => saved.get(`${user}/${id}`) ?? null,
    save: async (id: string, b: Blob) => void saved.set(`${user}/${id}`, b),
    remove: async (id: string) => void saved.delete(`${user}/${id}`),
  }),
}));

class FakeRecorder {
  static supported = ['audio/webm;codecs=opus', 'audio/mp4'];
  static isTypeSupported = (t: string) => FakeRecorder.supported.includes(t);
  static last: FakeRecorder;
  state = 'inactive';
  mimeType: string;
  ondataavailable?: (e: { data: Blob }) => void;
  onstop?: () => void;
  constructor(_stream: unknown, options?: { mimeType: string }) {
    this.mimeType = options?.mimeType ?? '';
    FakeRecorder.last = this;
  }
  start = () => void (this.state = 'recording');
  stop = () => {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['x']) });
    this.onstop?.();
  };
}
const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] };
let getUserMedia: ReturnType<typeof vi.fn>;
let played: string[];
let audio: { onended: (() => void) | null };

beforeEach(() => {
  saved.clear();
  track.stop.mockClear();
  FakeRecorder.supported = ['audio/webm;codecs=opus', 'audio/mp4'];
  getUserMedia = vi.fn(async () => stream);
  played = [];
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('indexedDB', {});
  vi.stubGlobal('fetch', vi.fn());
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:${++n}`);
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'Audio',
    class {
      src = '';
      onended: (() => void) | null = null;
      constructor() {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        audio = this;
      }
      play = async () => void played.push(this.src);
      pause = () => {};
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (userId: string | null = 'u1') =>
  render(<Shadowing noteId="n" assetId="asset" label="Brot" userId={userId} />);
const button = (name: string) => screen.findByRole('button', { name });
async function record() {
  await userEvent.click(await button('Record yourself'));
  await userEvent.click(await button('Stop recording'));
}

describe('Shadowing', () => {
  it('records, releases the microphone, and plays the native recording and then the own one', async () => {
    show();
    await record();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(track.stop).toHaveBeenCalledTimes(1);
    await userEvent.click(await button('Play both'));
    expect(played).toEqual(['/api/media/asset/file']);
    act(() => audio.onended!());
    expect(played).toEqual(['/api/media/asset/file', 'blob:1']);
    expect(fetch).not.toHaveBeenCalled(); // never uploaded
    expect(saved.size).toBe(0); // memory only, unless asked
  });

  it('chooses MP4 where WebM is not supported (Safari)', async () => {
    FakeRecorder.supported = ['audio/mp4'];
    show();
    await record();
    expect(FakeRecorder.last.mimeType).toBe('audio/mp4');
  });

  it('keeps a recording on request, per user, and deletes it', async () => {
    show('u1');
    await record();
    await userEvent.click(await button('Keep on this device'));
    expect([...saved.keys()]).toEqual(['u1/n:asset']);
    cleanup();
    show('u2');
    await button('Record yourself');
    expect(screen.queryByRole('button', { name: 'Play mine' })).not.toBeInTheDocument();
    cleanup();
    show('u1');
    await button('Play mine');
    await userEvent.click(await button('Delete my recording'));
    await waitFor(() => expect(saved.size).toBe(0));
    expect(screen.queryByRole('button', { name: 'Play mine' })).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it('a new recording replaces a kept one, which does not stay behind', async () => {
    show();
    await record();
    await userEvent.click(await button('Keep on this device'));
    await userEvent.click(await button('Record again'));
    await userEvent.click(await button('Stop recording'));
    await waitFor(() => expect(saved.size).toBe(0));
    await button('Keep on this device');
  });

  it('explains a refused microphone', async () => {
    getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    show();
    await userEvent.click(await button('Record yourself'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/microphone is blocked/);
    await button('Record yourself');
  });

  it('releases the microphone when the page is left, also while the browser is still asking', async () => {
    show();
    await userEvent.click(await button('Record yourself'));
    await button('Stop recording');
    cleanup();
    expect(track.stop).toHaveBeenCalled();

    track.stop.mockClear();
    let allow!: (s: unknown) => void;
    getUserMedia.mockReturnValue(new Promise((r) => (allow = r)));
    show();
    await userEvent.click(await button('Record yourself'));
    cleanup();
    await act(async () => allow(stream));
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('says so when the browser cannot record', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    show();
    expect(screen.getByText(/cannot record/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
