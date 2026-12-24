/* eslint-disable no-empty-pattern -- Playwright requires a destructured first argument in fixtures */
import path from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import pg from 'pg';
import { E2E_DATABASE_URL } from '../../playwright.config';
import { ADMIN } from '../global-setup';
import { buildApp, startPwaServer, type PwaServer } from './pwa-server';

/**
 * Phase 6. Both projects (Chromium and WebKit) run against the production build with its real service worker.
 * Being offline means that the server is really gone, see pwa-server.ts.
 */
const test = base.extend<{ server: PwaServer; sql: SqlFn }, { dist: string }>({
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
  sql: async ({}, use) => {
    const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
    await client.connect();
    await use(async (text, values) => (await client.query(text, values)).rows);
    await client.end();
  },
});
type SqlFn = (text: string, values?: unknown[]) => Promise<Array<Record<string, unknown>>>;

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

async function signIn(page: Page, server: PwaServer) {
  await page.goto(`${server.url}/login`);
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
  // The first page load installs the worker, which then takes control.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect.poll(() => rememberedUser(page)).toBe(true);
}

/** Whether the device knows user and settings, which is what lets the app open without a connection. */
const rememberedUser = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open('gvs-offline-session');
        open.onerror = () => resolve(false);
        // Not created yet: leave that to the app.
        open.onupgradeneeded = () => open.transaction!.abort();
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('identity').objectStore('identity').get('current');
          get.onsuccess = () => {
            db.close();
            resolve(Boolean(get.result?.me && get.result?.settings));
          };
        };
      }),
  );

const WORDS = [
  ['Brot', 'bread'],
  ['Milch', 'milk'],
  ['Käse', 'cheese'],
] as const;

async function makeDeck(page: Page, name: string) {
  const deck = await call<{ id: string }>(page, 'POST', '/api/decks', { name });
  const notes: Array<{ id: string; cards: Array<{ id: string }> }> = [];
  for (const [german, english] of WORDS)
    notes.push(
      await call(page, 'POST', '/api/notes', {
        deckId: deck.id,
        german,
        english,
        wordType: 'other',
      }),
    );
  return { id: deck.id, name, notes, cardIds: notes.map((n) => n.cards[0]!.id) };
}

async function download(page: Page, server: PwaServer, name: string) {
  await page.goto(`${server.url}/settings/offline`);
  await page.getByRole('button', { name: `Download ${name}` }).click();
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row.getByText('Available offline: 3 cards')).toBeVisible();
  await expect(page.getByRole('button', { name: `Remove ${name}` })).toBeEnabled();
  return row;
}

async function answer(page: Page, english: string, rating: string) {
  await expect(page.getByText(english, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show answer' }).click();
  await page.getByRole('button', { name: new RegExp(`^${rating}, next review in`) }).click();
}

const reconnect = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

test.describe.configure({ timeout: 60_000 }); // a small, shared machine

const deckName = (what: string, project: string) => `${what} ${project} ${Date.now()}`;

test('is installable: manifest, icons and an app shell that opens offline', async ({
  page,
  server,
}) => {
  await signIn(page, server);
  const manifest = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href;
    return (await fetch(href)).json();
  });
  expect(manifest).toMatchObject({ display: 'standalone', start_url: '/' });
  const icons = [
    ...manifest.icons.map((i: { src: string; sizes: string }) => [i.src, i.sizes]),
    ['/apple-touch-icon.png', '180x180'],
  ];
  for (const [src, sizes] of icons) {
    const real = await page.evaluate(async (u) => {
      const img = new Image();
      img.src = u;
      await img.decode();
      return `${img.naturalWidth}x${img.naturalHeight}`;
    }, src);
    expect(real, src).toBe(sizes);
  }
  await server.stop();
  await page.goto(`${server.url}/settings/offline`);
  await expect(page.getByRole('heading', { name: 'What works offline' })).toBeVisible();
  await expect(page.getByText(/^Offline\./)).toBeVisible();
});

test('opens offline even if the worker took over only after the sign-in', async ({
  page,
  server,
}) => {
  // A slow first visit: the user has signed in before the worker is installed, so it never saw the sign-in.
  await page.addInitScript(() => {
    const container = navigator.serviceWorker;
    const register = container.register.bind(container);
    container.register = async (...args) => {
      while (!document.querySelector('nav[aria-label=Main]'))
        await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => setTimeout(r, 1000)); // the requests of the first screen are over
      return register(...args);
    };
  });
  await signIn(page, server);
  await server.stop();
  await page.goto(`${server.url}/settings/offline`);
  await expect(page.getByRole('heading', { name: 'What works offline' })).toBeVisible();
});

test('reviews offline, survives reloads, syncs on reconnect without duplicates', async ({
  page,
  server,
  sql,
}, info) => {
  await signIn(page, server);
  const deck = await makeDeck(page, deckName('Offline', info.project.name));
  await download(page, server, deck.name);

  await server.stop();
  await page.goto(`${server.url}/study`);
  await page.getByRole('link', { name: new RegExp(deck.name) }).click();
  await answer(page, 'bread', 'Good');
  await answer(page, 'milk', 'Again');
  await expect(page.getByText(/2 answers waiting to sync/)).toBeVisible();

  // The queue and the state of the cards survive a reload while still offline.
  await page.reload();
  await expect(page.getByText(/2 answers waiting to sync/)).toBeVisible();
  await expect(page.getByText('0 / 1')).toBeVisible();
  await answer(page, 'cheese', 'Hard');
  await page.getByRole('button', { name: 'Undo last answer' }).click();
  await answer(page, 'cheese', 'Easy');
  await expect(page.getByText(/5 answers waiting to sync/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/5 answers waiting to sync/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nothing due right now' })).toBeVisible();

  // The first upload is processed, but its answer is lost: the device has to send everything again.
  server.loseUploadAnswers(1);
  server.requests.length = 0;
  await server.start();
  await reconnect(page);
  await expect(page.getByTestId('offline-status').getByText(/waiting|Offline/)).toHaveCount(0, {
    timeout: 20_000,
  });
  // Waiting answers are not announced while online, so the uploads themselves show when it is done.
  await expect
    .poll(() => server.requests.filter((r) => r === 'POST /api/sync/push').length, {
      timeout: 20_000,
    })
    .toBeGreaterThan(1);
  await page.goto(`${server.url}/settings/offline`);
  await expect(page.locator('dl', { hasText: 'Answers waiting to sync' })).toContainText(
    'Answers waiting to sync0',
  );

  const logs = await sql(
    `select card_id, kind, rating, client_review_id from review_log where card_id = any($1::uuid[]) order by reviewed_at`,
    [deck.cardIds],
  );
  expect(logs.map((l) => [deck.cardIds.indexOf(l.card_id as string), l.kind, l.rating])).toEqual([
    [0, 'review', 'good'],
    [1, 'review', 'again'],
    [2, 'review', 'hard'],
    [2, 'undo', null],
    [2, 'review', 'easy'],
  ]);
  expect(new Set(logs.map((l) => l.client_review_id)).size).toBe(5);
  const cards = await sql(
    'select id, reps, state from card where id = any($1::uuid[]) order by created_at',
    [deck.cardIds],
  );
  expect(cards.map((c) => [c.reps, c.state])).toEqual([
    [1, 'learning'],
    [1, 'learning'],
    [1, 'review'],
  ]);
});

test('reports answers for a card deleted elsewhere and takes over other changes', async ({
  page,
  context,
  server,
  sql,
}, info) => {
  await signIn(page, server);
  const deck = await makeDeck(page, deckName('Conflict', info.project.name));
  await download(page, server, deck.name);
  // Here the browser itself is offline, so the app reacts to the real offline and online events.
  await context.setOffline(true);
  await page.goto(`${server.url}/study/${deck.id}`);
  await answer(page, 'bread', 'Good');
  await answer(page, 'milk', 'Good');
  await expect(page.getByText(/2 answers waiting to sync/)).toBeVisible();

  // Meanwhile, on another device: the first card is deleted, the third one suspended.
  await sql('update card set deleted_at = now() where id = $1', [deck.cardIds[0]]);
  await sql('update note set deleted_at = now() where id = $1', [deck.notes[0]!.id]);
  await sql('update card set suspended = true where id = $1', [deck.cardIds[2]]);
  await context.setOffline(false);

  await expect(page.getByText('1 answer could not be saved:')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Brot: the card was deleted on another device')).toBeVisible();
  const rejected = await sql('select reason from sync_rejection where card_id = $1', [
    deck.cardIds[0],
  ]);
  expect(rejected).toEqual([{ reason: 'card_deleted' }]);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText(/could not be saved/)).toHaveCount(0);

  await page.goto(`${server.url}/settings/offline`);
  const row = page.getByRole('listitem').filter({ hasText: deck.name });
  await expect(row.getByText('Available offline: 2 cards')).toBeVisible();
  await server.stop();
  await page.goto(`${server.url}/study/${deck.id}`);
  await expect(page.getByRole('heading', { name: 'Nothing due right now' })).toBeVisible();
});

test('stores media only where the licence allows it and says so', async ({
  page,
  server,
  sql,
}, info) => {
  await signIn(page, server);
  const deck = await makeDeck(page, deckName('Media', info.project.name));
  const asset = async (values: unknown[]) =>
    (
      await sql(
        `insert into media_asset (type, provider, original_url, licence, caching_allowed) values ($1, $2, $3, $4, $5) returning id`,
        values,
      )
    )[0]!.id as string;
  const audio = await asset(['audio', 'tatoeba', null, 'CC BY 4.0', true]);
  const picture = await asset([
    'image',
    'unsplash',
    'https://images.unsplash.com/photo-e2e',
    'Unsplash License',
    false,
  ]);
  await sql('update note set audio_asset_id = $1, image_asset_id = $2 where id = $3', [
    audio,
    picture,
    deck.notes[0]!.id,
  ]);
  server.serve(`/api/sync/media/${audio}`, 200, 'audio/mpeg', Buffer.from('ID3-recording'));
  const row = await download(page, server, deck.name);
  await expect(row.getByText(/1 picture and recordings|1 picture/).first()).toBeVisible();
  await expect(row.getByText(/1 picture or recordings not available offline/)).toBeVisible();
  expect(server.requests.filter((r) => r.includes(picture))).toEqual([]);

  await server.stop();
  await page.goto(`${server.url}/study/${deck.id}`);
  await expect(
    page.getByText('Picture not available offline because of its licence (Unsplash License).'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Show answer' }).click();
  await expect(page.getByRole('button', { name: 'Play audio: Brot' })).toBeVisible();
  const part = await page.evaluate(async (id) => {
    const res = await fetch(`/api/media/${id}/file`, { headers: { Range: 'bytes=0-2' } });
    return [res.status, res.headers.get('content-range'), await res.text()];
  }, audio);
  expect(part).toEqual([206, 'bytes 0-2/13', 'ID3']);
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys())
      for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
    return urls;
  });
  // No API response is ever cached, except the one licensed file.
  expect(cached.filter((u) => u.startsWith('/api/'))).toEqual([`/api/sync/media/${audio}`]);
});

test('signing out removes everything from the device, also without a connection', async ({
  page,
  server,
}, info) => {
  await signIn(page, server);
  const deck = await makeDeck(page, deckName('Sign out', info.project.name));
  await download(page, server, deck.name);
  await server.stop();
  await page.goto(`${server.url}/settings/account`);
  await page.getByRole('button', { name: 'Sign out', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: /sign in|welcome/i }).first()).toBeVisible();

  const left = await page.evaluate(async () => {
    const found: string[] = (await caches.keys()).filter((n) => n.startsWith('gvs-media'));
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith('gvs-offline-user-')) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      for (const store of db.objectStoreNames) {
        const count = await new Promise<number>((resolve) => {
          const req = db.transaction(store).objectStore(store).count();
          req.onsuccess = () => resolve(req.result);
        });
        if (count > 0) found.push(`${store}: ${count}`);
      }
      db.close();
    }
    return found;
  });
  expect(left).toEqual([]);

  // Offline nobody is signed in any more, and the old session does not come back with the connection.
  await page.goto(`${server.url}/study`);
  await expect(page).toHaveURL(/\/login$/);
  await server.start();
  await page.goto(`${server.url}/study`);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel('Password')).toBeVisible();
});
