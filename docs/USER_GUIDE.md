# User guide

German Vocabulary Studio is a private app for learning German words with cards. You add words, the app looks up the facts, and it asks you again just before you would forget.

## First steps

1. Open the invite link you were given and create your account. Each link works once.
2. On an iPad or iPhone, open the app in Safari, tap **Share**, then **Add to Home Screen**. Start it from there from now on. This is needed for studying without a connection.
3. Go to **Decks** and create your first deck.
4. Go to **Settings** and check your time zone and how many new cards you want per day. Ten is plenty at the start.

## Adding words

Open **Add**, type a German word, phrase or sentence, and press **Prepare card**. The app fills in the article, plural, translation and example sentences. Under every field you see where the information comes from.

- Nothing is saved before you press **Save note**.
- If the app is not sure, it says so and asks you to tick **I checked this…**. It never guesses an article or a plural.
- Some words are spelled the same but are different words: der See (lake) and die See (sea). The app then names the other one. Type the word with its article to choose. Example sentences for such words are only added if you tick them.
- After saving you can add a recording and a picture. Recordings are always spoken by real people. If there is none, the card stays silent.

You can also write a note yourself: open a deck and choose **Add note**.

**From a text:** open **Practice → Text reader**, paste a German text and press **Find new words**. Words that are not in your decks are marked. Tap one to see its meaning and make a card with the sentence it stands in. The server does not store the text.

**From Anki or a spreadsheet:** open **Settings → Import & export** and choose an `.apkg` or `.csv` file. You see a preview and decide what happens with duplicates before anything is added. Up to five files can wait for your decision at a time, and each is removed after a week.

## Studying

Open **Study**. Think of the answer, turn the card, then rate yourself honestly:

| Rating    | When                                 | Key |
| --------- | ------------------------------------ | --- |
| **Again** | You did not know it                  | 1   |
| **Hard**  | You knew it, but it took real effort | 2   |
| **Good**  | You knew it                          | 3   |
| **Easy**  | You knew it at once                  | 4   |

The time under each button shows when the card comes back.

- **Touch:** tap the card to turn it. Swiping left means Hard and swiping right means Easy. You can change both in Settings.
- **Keyboard:** Space or Enter turns the card, Z takes back the last rating, and the left arrow shows the previous card. The keys 1 to 4 and Z can be switched off in Settings, for example if you use speech input.
- **Wrong tap?** Press **Undo**. The rating is removed as if it had not happened.

You can also type the answer instead of only thinking of it: switch on **Typing mode** in **Settings → Learning tools**. The app compares your answer letter by letter and suggests a rating. You still decide.

**Personal schedule:** after about 400 answers on later days, open **Settings → Study & display** and press **Check my answers**. If a schedule made from your own answers would fit you better, the app shows the old and the new intervals. You decide whether to use it, and you can go back at any time.

## Practice

Practice never changes when your cards come back, so you can do as much or as little as you like.

- **Article trainer:** quick rounds of der, die and das with your own nouns.
- **Listening drill:** hear a sentence and type it. It needs words that have a sentence recording.
- **Confusable words:** words you mix up, side by side, with a short quiz.
- **Difficult words:** help with words you keep forgetting, for example a memory hook or splitting the note.
- **Text reader:** see above.

Every tool can be switched off in **Settings → Learning tools**.

## Studying without a connection

1. Open **Settings → Offline** while you are online and download the decks you want.
2. Wait until no pictures or recordings are left to download.
3. Study as usual. Your answers are stored on the device and sent when the connection is back. The page shows how many are waiting.

Some pictures and recordings may not be stored because of their licence. The card tells you so. Answers from typing and practice exercises need a connection to be counted; ratings do not.

**Before you sign out**, connect once so that waiting answers are sent. Signing out removes your words from the device. Answers that were not sent stay there until you sign in again.

## Sharing a deck

Open a deck and choose **Share**. Enter the email address of someone who already has an account, or create a link that works for seven days. Others can read and copy your notes. They cannot change them and never see your progress.

## Progress

**Home** shows what is due today, your streak and the current week. **Stats** shows your reviews, how much you remember, and which words are hardest. All numbers come from your real answers. The weekly report sums up one week. If you like, one day off per week does not break your streak (**Settings → Learning tools**).

## Your data

- **Settings → Import & export** has a personal backup with everything that is yours, and exports for spreadsheets and Anki. Make a backup now and then.
- The backup zip is your own copy. The app cannot read it back in yet, but it can import the CSV export and Anki files.
- **Settings → Account & security** lets you change your password, sign out other devices and delete your account. Deleting removes all your data at once.

## If something does not work

| Problem                              | What helps                                                                                           |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| No sound on the iPad                 | Turn the volume up and check silent mode. Not every word has a recording.                            |
| The app does not open offline        | Start it from the Home Screen icon, and open it once while online first.                             |
| “Several analysed files are waiting” | Open **Settings → Import & export**, then import or discard one of the listed files.                 |
| “Too many requests”                  | Wait a little. After many failed sign-ins it can take 15 minutes.                                    |
| Automatic additions are missing      | The administrator has not set up an AI provider, or today's limit is used up. Everything else works. |
| Forgotten password                   | Ask the administrator, who can give you a new one. Change it after signing in.                       |

## For the administrator

- **Invites:** create single-use links under **Settings → Invites**. You can revoke a link as long as nobody has used it.
- **AI providers** (optional) are set up under **Settings → AI providers**. Each has a daily limit per person. The start value is 100 answers, which protects you from surprising bills. An answer counts as soon as the provider has sent it, even if the app could not use it.
- **Forgotten passwords:** the app sends no e-mail. A command on the server sets a new one, see [DEPLOYMENT.md](DEPLOYMENT.md#forgotten-password).
- **Dictionary:** without it, articles and plurals have to be typed by hand. See [DEPLOYMENT.md](DEPLOYMENT.md#dictionary-data) for loading it, and for updates and backups.
