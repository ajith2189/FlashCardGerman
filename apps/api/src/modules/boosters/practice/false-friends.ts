/**
 * German words that look like an English word with a different meaning. Hand-written and deliberately short: only
 * well-known cases, only German lemmas, no article, plural or translation that would be shown as a fact about a card.
 * [German word, the English word it looks like, the German word for that English word]
 * A pair is shown only if BOTH German words are among the user's own words.
 */
export const FALSE_FRIENDS: readonly (readonly [german: string, english: string, meant: string])[] =
  [
    ['bekommen', 'become', 'werden'],
    ['wer', 'where', 'wo'],
    ['wo', 'who', 'wer'],
    ['also', 'also', 'auch'],
    ['fast', 'fast', 'schnell'],
    ['bald', 'bald', 'kahl'],
    ['brav', 'brave', 'mutig'],
    ['aktuell', 'actual', 'tatsächlich'],
    ['eventuell', 'eventually', 'schließlich'],
    ['sensibel', 'sensible', 'vernünftig'],
    ['spenden', 'spend', 'ausgeben'],
    ['winken', 'wink', 'zwinkern'],
    ['chef', 'chef', 'koch'],
    ['gift', 'gift', 'geschenk'],
    ['handy', 'handy', 'praktisch'],
    ['brief', 'brief', 'kurz'],
    ['art', 'art', 'kunst'],
    ['kind', 'kind', 'nett'],
    ['rat', 'rat', 'ratte'],
    ['rente', 'rent', 'miete'],
    ['mappe', 'map', 'karte'],
    ['menü', 'menu', 'speisekarte'],
    ['fabrik', 'fabric', 'stoff'],
    ['gymnasium', 'gymnasium', 'turnhalle'],
    ['kaution', 'caution', 'vorsicht'],
    ['igel', 'eagle', 'adler'],
    ['billion', 'billion', 'milliarde'],
  ];
