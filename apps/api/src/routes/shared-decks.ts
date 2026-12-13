import { Router } from 'express';
import { copyDeckSchema, noteSearchSchema } from '@gvs/shared';
import { authOf } from '../auth/middleware.js';
import type { AppContext } from '../context.js';
import { uuidParam } from '../lib/http.js';

/** Recipient side of deck sharing. Read-only: there is no write endpoint for shared decks. */
export function sharedDeckRoutes({ requireAuth, services: { sharing } }: AppContext) {
  const r = Router();
  r.use(['/shared-decks', '/share-links'], requireAuth);

  r.get('/shared-decks', async (req, res) => {
    res.json(await sharing.listSharedWithMe(authOf(req).userId));
  });

  r.get('/shared-decks/:id', async (req, res) => {
    res.json(await sharing.getShared(authOf(req).userId, uuidParam(req.params.id, 'Shared deck')));
  });

  r.get('/shared-decks/:id/notes', async (req, res) => {
    res.json(
      await sharing.listSharedNotes(
        authOf(req).userId,
        uuidParam(req.params.id, 'Shared deck'),
        noteSearchSchema.parse(req.query),
      ),
    );
  });

  r.post('/shared-decks/:id/copy', async (req, res) => {
    const { name } = copyDeckSchema.parse(req.body ?? {});
    res
      .status(201)
      .json(await sharing.copy(authOf(req).userId, uuidParam(req.params.id, 'Shared deck'), name));
  });

  r.delete('/shared-decks/:id', async (req, res) => {
    await sharing.leave(authOf(req).userId, uuidParam(req.params.id, 'Shared deck'));
    res.status(204).end();
  });

  // Link-based shares: preview, then accept (which creates a read-only share for the signed-in user).
  r.get('/share-links/:token', async (req, res) => {
    res.json(await sharing.previewLink(authOf(req).userId, String(req.params.token)));
  });

  r.post('/share-links/:token/accept', async (req, res) => {
    res.status(201).json(await sharing.acceptLink(authOf(req).userId, String(req.params.token)));
  });

  return r;
}
