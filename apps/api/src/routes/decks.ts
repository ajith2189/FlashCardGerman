import { Router } from 'express';
import {
  createDeckSchema,
  createShareLinkSchema,
  createStarterDecksSchema,
  shareDeckSchema,
  updateDeckSchema,
} from '@gvs/shared';
import { authOf } from '../auth/middleware.js';
import type { AppContext } from '../context.js';
import { uuidParam } from '../lib/http.js';

export function deckRoutes({ requireAuth, services: { decks, notes, sharing } }: AppContext) {
  const r = Router();
  r.use('/decks', requireAuth);

  r.get('/decks', async (req, res) => {
    res.json(await decks.list(authOf(req).userId));
  });

  r.post('/decks', async (req, res) => {
    const input = createDeckSchema.parse(req.body);
    res.status(201).json(await decks.create(authOf(req).userId, input));
  });

  r.post('/decks/starter', async (req, res) => {
    const { keys } = createStarterDecksSchema.parse(req.body);
    res.status(201).json(await decks.createStarters(authOf(req).userId, keys));
  });

  r.get('/decks/:id', async (req, res) => {
    res.json(await decks.get(authOf(req).userId, uuidParam(req.params.id, 'Deck')));
  });

  r.patch('/decks/:id', async (req, res) => {
    const input = updateDeckSchema.parse(req.body);
    res.json(await decks.update(authOf(req).userId, uuidParam(req.params.id, 'Deck'), input));
  });

  r.delete('/decks/:id', async (req, res) => {
    await decks.remove(authOf(req).userId, uuidParam(req.params.id, 'Deck'));
    res.status(204).end();
  });

  /** After enabling reverse cards: add German → English cards to existing notes. */
  r.post('/decks/:id/reverse-cards', async (req, res) => {
    res.json(await notes.ensureReverseCards(authOf(req).userId, uuidParam(req.params.id, 'Deck')));
  });

  // ── Sharing (owner side) ──
  r.get('/decks/:id/shares', async (req, res) => {
    res.json(await sharing.listShares(authOf(req).userId, uuidParam(req.params.id, 'Deck')));
  });

  r.post('/decks/:id/shares', async (req, res) => {
    const { email } = shareDeckSchema.parse(req.body);
    res
      .status(201)
      .json(
        await sharing.shareWithEmail(authOf(req).userId, uuidParam(req.params.id, 'Deck'), email),
      );
  });

  r.delete('/decks/:id/shares/:shareId', async (req, res) => {
    await sharing.removeShare(
      authOf(req).userId,
      uuidParam(req.params.id, 'Deck'),
      uuidParam(req.params.shareId, 'Share'),
    );
    res.status(204).end();
  });

  r.get('/decks/:id/share-links', async (req, res) => {
    res.json(await sharing.listLinks(authOf(req).userId, uuidParam(req.params.id, 'Deck')));
  });

  r.post('/decks/:id/share-links', async (req, res) => {
    const { expiresInDays } = createShareLinkSchema.parse(req.body ?? {});
    res
      .status(201)
      .json(
        await sharing.createLink(
          authOf(req).userId,
          uuidParam(req.params.id, 'Deck'),
          expiresInDays,
        ),
      );
  });

  r.delete('/decks/:id/share-links/:linkId', async (req, res) => {
    await sharing.revokeLink(
      authOf(req).userId,
      uuidParam(req.params.id, 'Deck'),
      uuidParam(req.params.linkId, 'Share link'),
    );
    res.status(204).end();
  });

  return r;
}
