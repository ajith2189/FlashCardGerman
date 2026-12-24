import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { buildApkg, MP3, PNG } from '../../apps/api/test/imports/fixtures';
import { ADMIN } from '../global-setup';

const SHOTS = process.env.E2E_SCREENSHOTS;

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: /Ready for today/ })).toBeVisible();
}

/** Every control on the page can be hit with a finger, and nothing makes the page scroll sideways. */
async function expectTouchFriendly(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main a, main button, main select, main input')]
      .map((el) => {
        const target = el.matches('input[type=checkbox]') ? (el.closest('label') ?? el) : el;
        return { name: el.textContent || el.id, height: target.getBoundingClientRect().height };
      })
      .filter((t) => t.height > 0 && t.height < 43.5),
  );
  expect(small).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('owner imports a CSV file after correcting the mapping, then exports it', async ({
  page,
}, testInfo) => {
  const id = `${testInfo.project.name}-${Date.now()}`;
  // Each run and project uses its own words, so earlier runs are not duplicates.
  const word = `Brot${id.replace(/[^a-z]/g, '')}`;
  await signIn(page);
  await page.goto('/settings');
  await page.getByRole('link', { name: 'Import & export' }).click();
  await expectTouchFriendly(page);

  await page.getByLabel('File to import').setInputFiles({
    name: `list-${id}.csv`,
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `Deutsch;Englisch;Geschlecht;Anmerkung\n${word};bread;das;${word}e\nohne${word};;;\n=1+${word};formula;;\n`,
    ),
  });
  await expect(
    page.getByText(/Nothing is saved yet\. 2 ready, 0 duplicates, 1 left out/),
  ).toBeVisible();
  await expect(page.getByText(`das ${word}`)).toBeVisible();
  await expect(page.getByText('The English field is empty.')).toBeVisible();
  await expect(page.getByText('No plural in the file.')).toBeVisible();

  // The plural column has an unusual name: choose it, and update the preview.
  await page.getByLabel('Plural', { exact: true }).selectOption('Anmerkung');
  await expect(page.getByRole('button', { name: 'Import 2 notes' })).toBeDisabled();
  await page.getByRole('button', { name: 'Update preview' }).click();
  await expect(page.getByText(`(Pl. ${word}e)`)).toBeVisible();
  await expectTouchFriendly(page);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/csv-${testInfo.project.name}.png`, fullPage: true });

  // A reload keeps the import open.
  await page.reload();
  await expect(page.getByRole('heading', { name: `list-${id}.csv` })).toBeVisible();

  await page.getByLabel('Deck', { exact: true }).selectOption({ label: 'New deck…' });
  await page.getByLabel('Name of the new deck').fill(`Imported ${id}`);
  await page.getByRole('button', { name: 'Import 2 notes' }).click();
  await expect(page.getByText('2 notes imported.', { exact: true })).toBeVisible();

  await page.getByLabel('What to export').selectOption({ label: `Imported ${id}` });
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'CSV for spreadsheets' }).click();
  const file = await (await download).path();
  const text = await readFile(file, 'utf8');
  expect(text).toContain(`"${word}","das","${word}e"`);
  expect(text).toContain(`"'=1+${word}"`); // no formula reaches a spreadsheet

  await page.goto('/decks');
  await page.getByRole('link', { name: new RegExp(`Imported ${id}`) }).click();
  await expect(page.getByText(`das ${word}`)).toBeVisible();
});

test('owner imports an Anki package with a picture and is told about recordings', async ({
  page,
}, testInfo) => {
  const id = `${testInfo.project.name}-${Date.now()}`;
  const word = `Haus${id.replace(/[^a-z]/g, '')}`;
  await signIn(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/settings/data');
  await page.getByLabel('File to import').setInputFiles({
    name: `deck-${id}.apkg`,
    mimeType: 'application/octet-stream',
    buffer: buildApkg({
      format: 'anki21b',
      notes: [
        {
          fields: [`das <b>${word}</b>`, 'house', '<img src="h.png">', '[sound:h.mp3]'],
          reviews: { 0: [[Date.UTC(2026, 0, 1), 3, 2000, 0, 2500]] },
        },
      ],
      media: { 'h.png': PNG, 'h.mp3': MP3 },
    }),
  });
  await expect(page.getByText(`das ${word}`)).toBeVisible();
  await expect(page.getByText('With picture')).toBeVisible();
  await expect(page.getByText(/Recordings are not imported/)).toBeVisible();
  await expectTouchFriendly(page);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/anki-${testInfo.project.name}.png`, fullPage: true });

  await page.getByLabel('Deck', { exact: true }).selectOption({ label: 'New deck…' });
  await page.getByLabel(/Also import my Anki review history \(1 review\)/).check();
  await page.getByRole('button', { name: 'Import 1 note' }).click();
  await expect(page.getByText('1 note imported.', { exact: true })).toBeVisible();
  await expect(page.getByText('1 picture, 1 review', { exact: true })).toBeVisible();

  // A damaged file is reported and nothing breaks.
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByLabel('File to import').setInputFiles({
    name: 'broken.apkg',
    mimeType: 'application/octet-stream',
    buffer: Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(200)]),
  });
  await expect(page.getByText(/damaged or is not a valid Anki package/)).toBeVisible();
});
