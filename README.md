# Family chore chart

A small website for a family's weekly chores, allowance and calendar. Each person signs in with their own name and password.

- **Kids** tick their own chores, use their monthly mulligan, say when they're done, spin the prize wheel after a full week, answer Knowledge questions, and offer to take over a chore on Sundays, and ask for something to go on the calendar. They see everyone's progress. They can't change setup, approve weeks, or tick for someone else.
- **Parents** do everything, including approving weeks, recording payments, answering calendar requests, events and setup. A request goes on the calendar only when a parent says yes.

GitHub Pages serves these files. Firebase holds the logins and the saved chores. **Keep names, logins and passwords out of this repository, because it is public.**

## Set up

Firebase (console.firebase.google.com), on the free Spark plan:

1. Create a project. Google Analytics isn't needed.
2. **Firestore Database**: create a database in production mode. On its **Rules** tab, paste your filled-in copy of `firestore.rules` and publish. Only the two login lists near the top change.
3. **Authentication**: turn on the **Email/Password** sign-in method. Under **Settings**, then **User actions**, turn off letting people create or delete accounts.
4. **Authentication**, then **Users**: add one user per person. The address is their short name plus `@example.com`, such as `dad@example.com`, and must match the rules. Choose a different password for each person.
5. **Project settings**, then **Your apps**: add a web app (no Firebase Hosting). Copy the settings it shows and paste them over the line in `firebase-config.txt`. Those settings only say which project to use, so they can be public. The logins and `firestore.rules` protect the data.

GitHub:

6. **Settings**, then **Pages**: deploy from a branch, `main`, folder `/ (root)`.

Then open the site, sign in as a parent, type the kids' names in the same order as their logins in the rules, and pick the Monday the first week starts. The family name typed there shows at the top of the site. All of it is saved in Firebase, not here.

## Alerts on phones and tablets (optional)

A family can use a script that is already running for another family: paste its address on the site under **Setup**, **Alerts**, and skip to step 5. Both families then share its limit of 60 alerts an hour. Otherwise:

1. At script.google.com, start a new project, paste all of `alerts-script.gs` over what is there, and save.
2. **Deploy**, then **New deployment**, type **Web app**. Execute as **Me**, access **Anyone**. Allow it when Google asks.
3. Back in the editor, choose `doGet` at the top and press **Run** once. Until then the address can answer "You need access".
4. Copy the web app address and paste it on the site under **Setup**, **Alerts**.
5. On each phone or tablet, sign in and tap **Turn on alerts here** at the bottom of Chores. An iPhone or iPad needs iOS 16.4 or later, with the site added to the home screen and opened from there. On any phone, add the site to the home screen first, then turn alerts on, because the added site starts afresh.

Messages are locked for one device before they leave the page, so the script can't read them.

## Knowledge questions

Parents add them on the site under **Setup**, **Knowledge questions**, one at a time or pasted in, one to a line: `subject | question | right answer | wrong | wrong | wrong`. They are saved in Firebase, never in this repository. A kid can read a question only once its clock has started, and the answer only after giving their own.

**Forgotten password:** delete that user in Firebase and add them again with the same address. Their chores and money stay.

## Files

| File | What it does |
|---|---|
| `main.js` | Sign-in, and finding out who signed in |
| `app.js` | The chart itself |
| `extras.js` | The prize wheel and chores that change hands |
| `alerts.js`, `sw.js` | Alerts on phones and tablets |
| `alerts-script.gs` | Passes alerts on, from a parent's own Google account |
| `store.js` | Saving to Firestore |
| `firestore.rules` | Who may read and change what (template) |
| `vendor/` | Firebase JavaScript SDK 13.5.1, Apache License 2.0, unchanged except for local import paths |
| `img/` | `prize.svg`, a drawing made for this site |
| `fonts/` | Grandstander and Atkinson Hyperlegible, SIL Open Font License |
| `tests/` | Checks of `firestore.rules`, run by GitHub on every change |
