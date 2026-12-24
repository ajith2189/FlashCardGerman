/**
 * Topic index for recommendations: which German words belong to which category (MASTER_PROMPT §13).
 *
 * This is a hand-written word list ONLY. It holds no article, plural or meaning: those always come from the
 * dictionary, and a word the dictionary does not contain (or has no clear gender for) is never recommended.
 * Nouns are capitalised, verbs are infinitives. The spelling must match the dictionary lemma exactly.
 */
import { CATEGORIES, normalizeLemma } from '@gvs/shared';

export type Category = (typeof CATEGORIES)[number];

const w = (words: string) => words.trim().split(/\s+/);

export const TOPIC_WORDS: Record<Category, string[]> = {
  'Survival in Germany': w(`
    Hilfe Arzt Ärztin Apotheke Krankenhaus Notfall Polizei Ausweis Reisepass Anmeldung Termin Formular
    Unterschrift Adresse Wohnung Miete Vermieter Schlüssel Versicherung Krankenkasse Konto Bank Steuer Amt
    Rathaus Toilette Eingang Ausgang Telefon Brief Post Müll Heizung Strom Rechnung Schmerz Medikament
    helfen anmelden unterschreiben ausfüllen verstehen brauchen mieten`),
  'Everyday German': w(`
    Tag Woche Monat Jahr Uhr Stunde Morgen Abend Nacht Wetter Familie Freund Freundin Kind Mutter Vater
    Bruder Schwester Haus Zimmer Küche Bett Tisch Stuhl Tür Fenster Wasser Zeit Name Handy Hund Katze
    heute morgen gestern immer oft gut schlecht neu alt groß klein warm kalt müde schön`),
  'Shopping and supermarkets': w(`
    Supermarkt Geschäft Laden Markt Kasse Preis Geld Euro Angebot Tüte Einkaufswagen Bäckerei Metzgerei
    Flasche Packung Dose Pfand Quittung Kleidung Hose Hemd Schuh Jacke Größe Farbe Kunde Verkäufer
    kaufen einkaufen bezahlen kosten verkaufen umtauschen billig teuer geöffnet geschlossen`),
  'Restaurants and food': w(`
    Restaurant Speisekarte Kellner Kellnerin Essen Getränk Frühstück Mittagessen Abendessen Brot Brötchen
    Butter Käse Milch Ei Fleisch Fisch Huhn Wurst Gemüse Obst Apfel Banane Kartoffel Tomate Zwiebel Salat
    Suppe Reis Nudel Kuchen Zucker Salz Pfeffer Kaffee Tee Bier Wein Saft Teller Glas Messer Gabel Löffel
    Trinkgeld essen trinken bestellen schmecken kochen backen lecker hungrig durstig vegetarisch`),
  University: w(`
    Universität Hochschule Student Studentin Studium Vorlesung Seminar Prüfung Klausur Note Semester Professor
    Professorin Bibliothek Mensa Hausarbeit Abschluss Fach Buch Heft Stift Computer Wissenschaft Forschung
    Aufgabe Übung Kurs Stundenplan Studienplatz studieren lernen lesen schreiben bestehen forschen erklären`),
  Transportation: w(`
    Zug Bahnhof Bahn Bus Haltestelle Straßenbahn Fahrkarte Ticket Gleis Abfahrt Ankunft Verspätung Flughafen
    Flugzeug Auto Fahrrad Straße Ampel Kreuzung Fahrplan Koffer Reise Weg Stadt Taxi Fahrer Führerschein
    fahren fliegen reisen umsteigen einsteigen aussteigen ankommen abfahren abbiegen links rechts geradeaus`),
  Work: w(`
    Arbeit Beruf Firma Büro Chef Chefin Kollege Kollegin Kunde Gehalt Lohn Vertrag Bewerbung Lebenslauf
    Vorstellungsgespräch Stelle Pause Urlaub Besprechung Aufgabe Projekt Erfahrung Ausbildung Kündigung Team
    Feierabend arbeiten verdienen kündigen planen organisieren leiten arbeitslos selbstständig`),
  Conversation: w(`
    Gespräch Frage Antwort Meinung Idee Problem Grund Beispiel Thema Wort Satz Sprache Entschuldigung Danke
    sprechen sagen fragen antworten erzählen glauben meinen denken hoffen wissen einladen
    vielleicht natürlich eigentlich wirklich leider genau wichtig richtig falsch`),
  'Frequent verbs': w(`
    sein haben werden können müssen wollen sollen dürfen mögen machen gehen kommen geben nehmen sehen finden
    bleiben stehen liegen lassen bringen beginnen anfangen halten nennen zeigen führen folgen spielen leben
    wohnen schlafen aufstehen anrufen warten treffen suchen öffnen schließen vergessen`),
  'Grammar-related vocabulary': w(`
    mit nach bei seit von zu aus für durch gegen ohne um an auf in neben zwischen über unter vor hinter
    während wegen trotz weil dass wenn ob obwohl aber denn oder und sondern deshalb trotzdem
    Verb Artikel Mehrzahl Einzahl Zeitform`),
};

const byLemma = new Map<string, { lemma: string; category: Category }>();
// A word listed under two topics belongs to the first one in this order.
const ORDER: Category[] = [
  'Survival in Germany',
  'Restaurants and food',
  'Shopping and supermarkets',
  'Transportation',
  'University',
  'Work',
  'Conversation',
  'Everyday German',
  'Frequent verbs',
  'Grammar-related vocabulary',
];
for (const category of ORDER) {
  for (const lemma of TOPIC_WORDS[category]) {
    const key = normalizeLemma(lemma);
    if (!byLemma.has(key)) byLemma.set(key, { lemma, category });
  }
}

/** The listed topic of a word (key: normalizeLemma), if any. */
export const topicOf = (lemmaNormalised: string) => byLemma.get(lemmaNormalised);
export const topicEntries = () => [...byLemma.entries()].map(([key, v]) => ({ key, ...v }));

export const isCategory = (value: string | null): value is Category =>
  value !== null && (CATEGORIES as readonly string[]).includes(value);

/** Starter decks that state a topic (deck.starterKey -> category). */
export const STARTER_TOPICS: Record<string, Category> = {
  'everyday-german': 'Everyday German',
  university: 'University',
  shopping: 'Shopping and supermarkets',
  restaurant: 'Restaurants and food',
  transportation: 'Transportation',
  verbs: 'Frequent verbs',
};
