import { Card, PageHeader } from '@/components/ui/card';

const SOURCES = [
  {
    name: 'Wiktionary (English and German editions)',
    use: 'Article, plural, verb forms and translations, via kaikki.org extracts.',
    licence: 'CC BY-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
  },
  {
    name: 'Tatoeba',
    use: 'Example sentences and their translations. Each example shows its sentence number and author.',
    licence:
      'CC BY 2.0 FR (sentences); recordings carry their own licence, shown next to the audio',
    url: 'https://tatoeba.org/',
  },
  {
    name: 'Wikimedia Commons',
    use: 'Pronunciation recordings and images. Author and licence are stored with every file.',
    licence: 'Per file (CC BY, CC BY-SA, CC0, public domain)',
    url: 'https://commons.wikimedia.org/',
  },
  {
    name: 'Openverse',
    use: 'Openly licensed images. Author and licence are shown with every image.',
    licence: 'Per image',
    url: 'https://openverse.org/',
  },
  {
    name: 'Unsplash (optional)',
    use: 'Photos, shown from Unsplash directly and credited to the photographer.',
    licence: 'Unsplash License',
    url: 'https://unsplash.com/license',
  },
  {
    name: 'Your own Anki packages',
    use: 'Pictures from decks you imported. Only you can see them. Recordings are not imported.',
    licence: 'As stated in the package, otherwise unknown',
    url: 'https://docs.ankiweb.net/exporting.html',
  },
];

export function AttributionsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Sources and licences"
        description="Everything in this app that is not yours comes from an open source. Frequency-based levels are estimates, not official CEFR levels."
      />
      <ul className="space-y-3">
        {SOURCES.map((s) => (
          <li key={s.name}>
            <Card>
              <h2 className="font-semibold">
                <a
                  href={s.url}
                  className="inline-flex min-h-11 items-center underline"
                  rel="noreferrer noopener"
                  target="_blank"
                >
                  {s.name}
                </a>
              </h2>
              <p className="text-muted">{s.use}</p>
              <p className="text-sm">Licence: {s.licence}</p>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
