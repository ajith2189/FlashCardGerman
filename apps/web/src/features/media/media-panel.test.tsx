import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MediaPanel } from './media-panel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('searches and attaches a recording for one example sentence', async () => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(
      JSON.stringify(
        url.includes('/search')
          ? [
              {
                candidateId: 'c1',
                attribution: 'Audio by Speaker',
                licence: 'CC BY 4.0',
                ncLicence: false,
                previewUrl: '/p',
              },
            ]
          : { id: 'a1' },
      ),
    );
  });
  const panel = (examples?: Parameters<typeof MediaPanel>[0]['examples']) => (
    <QueryClientProvider client={new QueryClient()}>
      <MediaPanel noteId="n1" german="Brot" english="bread" examples={examples} />
    </QueryClientProvider>
  );
  const { rerender } = render(panel());
  expect(screen.queryByText('Recordings of the example sentences')).toBeNull();
  rerender(
    panel([
      { id: 'e1', german: 'Ich esse Brot.', audioAssetId: 'old' },
      { id: 'e2', german: 'Das Brot ist frisch.', audioAssetId: null },
    ]),
  );
  const user = userEvent.setup();
  const section = screen.getByRole('region', { name: 'Recording of “Das Brot ist frisch.”' });
  expect(within(section).queryByText('Has a recording')).toBeNull();
  expect(screen.getAllByText('Has a recording')).toHaveLength(1);
  await user.click(within(section).getByRole('button', { name: /Find a recording/ }));
  await user.click(await within(section).findByRole('button', { name: /^Use this recording/ }));
  expect(await within(section).findByText(/Audio attached/)).toBeInTheDocument();
  expect(new URL(calls[0]!.url, 'http://x').searchParams.get('text')).toBe('Das Brot ist frisch.');
  expect(new URL(calls[0]!.url, 'http://x').searchParams.get('kind')).toBe('sentence');
  expect(calls[1]!.body).toEqual({
    noteId: 'n1',
    kind: 'audio',
    candidateId: 'c1',
    exampleId: 'e2',
  });
});
