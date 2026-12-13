import { describe, expect, it } from 'vitest';
import { classifyLicence } from '../../src/modules/media/licence.js';
import {
  createCommonsAudioProvider,
  parseCommonsAudio,
} from '../../src/modules/media/providers/commons-audio.js';
import { parseCommonsImages } from '../../src/modules/media/providers/commons-images.js';
import { parseOpenverse } from '../../src/modules/media/providers/openverse.js';
import { parseUnsplash } from '../../src/modules/media/providers/unsplash.js';
import { parseForvo } from '../../src/modules/media/providers/forvo.js';
import { createCandidateSigner } from '../../src/modules/media/candidates.js';
import { sniffAudio } from '../../src/modules/media/audio-format.js';
import { parseRange } from '../../src/modules/media/index.js';
import { createSafeFetch } from '../../src/security/safe-fetch.js';
import { createFakeInternet, fixture, MP3_BYTES, OGG_BYTES } from './harness.js';

const json = (name: string) => JSON.parse(fixture(name));

describe('licence classification', () => {
  it('accepts clear Creative Commons licences and public domain, tagging NC', () => {
    expect(classifyLicence('CC BY-SA 3.0')).toMatchObject({ nc: false });
    expect(classifyLicence('CC BY-SA 3.0')?.licenceUrl).toBe(
      'https://creativecommons.org/licenses/by-sa/3.0/',
    );
    expect(classifyLicence('CC BY 2.0 FR')).toMatchObject({ nc: false, licence: 'CC BY 2.0 FR' });
    expect(classifyLicence('CC BY-NC 4.0')).toMatchObject({ nc: true });
    expect(classifyLicence('CC BY-NC-SA 3.0')).toMatchObject({ nc: true });
    expect(classifyLicence('CC0')).toMatchObject({ licence: 'CC0 1.0', nc: false });
    expect(classifyLicence('Public domain')).toMatchObject({ nc: false });
  });

  it('rejects empty, unknown, ND and non-free licences', () => {
    for (const bad of [
      '',
      '   ',
      null,
      undefined,
      'Fair use',
      'GFDL',
      'All rights reserved',
      'CC BY-ND 4.0',
      'CC BY-NC-ND 4.0',
    ])
      expect(classifyLicence(bad as string), String(bad)).toBeNull();
  });
});

describe('Wikimedia Commons audio', () => {
  it('parses licence, author, MP3 derivative and tags NC / conversion needs', () => {
    const out = parseCommonsAudio(json('commons-audio.json'), 'Brot');
    expect(out.map((c) => c.providerRef)).toEqual(['File:De-Brot.ogg', 'File:De-at-Brot.ogg']);
    const [mp3, ogg] = out;
    expect(mp3).toMatchObject({
      author: 'Kampy',
      licence: 'CC BY-SA 3.0',
      mime: 'audio/mpeg',
      ncLicence: false,
      exactText: 'Brot',
      language: 'de',
      source: {
        url: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/4/47/De-Brot.ogg/De-Brot.ogg.mp3',
        needsConversion: false,
      },
    });
    expect(mp3!.attribution).toContain('Kampy');
    expect(ogg).toMatchObject({ ncLicence: true, mime: 'audio/ogg', author: 'Speaker & Co' });
    expect(ogg!.source.needsConversion).toBe(true);
  });

  it('never offers a file whose name is not exactly the word', () => {
    expect(parseCommonsAudio(json('commons-audio.json'), 'Brotzeit')).toEqual([]);
    expect(parseCommonsAudio(json('commons-audio.json'), 'brot')).toEqual([]);
  });

  it('only searches words, with exact titles, on the Commons host', async () => {
    const net = createFakeInternet();
    const p = createCommonsAudioProvider({ safeFetch: net.safeFetch });
    expect(await p.search({ text: 'Das Brot ist frisch.', kind: 'sentence' })).toEqual([]);
    expect(await p.search({ text: 'a|b', kind: 'word' })).toEqual([]);
    expect(net.calls).toHaveLength(0);
    const found = await p.search({ text: 'Brot', kind: 'word' });
    expect(found).toHaveLength(2);
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0]!.url.hostname).toBe('commons.wikimedia.org');
    expect(net.calls[0]!.url.searchParams.get('titles')).toBe(
      'File:De-Brot.ogg|File:De-at-Brot.ogg|File:De-ch-Brot.ogg',
    );
    expect(net.calls[0]!.headers.get('user-agent')).toContain('German');
  });
});

describe('images', () => {
  it('Commons: needs licence, author and a link; NC and unknown are dropped; relevance order kept', () => {
    const out = parseCommonsImages(json('commons-images.json'));
    expect(out.map((c) => c.providerRef)).toEqual(['File:Brot erstes.png', 'File:Brot gut.jpg']);
    expect(out[1]).toMatchObject({
      author: 'Anna Beispiel',
      licence: 'CC BY-SA 4.0',
      hotlinkOnly: false,
      altText: 'A loaf of bread',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Brot_gut.jpg',
    });
    expect(out[1]!.attribution).toContain('Anna Beispiel');
  });

  it('Openverse: creator and licence are mandatory, NC dropped, attribution kept', () => {
    const out = parseOpenverse(json('openverse.json'));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      provider: 'openverse',
      author: 'Nikchick',
      licence: 'CC BY-SA 2.0',
      authorUrl: 'https://www.flickr.com/photos/nikchick',
    });
    expect(out[0]!.attribution).toContain('French bread');
  });

  it('Unsplash: hotlink only, never cacheable, attribution with utm links', () => {
    const out = parseUnsplash(json('unsplash.json'), 'german-vocabulary-studio');
    expect(out).toHaveLength(1);
    const c = out[0]!;
    expect(c).toMatchObject({
      hotlinkOnly: true,
      cachingAllowed: false,
      attribution: 'Photo by Annie Spratt on Unsplash',
      licence: 'Unsplash License',
      fullUrl: 'https://images.unsplash.com/photo-1?w=1080',
    });
    expect(c.authorUrl).toBe(
      'https://unsplash.com/@anniespratt?utm_source=german-vocabulary-studio&utm_medium=referral',
    );
    expect(c.sourceUrl).toContain('utm_medium=referral');
    expect(c.source.downloadLocation).toContain('/download');
  });
});

describe('Forvo', () => {
  it('offers exact words only, tagged NC and not storable', () => {
    const out = parseForvo(json('forvo.json'), 'Brot');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ncLicence: true, cachingAllowed: false, author: 'speaker1' });
  });
});

describe('candidate ids', () => {
  const s = createCandidateSigner('x'.repeat(40));
  const payload = {
    t: 'image' as const,
    c: {
      provider: 'openverse',
      providerRef: '1',
      thumbUrl: 'https://a.example/t',
      fullUrl: 'https://a.example/f',
      hotlinkOnly: false,
      width: null,
      height: null,
      altText: null,
      author: 'A',
      authorUrl: null,
      sourceUrl: 'https://a.example/s',
      licence: 'CC BY 4.0',
      attribution: 'x',
      cachingAllowed: true,
      source: { licenceUrl: null, downloadLocation: null },
    },
  };

  it('verifies for the same user only, and rejects tampering and expiry', () => {
    const id = s.sign(payload, 'user-1', 1_000);
    expect(s.verify(id, 'user-1', 2_000)).toEqual(payload);
    expect(() => s.verify(id, 'user-2', 2_000)).toThrow();
    expect(() => s.verify(id, 'user-1', 1_000 + 2 * 3_600_000)).toThrow();
    const [body, sig] = id.split('.') as [string, string];
    const forged = Buffer.from(
      JSON.stringify({
        p: { ...payload, c: { ...payload.c, fullUrl: 'https://evil.example/x' } },
        u: 'user-1',
        e: 9e15,
      }),
    ).toString('base64url');
    expect(() => s.verify(`${forged}.${sig}`, 'user-1')).toThrow();
    expect(() => s.verify(`${body}.AAAA`, 'user-1')).toThrow();
    expect(() => s.verify('garbage', 'user-1')).toThrow();
    expect(() => createCandidateSigner('y'.repeat(40)).verify(id, 'user-1', 2_000)).toThrow();
  });
});

describe('audio bytes, ranges and SSRF', () => {
  it('detects containers from bytes', () => {
    expect(sniffAudio(MP3_BYTES)).toBe('mp3');
    expect(sniffAudio(OGG_BYTES)).toBe('ogg');
    expect(sniffAudio(Buffer.from('<html>not audio</html>'))).toBeNull();
  });

  it('parses ranges', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-9', 100)).toEqual([0, 9]);
    expect(parseRange('bytes=90-', 100)).toEqual([90, 99]);
    expect(parseRange('bytes=-10', 100)).toEqual([90, 99]);
    expect(parseRange('bytes=50-500', 100)).toEqual([50, 99]);
    expect(parseRange('bytes=100-', 100)).toBe('invalid');
    expect(parseRange('bytes=9-2', 100)).toBe('invalid');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
  });

  it('providers can only download from their own hosts (allowlist and private networks)', async () => {
    const net = createFakeInternet();
    const p = createCommonsAudioProvider({ safeFetch: net.safeFetch });
    const evil = (url: string) =>
      ({
        ...parseCommonsAudio(json('commons-audio.json'), 'Brot')[0]!,
        source: { url, needsConversion: false },
      }) as never;
    await expect(p.fetchAudio(evil('https://evil.example/x.mp3'))).rejects.toThrow(/not allowed/);
    await expect(p.fetchAudio(evil('http://upload.wikimedia.org/x.mp3'))).rejects.toThrow(/https/);
    await expect(
      p.fetchAudio(evil('https://upload.wikimedia.org.evil.example/x.mp3')),
    ).rejects.toThrow();
    expect(net.calls).toHaveLength(0);
    // a host on the allowlist that resolves to a private address is refused too
    const guarded = createSafeFetch({
      fetchImpl: net.fetchImpl,
      resolve: async () => ['127.0.0.1'],
      userAgent: 'test',
    });
    await expect(
      createCommonsAudioProvider({ safeFetch: guarded }).fetchAudio(
        evil('https://upload.wikimedia.org/x.mp3'),
      ),
    ).rejects.toThrow(/not allowed/);
  });
});
