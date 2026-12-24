/* eslint-disable no-empty-pattern -- Playwright requires a destructured first argument in fixtures */
import path from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import pg from 'pg';
import { E2E_DATABASE_URL } from '../../../playwright.config';
import { ADMIN } from '../../global-setup';
import { buildApp, startPwaServer, type PwaServer } from '../../offline/pwa-server';

/** Wave 4 "cards": typing mode and gap cards online and offline, and recordings that stay on the device. */
const test = base.extend<{ server: PwaServer }, { dist: string }>({
  dist: [
    async ({}, use, info) => {
      await use(buildApp(path.join(info.project.outputDir, '.pwa-build')));
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  server: async ({ dist }, use) => {
    const server = await startPwaServer(dist);
    await use(server);
    await server.stop();
  },
});
test.describe.configure({ timeout: 60_000 }); // a small, shared machine

async function call<T>(page: Page, method: string, url: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ([m, u, b]) => {
      const res = await fetch(u as string, {
        method: m as string,
        ...(b ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {}),
      });
      if (!res.ok) throw new Error(`${m} ${u} failed: ${res.status}`);
      return res.status === 204 ? undefined : res.json();
    },
    [method, url, body] as const,
  ) as Promise<T>;
}

async function signIn(page: Page, origin = '') {
  await page.goto(`${origin}/login`);
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
}

interface MadeNote {
  id: string;
  deckId: string;
  examples: { id: string; german: string }[];
}
async function makeNote(page: Page, project: string): Promise<MadeNote & { deckName: string }> {
  const deckName = `Cards ${project} ${Date.now()}`;
  const deck = await call<{ id: string }>(page, 'POST', '/api/decks', { name: deckName });
  const note = await call<MadeNote>(page, 'POST', '/api/notes', {
    deckId: deck.id,
    german: 'Brot',
    english: 'bread',
    wordType: 'noun',
    article: 'das',
    examples: [
      { german: 'Ich kaufe ein Brot.', english: 'I am buying a loaf.' },
      { german: 'Wir haben Hunger.', english: 'We are hungry.' },
    ],
  });
  return { ...note, deckName };
}
async function sql(text: string, values: unknown[]) {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(text, values)).rows as Record<string, unknown>[];
  } finally {
    await client.end();
  }
}
const rate = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name}, next review in`) });

test.afterEach(async () => {
  // The other specs study with the same user.
  await sql(
    `update user_settings set settings = settings - 'typingMode'
     where user_id = (select id from "user" where email = $1)`,
    [ADMIN.email],
  );
});

test('makes a gap card on the word page, then types both answers', async ({ page }, info) => {
  await signIn(page);
  const note = await makeNote(page, info.project.name);
  await call(page, 'PATCH', '/api/me/settings', { typingMode: true });

  await page.goto(`/notes/${note.id}`);
  await expect(page.getByText(/No gap card: The word was not found/)).toBeVisible();
  await page.getByRole('button', { name: 'Add a gap card: Ich kaufe ein Brot.' }).click();
  await expect(
    page.getByRole('button', { name: 'Remove the gap card: Ich kaufe ein Brot.' }),
  ).toBeVisible();

  await page.goto(`/study/${note.deckId}`);
  const word = page.getByRole('textbox', { name: 'Type the German word' });
  const gap = page.getByRole('textbox', { name: 'Type the missing word' });
  const verdict = page.getByRole('region', { name: 'Your typed answer' });
  await expect(word.or(gap)).toBeVisible();

  // The two cards of one note can come in either order.
  for (let i = 0; i < 2; i++) {
    await expect(page.getByText(`${i} / 2`)).toBeVisible();
    if (await gap.isVisible()) {
      await expect(page.getByRole('img', { name: 'gap' })).toBeVisible();
      await expect(page.getByText('I am buying a loaf.')).toBeVisible();
      await gap.fill('Brto');
      await gap.press('Enter');
      await expect(verdict).toContainText('small spelling mistake');
      await expect(rate(page, 'Hard')).toContainText('Suggested');
      await expect(page.getByText('Ich kaufe ein Brot.')).toBeVisible();
      await rate(page, 'Hard').click();
    } else {
      await word.fill('der Brot');
      await page.getByRole('button', { name: 'Check' }).click();
      await expect(verdict).toContainText('Right word, wrong article');
      await expect(verdict.locator('ins')).toHaveText('as');
      await rate(page, 'Good').click();
    }
  }
  await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
  await expect
    .poll(async () =>
      (
        await sql(
          `select kind, correct, payload->>'answer' as answer from booster_result
           where note_id = $1 order by answer`,
          [note.id],
        )
      ).map((r) => [r.kind, r.correct, r.answer]),
    )
    .toEqual([
      ['typing', false, 'Brto'],
      ['typing', false, 'der Brot'],
    ]);
});

test('the field does not trigger shortcuts, and stays above a keyboard that covers the page', async ({
  page,
}, info) => {
  await signIn(page);
  const note = await makeNote(page, info.project.name);
  await call(page, 'PATCH', '/api/me/settings', { typingMode: true });
  await page.goto(`/study/${note.deckId}`);
  const field = page.getByRole('textbox', { name: 'Type the German word' });
  await field.click();
  await page.keyboard.type('z 1 4');
  await expect(field).toHaveValue('z 1 4');
  await expect(page.getByText('0 / 1')).toBeVisible();

  // Playwright has no on-screen keyboard, so this imitates what Safari reports when one opens.
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, value: 260 });
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect
    .poll(() => field.evaluate((el) => Math.round(el.getBoundingClientRect().bottom)))
    .toBeLessThanOrEqual(260);
  expect(await field.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);

  await page.getByRole('button', { name: 'Show answer' }).click(); // skipping stays possible
  await expect(page.getByRole('group', { name: 'Rate your answer' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your typed answer' })).toHaveCount(0);
});

test('gap cards and typing work offline', async ({ page, server }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page, server.url);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const note = await makeNote(page, info.project.name);
  await call(page, 'POST', '/api/boosters/cloze', {
    noteId: note.id,
    exampleId: note.examples[0]!.id,
  });
  await call(page, 'PATCH', '/api/me/settings', { typingMode: true, frontLayout: 'image_only' });
  try {
    await page.goto(`${server.url}/settings/offline`);
    await page.getByRole('button', { name: `Download ${note.deckName}` }).click();
    const row = page.getByRole('listitem').filter({ hasText: note.deckName });
    await expect(row.getByText('Available offline: 2 cards')).toBeVisible();
    await expect(page.getByRole('button', { name: `Remove ${note.deckName}` })).toBeEnabled();

    await server.stop();
    await page.goto(`${server.url}/study/${note.deckId}`);
    const gap = page.getByRole('textbox', { name: 'Type the missing word' });
    const word = page.getByRole('textbox', { name: 'Type the German word' });
    for (let i = 0; i < 2; i++) {
      await expect(page.getByText(`${i} / 2`)).toBeVisible();
      await expect(word.or(gap)).toBeVisible();
      if (await gap.isVisible()) {
        await expect(page.getByRole('img', { name: 'gap' })).toBeVisible();
        await gap.fill('Brot');
      } else await word.fill('das Brot');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('region', { name: 'Your typed answer' })).toContainText(
        'Correct',
      );
      await rate(page, 'Good').click();
    }
    await expect(page.getByRole('heading', { name: 'Session complete' })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await server.start();
    await call(page, 'PATCH', '/api/me/settings', { frontLayout: 'image_english' });
  }
});

/** A short silent WAV file, standing in for the human recording. */
function wav(): Buffer {
  const samples = 800;
  const b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + samples * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(samples * 2, 40);
  return b;
}

test('own recordings stay on the device and are gone after signing out', async ({
  page,
  server,
}, info) => {
  // Chromium's real MediaRecorder records a tone instead of a microphone. Playwright's WebKit has neither of the two
  // APIs, so there a stand-in delivers the file; storing, playing and deleting it are real in both.
  await page.addInitScript(
    (file) => {
      if (typeof MediaRecorder === 'undefined') {
        class StandIn {
          static isTypeSupported = () => false;
          state = 'inactive';
          mimeType = 'audio/wav';
          ondataavailable?: (e: { data: Blob }) => void;
          onstop?: () => void;
          start = () => void (this.state = 'recording');
          stop = () => {
            this.state = 'inactive';
            this.ondataavailable?.({
              data: new Blob([new Uint8Array(file)], { type: 'audio/wav' }),
            });
            this.onstop?.();
          };
        }
        Object.assign(window, { MediaRecorder: StandIn });
        Object.defineProperty(navigator, 'mediaDevices', {
          value: { getUserMedia: async () => ({ getTracks: () => [] }) },
        });
        return;
      }
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext();
        const tone = context.createOscillator();
        const out = context.createMediaStreamDestination();
        tone.connect(out);
        tone.start();
        await context.resume();
        return out.stream;
      };
    },
    [...wav()],
  );
  await signIn(page, server.url);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  const note = await makeNote(page, info.project.name);
  const [asset] = await sql(
    `insert into media_asset (type, provider, licence, mime) values ('audio', 'test', 'CC BY 4.0', 'audio/wav') returning id`,
    [],
  );
  await sql('update note set audio_asset_id = $1 where id = $2', [asset!.id, note.id]);
  server.serve(`/api/media/${String(asset!.id)}/file`, 200, 'audio/wav', wav());

  await page.goto(`${server.url}/notes/${note.id}`);
  await page.getByRole('button', { name: 'Record yourself' }).click();
  await expect(page.getByText('Recording… speak now.')).toBeVisible();
  await page.waitForTimeout(700); // record something
  const before = server.requests.length;
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Keep on this device' }).click();
  await expect(page.getByText(/Kept on this device/)).toBeVisible();
  expect(server.requests.slice(before)).toEqual([]);

  const kept = () =>
    page.evaluate(
      async () =>
        (await indexedDB.databases()).filter((d) => d.name?.startsWith('gvs-recordings-')).length,
    );
  await page.reload();
  await expect(page.getByText(/Kept on this device/)).toBeVisible();
  expect(await kept()).toBe(1);
  await page.getByRole('button', { name: 'Play both' }).click();
  await expect(page.getByText('Playing your recording…')).toBeVisible();
  await expect(page.getByText(/never uploaded/)).toBeVisible(); // the end was reached
  await expect(page.getByText(/could not be played/)).toHaveCount(0);

  await page.goto(`${server.url}/settings/account`);
  await page.getByRole('button', { name: 'Sign out', exact: true }).first().click();
  await expect(page).toHaveURL(/\/login/);
  await expect.poll(kept).toBe(0);
});
