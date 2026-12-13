import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { card, deckShareLink, mediaAsset, note } from '../src/db/schema.js';
import { createTestContext } from './helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

type Agent = Awaited<ReturnType<typeof ctx.createUser>>['agent'];

async function deckWithNotes(agent: Agent, name = 'Shared deck') {
  const d = (await agent.post('/api/decks').send({ name, description: 'for friends' })).body;
  const a = (
    await agent.post('/api/notes').send({
      deckId: d.id,
      german: 'Brot',
      english: 'bread',
      wordType: 'noun',
      article: 'das',
      plural: 'Brote',
      tags: ['food'],
      examples: [{ german: 'Ich kaufe ein Brot.', english: 'I am buying a loaf of bread.' }],
    })
  ).body;
  const b = (
    await agent
      .post('/api/notes')
      .send({
        deckId: d.id,
        german: 'gehen',
        english: 'to go',
        wordType: 'verb',
        infinitive: 'gehen',
      })
  ).body;
  return { deck: d, notes: [a, b] };
}

describe('sharing a deck by email (read-only)', () => {
  it('lets the recipient view notes without learning progress, and never edit', async () => {
    const owner = await ctx.createUser();
    const friend = await ctx.createUser();
    const { deck, notes } = await deckWithNotes(owner.agent);

    // owner studies a card: progress must not leak
    await ctx.db
      .update(card)
      .set({ state: 'review', reps: 5, stability: 12 })
      .where(eq(card.noteId, notes[0].id));

    const shared = await owner.agent
      .post(`/api/decks/${deck.id}/shares`)
      .send({ email: friend.email });
    expect(shared.status).toBe(201);
    expect((await owner.agent.get(`/api/decks/${deck.id}`)).body.shareCount).toBe(1);

    const list = await friend.agent.get('/api/shared-decks');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: deck.id, name: 'Shared deck', noteCount: 2 });

    const notesRes = await friend.agent.get(`/api/shared-decks/${deck.id}/notes`);
    expect(notesRes.status).toBe(200);
    expect(notesRes.body.total).toBe(2);
    for (const n of notesRes.body.items) expect(n.cards).toBeUndefined();
    expect(
      notesRes.body.items.find((n: { german: string }) => n.german === 'Brot').examples,
    ).toHaveLength(1);

    // read-only: every write path answers 404 because the recipient does not own the deck
    expect(
      (await friend.agent.patch(`/api/decks/${deck.id}`).send({ name: 'Mine now' })).status,
    ).toBe(404);
    expect((await friend.agent.delete(`/api/decks/${deck.id}`)).status).toBe(404);
    expect(
      (await friend.agent.patch(`/api/notes/${notes[0].id}`).send({ english: 'hacked' })).status,
    ).toBe(404);
    expect((await friend.agent.delete(`/api/notes/${notes[0].id}`)).status).toBe(404);
    expect(
      (await friend.agent.post('/api/notes').send({ deckId: deck.id, german: 'x', english: 'y' }))
        .status,
    ).toBe(404);
    // and the shared deck is not in the friend's own deck list or note list
    expect((await friend.agent.get('/api/decks')).body).toHaveLength(0);
    expect((await friend.agent.get('/api/notes')).body.total).toBe(0);
  });

  it('copies a shared deck with fresh cards (progress and private media are not copied)', async () => {
    const owner = await ctx.createUser();
    const friend = await ctx.createUser();
    const { deck, notes } = await deckWithNotes(owner.agent);
    await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: friend.email });
    await ctx.db
      .update(card)
      .set({ state: 'review', reps: 9, stability: 30, difficulty: 3 })
      .where(eq(card.noteId, notes[0].id));
    const [asset] = await ctx.db
      .insert(mediaAsset)
      .values({
        ownerId: owner.id,
        type: 'image',
        provider: 'ai',
        licence: 'AI-generated',
        aiGenerated: true,
      })
      .returning();
    await ctx.db.update(note).set({ imageAssetId: asset!.id }).where(eq(note.id, notes[0].id));

    const copy = await friend.agent.post(`/api/shared-decks/${deck.id}/copy`).send({});
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({
      name: 'Shared deck',
      counts: { notes: 2, cards: 2, new: 2, due: 0 },
    });

    const mine = await friend.agent.get(`/api/notes?deckId=${copy.body.id}`);
    expect(mine.body.total).toBe(2);
    const brot = mine.body.items.find((n: { german: string }) => n.german === 'Brot');
    expect(brot.cards[0]).toMatchObject({ state: 'new' });
    expect(brot.examples).toHaveLength(1);
    expect(brot.imageAssetId).toBeNull(); // the owner's private AI image is not shared
    expect(brot.id).not.toBe(notes[0].id);

    // the friend can now edit their copy, and the original is untouched
    expect(
      (await friend.agent.patch(`/api/notes/${brot.id}`).send({ english: 'my bread' })).status,
    ).toBe(200);
    expect((await owner.agent.get(`/api/notes/${notes[0].id}`)).body.english).toBe('bread');
    // a second copy gets a free name
    const second = await friend.agent.post(`/api/shared-decks/${deck.id}/copy`).send({});
    expect(second.body.name).toBe('Shared deck (copy)');
  });

  it('stops access when unshared, when the recipient leaves, or when the owner deletes the deck', async () => {
    const owner = await ctx.createUser();
    const friend = await ctx.createUser();
    const { deck } = await deckWithNotes(owner.agent);
    const share = (
      await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: friend.email })
    ).body;
    expect((await owner.agent.get(`/api/decks/${deck.id}/shares`)).body).toHaveLength(1);
    expect((await friend.agent.get(`/api/shared-decks/${deck.id}`)).status).toBe(200);

    expect((await owner.agent.delete(`/api/decks/${deck.id}/shares/${share.id}`)).status).toBe(204);
    expect((await friend.agent.get(`/api/shared-decks/${deck.id}`)).status).toBe(404);
    expect((await friend.agent.get(`/api/shared-decks/${deck.id}/notes`)).status).toBe(404);
    expect((await friend.agent.post(`/api/shared-decks/${deck.id}/copy`).send({})).status).toBe(
      404,
    );

    await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: friend.email });
    expect((await friend.agent.delete(`/api/shared-decks/${deck.id}`)).status).toBe(204);
    expect((await friend.agent.get('/api/shared-decks')).body).toHaveLength(0);

    await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: friend.email });
    await owner.agent.delete(`/api/decks/${deck.id}`);
    expect((await friend.agent.get('/api/shared-decks')).body).toHaveLength(0);
  });

  it('validates the target: unknown email, yourself, and duplicates are handled', async () => {
    const owner = await ctx.createUser();
    const friend = await ctx.createUser();
    const { deck } = await deckWithNotes(owner.agent);
    expect(
      (await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: 'nobody@example.com' }))
        .status,
    ).toBe(404);
    expect(
      (await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: owner.email })).status,
    ).toBe(400);
    expect(
      (await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: friend.email })).status,
    ).toBe(201);
    expect(
      (await owner.agent.post(`/api/decks/${deck.id}/shares`).send({ email: friend.email })).status,
    ).toBe(201);
    expect((await owner.agent.get(`/api/decks/${deck.id}/shares`)).body).toHaveLength(1);
    // a stranger cannot manage someone else's shares
    expect((await friend.agent.get(`/api/decks/${deck.id}/shares`)).status).toBe(404);
    expect(
      (await friend.agent.post(`/api/decks/${deck.id}/shares`).send({ email: owner.email })).status,
    ).toBe(404);
  });
});

describe('share links', () => {
  it('previews and accepts a link; revoked and expired links stop working', async () => {
    const owner = await ctx.createUser();
    const friend = await ctx.createUser();
    const { deck } = await deckWithNotes(owner.agent);

    const link = (
      await owner.agent.post(`/api/decks/${deck.id}/share-links`).send({ expiresInDays: 3 })
    ).body;
    expect(link.token).toEqual(expect.any(String));
    const listed = await owner.agent.get(`/api/decks/${deck.id}/share-links`);
    expect(JSON.stringify(listed.body)).not.toContain(link.token); // the token is only returned once

    const preview = await friend.agent.get(`/api/share-links/${link.token}`);
    expect(preview.body).toMatchObject({
      deckName: 'Shared deck',
      noteCount: 2,
      alreadyAccepted: false,
    });
    expect((await friend.agent.get(`/api/shared-decks/${deck.id}`)).status).toBe(404); // preview does not grant access

    const accepted = await friend.agent.post(`/api/share-links/${link.token}/accept`).send({});
    expect(accepted.status).toBe(201);
    expect((await friend.agent.get(`/api/shared-decks/${deck.id}/notes`)).body.total).toBe(2);
    expect((await friend.agent.get(`/api/share-links/${link.token}`)).body.alreadyAccepted).toBe(
      true,
    );

    // the owner cannot accept their own link
    expect((await owner.agent.post(`/api/share-links/${link.token}/accept`).send({})).status).toBe(
      400,
    );

    // revoking prevents new people; the already accepted share stays until removed
    await owner.agent.delete(`/api/decks/${deck.id}/share-links/${link.id}`);
    const third = await ctx.createUser();
    expect((await third.agent.get(`/api/share-links/${link.token}`)).status).toBe(404);
    expect((await third.agent.post(`/api/share-links/${link.token}/accept`).send({})).status).toBe(
      404,
    );

    const link2 = (await owner.agent.post(`/api/decks/${deck.id}/share-links`).send({})).body;
    await ctx.db
      .update(deckShareLink)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(deckShareLink.id, link2.id));
    expect((await third.agent.get(`/api/share-links/${link2.token}`)).status).toBe(404);
    expect((await third.agent.get('/api/share-links/garbage')).status).toBe(404);
  });

  it('requires sign-in', async () => {
    const owner = await ctx.createUser();
    const { deck } = await deckWithNotes(owner.agent);
    const link = (await owner.agent.post(`/api/decks/${deck.id}/share-links`).send({})).body;
    const { default: request } = await import('supertest');
    expect((await request(ctx.app).get(`/api/share-links/${link.token}`)).status).toBe(401);
    expect((await request(ctx.app).get('/api/shared-decks')).status).toBe(401);
  });
});

describe('cross-user isolation of decks, notes and cards', () => {
  it("never exposes or modifies another user's resources (404, never 403)", async () => {
    const alice = await ctx.createUser();
    const bob = await ctx.createUser();
    const { deck, notes } = await deckWithNotes(alice.agent, 'Alice only');
    const bobDeck = (await bob.agent.post('/api/decks').send({ name: 'Bob deck' })).body;

    expect((await bob.agent.get(`/api/decks/${deck.id}`)).status).toBe(404);
    expect((await bob.agent.patch(`/api/decks/${deck.id}`).send({ name: 'x' })).status).toBe(404);
    expect((await bob.agent.delete(`/api/decks/${deck.id}`)).status).toBe(404);
    expect((await bob.agent.post(`/api/decks/${deck.id}/reverse-cards`)).status).toBe(404);
    expect((await bob.agent.get(`/api/notes/${notes[0].id}`)).status).toBe(404);
    expect((await bob.agent.patch(`/api/notes/${notes[0].id}`).send({ english: 'x' })).status).toBe(
      404,
    );
    expect((await bob.agent.delete(`/api/notes/${notes[0].id}`)).status).toBe(404);
    expect(
      (await bob.agent.post('/api/notes').send({ deckId: deck.id, german: 'x', english: 'y' }))
        .status,
    ).toBe(404);
    expect((await bob.agent.get(`/api/notes?deckId=${deck.id}`)).body.total).toBe(0);
    expect((await bob.agent.get('/api/decks')).body.map((d: { id: string }) => d.id)).toEqual([
      bobDeck.id,
    ]);
    expect((await bob.agent.get('/api/notes/duplicates?lemma=Brot')).body.duplicates).toHaveLength(
      0,
    );

    // bulk actions: a foreign id fails the whole request and changes nothing
    const mixed = (
      await bob.agent
        .post('/api/notes')
        .send({
          deckId: bobDeck.id,
          german: 'Käse',
          english: 'cheese',
          wordType: 'noun',
          article: 'der',
        })
    ).body;
    for (const action of [
      { action: 'delete', noteIds: [mixed.id, notes[0].id] },
      { action: 'move', noteIds: [mixed.id, notes[0].id], deckId: bobDeck.id },
      { action: 'add_tags', noteIds: [mixed.id, notes[0].id], tags: ['pwned'] },
      { action: 'suspend', noteIds: [mixed.id, notes[0].id], suspended: true },
    ]) {
      expect((await bob.agent.post('/api/notes/bulk').send(action)).status).toBe(404);
    }
    expect((await bob.agent.get(`/api/notes/${mixed.id}`)).body.tags).toEqual([]);
    // moving own note into someone else's deck
    expect(
      (
        await bob.agent
          .post('/api/notes/bulk')
          .send({ action: 'move', noteIds: [mixed.id], deckId: deck.id })
      ).status,
    ).toBe(404);
    expect((await bob.agent.patch(`/api/notes/${mixed.id}`).send({ deckId: deck.id })).status).toBe(
      404,
    );

    // alice's data is intact
    const intact = await alice.agent.get(`/api/notes/${notes[0].id}`);
    expect(intact.body).toMatchObject({ english: 'bread', tags: ['food'], deckId: deck.id });
    expect(intact.body.cards[0].suspended).toBe(false);
    expect(
      await ctx.db
        .select()
        .from(card)
        .where(and(eq(card.ownerId, alice.id), eq(card.suspended, true))),
    ).toHaveLength(0);
  });
});
