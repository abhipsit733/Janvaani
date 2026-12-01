# Janvaani

**This is a project done as part of the Scaler X Wispr Flow Hackathon 2026.**

**Speak your civic problem. Get a ticket you can check. Pay your municipal tax
without typing anything except your UPI PIN.**

**Live demo:** <https://janvaani-ashen.vercel.app>, resident app at `/`, staff
console at `/admin` (`admin` / `janvaani2026`). The hosted copy keeps data in
memory, so a restart can clear it; the Docker run below saves to `data/db.json`.


## Start it (one command)

```bash
docker compose up --build
```

Open **http://localhost:3000**, resident app at `/`, staff view at `/admin`.
No `.env`, no API key, no internet needed. No Docker? `npm start`
(Node 18+); there are **zero dependencies**.

The staff view asks for a username and password. Until you set `ADMIN_USERNAME`
and `ADMIN_PASSWORD` the demo pair is **`admin`** / **`janvaani2026`**; set your
own before anyone else can reach the console.

The three home-screen icons (`public/icon-180.png`, `icon-192.png`,
`icon-512.png`) are drawn in code by `src/icons.js`, so the app serves them even
if the files are not on disk. `npm run icons` writes the exact PNGs into
`public/` if you want them there.

## Try it in 60 seconds

The app starts with an empty desk, so the tax demo begins in the staff console:
raise a bill first, then find and pay it as the resident. The whole loop takes a
minute.

| What | Value (Example) |
| --- | --- |
| Mobile number | `9876543210` |
| Property | Ward 12 / House 45-B |
| Staff sign-in | `admin` / `janvaani2026` |

**Raise a bill:** open `/admin`, sign in, and use *Send a tax bill to a phone
number*: mobile `9876543210`, property `Ward 12 / House 45-B`, water tax, `₹680`,
and a due date a few days in the past so the late fee has something to work on.
The page confirms *SMS Sent Successfully!* and the bill appears under *Tax
records*.

**Report:** tap the big mic and say *"The streetlight near Gandhi Park in Ward 12
has been off for five days."* Janvaani reads the problem, place and urgency back,
you say yes and type `9876543210`, and it spells out your ticket number.

**Status:** put the same phone number and the ticket number Janvaani read out to
you, and you get the full timeline, including the cases where nothing happened.

**Pay tax:** enter the phone number, tap *Pay now* on the bill you just raised,
and the amount, late fee and total are read out before you pay.

**Start over:** *Reset demo data* in the staff console clears the complaints,
bills, receipts and remembered residents again, so the next person starts from a
clean desk.

## What actually works

- **Installs to the home screen** (manifest + service worker), so it behaves like
  an app without a store or a 40 MB download. Android: *Install app* in the top
  bar. iPhone: Share > *Add to Home Screen*.
- **Voice in, Hindi or English**, the browser's own speech recognition, so no
  account, no key, no per-minute cost.
- **Read back before acting**, problem, place, urgency, amounts and dates are
  spoken back and confirmed. Nothing is filed or paid before you say yes.
- **Six honest states**, Received, Acknowledged, Assigned, Work in progress,
  Resolved, and **No action yet**, so silence on a complaint becomes visible.
- **A staff console behind a password.** Sessions are random cookies, the
  password is stored only as a salted hash, and repeated wrong guesses are
  slowed down. The whole complaint book, every resident's history and the ward
  totals need the password; without signing in, a visitor can only open one
  number's own tickets, tax and receipts.
- **Every resident is remembered**, by mobile number, with what they filed,
  what they paid, and when they were last in touch, so staff can see the person
  behind a ticket instead of a bare number.
- **Staff can answer a ticket.** Open any complaint to read exactly what the
  resident said, see the whole history, move it to a new state and leave a note
  that the resident then sees when they check the ticket. **Resolved is final:**
  once a ticket is resolved it is read-only, and the resident's timeline turns
  fully green, so nobody can quietly move it back.
- **Phone + ticket lookup, both required**, so a ticket number alone cannot read a
  neighbour's complaint.
- **Tax bills from both ends.** A clerk can send a bill to any mobile number
  from the staff console, and the resident finds it under *Pay my tax* using
  that number. **Tax reminders with late-fee maths**, a simulated SMS, a mock UPI
  screen that produces a receipt, and a staff console that runs the reminder job.
- **Hindi is understood and spoken**, though the interface labels are English, and
  "kal" is assumed to mean tomorrow, the date is always read back to confirm.

## What is simulated

SMS is shown on screen (no gateway). The UPI screen is a mock: a button approves
the payment and the receipt is generated locally. The municipal backend is this
app, and the staff console just records what a clerk would do. Nothing here has
been tested with a real municipal API, real residents or real payments.

## Keep your PIN safe

Janvaani **never** asks for, listens for, repeats, displays or stores a PIN, OTP,
password or card number, that is why there is **no PIN field anywhere**. Every
spoken sentence passes through a guard (`src/upi.js`); if PIN/OTP wording with
digits appears, the sentence is discarded, never stored, and the resident is
warned out loud. The payment screen shows a disabled keypad and says to type the
PIN inside the resident's own UPI app.

## Browsers and the microphone

- **Microsoft Edge, Chrome or another Chromium browser.** Both ship the Web
  Speech API; Firefox and Safari do not. The app warms up the microphone (one
  permission prompt) before the first listen, so the first tap works instead of
  failing with "not allowed" or "network".
- **A secure address.** Browsers only allow the microphone on `localhost` or
  `https://`, so `http://192.168.1.5:3000` gets none, and the app says so.
- **Windows:** Settings > Privacy > Microphone > let desktop apps use it, or Edge
  refuses even on localhost.
- **Transcription needs the network**, Chrome sends audio to Google, Edge to
  Microsoft; it is not on-device. **Every answer can be typed**, so the app works
  without a microphone.

## How it is put together

No frameworks, no build step, no dependencies:

`server.js` is the HTTP server and API, `src/` is the logic (storage,
text, extraction, complaints, tax, the PIN guard, icons) and `public/` is the app
itself, with `install.js` (install button, offline cache, microphone warm-up),
`sw.js` (offline cache) and `data/seed.json` (the empty starting data that Reset
demo data restores).

`src/extract.js` matches Hindi and English words per problem type, pulls out
urgency, ward and landmark, and scores its confidence; a low score makes it ask
again, then offer tappable choices. `OPENAI_API_KEY` is optional: a model may only
fill gaps, and a slow call falls back to the rule-based answer after 4.5 seconds.

`src/auth.js` is the staff password and session cookie, `src/users.js` keeps one
row per resident, and `src/store.js` holds the data. Everything the app knows
lives in one JSON file at `data/db.json`, written atomically: residents,
complaints, tax records, receipts and the staff password hash. If the folder is
read-only the app keeps data in memory and keeps running. The staff view has a
**Reset demo data** button.

One thing worth knowing before a public launch: a JSON file needs a server with
a disk that stays put (a container, a VPS, Docker). Hosts that wipe the disk
between requests will lose data, so move `src/store.js` onto a real database
before you rely on it there. The rest of the app does not change.

## Environment variables

All optional. See `.env.example`.

| Variable | Why you might set it |
| --- | --- |
| `ADMIN_USERNAME` | The staff console username. Default `admin` (demo). **Set this.** |
| `ADMIN_PASSWORD` | The staff console password. Default `janvaani2026` (demo). **Set this.** |
| `PORT` | Change the port (default `3000`) |
| `DATA_DIR` | Move the data file (default `./data`) |
| `OPENAI_API_KEY` | Optional smarter understanding. **Not needed.** |
| `OPENAI_MODEL` | Defaults to `gpt-4o-mini` |
