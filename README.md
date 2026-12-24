# ފިނިފެންމަގޭ (Finifenmaagey) – Ramadan Quiz

> **Version 2:** PIN login, weekly + grand prizes in MVR, spinning-wheel draw for ties, prize photos and automatic prize vouchers. See "Part 5" and "Upgrading" below.

A real website with a database. Family members open one link, pick their name, answer the day's questions and see a live leaderboard. You manage everything from `/admin.html`.

**Honest note:** this package is complete and was tested on a test server, but it is NOT online yet. It becomes a public website only after you follow the steps below (about 20 minutes, no coding).

---
## Part 1 – Put it online (Render + free Neon database)

Why two services? Render runs the website. Neon keeps the data safe. (Render's own free database is deleted after 30 days, so do not use it for Ramadan.)

### Step 1. Database (Neon)
1. Go to **neon.tech**, sign up (free), click **Create project**. Any name; pick the region nearest to you (Singapore).
2. On the project page click **Connect** and copy the **connection string** (starts with `postgresql://`). Keep it – this is your `DATABASE_URL`.

### Step 2. Put the code on GitHub
1. Make a free account at **github.com** → **New repository** → name `finifenmaagey` → **Private** → Create.
2. Click **uploading an existing file**, drag in everything from this folder (the folders `public`, `src`, `tests` and the files `server.js`, `package.json`, `package-lock.json`, `render.yaml`, `.env.example`). Do **not** upload `node_modules`. Click **Commit changes**.

### Step 3. Website (Render)
1. Go to **render.com**, sign up with GitHub.
2. **New +** → **Web Service** → pick your `finifenmaagey` repository.
3. Settings: Runtime **Node**, Build Command `npm install`, Start Command `npm start`, Instance type **Free**.
4. Under **Environment Variables** add:
   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the Neon string from Step 1 |
   | `ADMIN_USERNAME` | `admin` (or your choice) |
   | `ADMIN_PASSWORD` | a long password (8+ characters) – only you know it |
   | `SESSION_SECRET` | any long random text, 32+ characters |
   | `NODE_ENV` | `production` |
5. Click **Create Web Service**. After a few minutes you get a link like `https://finifenmaagey.onrender.com`. **That is the link you share on WhatsApp.**

### Step 4. Free plan sleeping
Render's free plan sleeps after ~15 minutes without visitors and takes ~30–60 seconds to wake. Data is never lost (it is in Neon). To avoid the wait during Ramadan either upgrade the Render web service to the cheapest paid plan (about $7/month) or use a free pinger such as **uptimerobot.com** to visit `https://YOUR-LINK/healthz` every 5 minutes.

---
## Part 2 – First-time setup (in `/admin.html`)
Open `https://YOUR-LINK/admin.html` and log in.
1. **ބައިވެރިން (Participants):** type the names, one per line, press Add.
2. **ޑިޒައިން (Look):** set **Ramadan day 1** (the first fasting day). This sets difficulty (days 1-5 easy … 26-30 championship) and which daily quote is shown. Upload your **logo** and your **Faruma font** (WOFF/WOFF2/TTF – you must have the font file; it is not bundled). Until then a built-in Thaana font is used.
3. **ސުވާލު އަޕްލޯޑު (Upload):** see Part 3.
4. **ޤުއޯޓް (Quotes):** 30 starter quotes are included (one per Ramadan day). **Please have a scholar check the Dhivehi wording and sources** before Ramadan, and edit anything needed.

## Part 3 – Uploading questions with Excel
1. Press **Excel template download**. Delete the 2 sample rows, fill your own. One row = one question.
2. Rules (also on the template's "Instructions" sheet):
   - Quiz Date `YYYY-MM-DD`, same date for all questions of one day. Question numbers 1,2,3… with no gaps.
   - Type `MCQ` → fill Option A–D and put the **letter** in Correct Answer. Type `Direct` → leave options empty, put the answer text, and other accepted spellings separated by `|`.
   - Points 1–10 (suggested: easy MCQ 1, direct 2, difficult 3, bonus 5).
   - Hint is optional: it unlocks only after the person taps the salawath counter (default 10 times; changeable).
3. Upload → the page shows errors in plain words, or a preview. Read the preview, then press **Publish**.
4. You can upload many days in one file, and days in advance. A day goes live automatically at **00:00 Maldives time** (decided by the server, not by phones).
5. The same file cannot be published twice by accident. To replace a day that has no submissions yet, tick "Replace". After people have submitted, edit single questions in **Schedule → Edit** (answers already given are re-marked automatically).

## Part 4 – Daily running
- **Disputed answer:** Submissions → pick the date → Review → change an answer to Correct/Wrong. The leaderboard updates at once.
- **Results to Excel:** Leaderboard → Export. **Backup:** Season/Backup → Download backup (do this weekly).
- **New season:** Season → type `RESET` → old data is archived (kept), leaderboard starts empty.

## Part 5 – PINs, prizes, draws and vouchers (Version 2)

### Upgrading an existing site (your data is kept)
1. Upload ALL files from this folder to your GitHub repository again (drag the folders `public`, `src`, `tests` and the files `server.js`, `package.json`, `package-lock.json`, `render.yaml`, `README.md`). Same names replace the old ones.
2. Render redeploys by itself. The database updates itself on start; nothing is erased.
3. **Important:** right after the upgrade nobody can log in until they have a PIN. Open `/admin.html` → **ބައިވެރިން / ޕިން** → press **Generate PINs for everyone without one**. Copy the list and send each person their own PIN privately (WhatsApp one-to-one). The list is shown only once; if someone forgets, press **New PIN** next to their name.

### PIN security (stops people playing as someone else)
- Participants choose their name AND type their 4-digit PIN. After that the phone remembers them (about 45 days) until they press "ބޭރުވޭ".
- 5 wrong PINs in a row locks that name for 30 minutes (then 12 hours, then 24 hours). The admin can press **Unlock**.
- PINs are stored scrambled; even the admin cannot read them later. People can change their own PIN (it signs out their other devices).
- Honest limit: a PIN protects against casual impersonation. It cannot stop someone who is *given* the PIN by its owner.

### Prizes and draws (admin tab **ޖާއިޒާ / ޑރޯ**)
1. Make sure "Ramadan day 1" is set (ޑިޒައިން tab). Press **Create the weekly rounds + grand prize**. You get 4 weeks of 7 days, a short 5th week (days 29-30) and one **Grand prize** that counts all points of the whole Ramadan. You can rename, change dates, delete or add rounds.
2. For each round type the **cash amount in MVR** for 1st / 2nd / 3rd, optional prize text, and optionally upload a **prize photo** (PNG/JPG/WEBP, up to 3 MB). Participants see the prizes in the "ޖާއިޒާ" tab.
3. When the round is over press **Run the draw**. The best scores win. Points of earlier weeks are NOT reset - the grand prize uses everyone's total points.
4. **Ties:** when people have the same points for a place, a spinning wheel picks among them (the server picks the winner with secure random numbers and saves it, so refreshing cannot change it). Example: three people tied on top → wheel for 3rd, wheel for 2nd, last one is 1st. People with 0 points cannot win.
5. Press **Open the draw page** and show it on a big screen or share your screen: it reveals 3rd → 2nd → 1st, spins the wheel where needed, shows the prize photo and winner name, and everyone can replay it later from the "ޖާއިޒާ" tab.
6. Mistake? **Reset draw** (type RESET) deletes the result and vouchers so you can draw again. Fix any disputed answers BEFORE drawing.

### Vouchers
- Every winner automatically gets a voucher (Ramadan design: navy/emerald/gold, name, place, amount, unique code like `FNM-K7P2QX9A`, prize photo if you uploaded one).
- The winner sees it in the "ޖާއިޒާ" tab after logging in and can download it as a picture or print it. You can also open every voucher from the admin page and send it on WhatsApp.
- When you pay or hand over the prize, tick **Paid / given**. The voucher then shows REDEEMED, so it can't be used twice.
- The voucher says it is a prize voucher and **not legal tender**. It is deliberately NOT styled like a banknote (copying banknote designs is illegal).
- Please have the Dhivehi wording on the voucher and the draw page checked by a Dhivehi speaker.

## How scoring and hints work
- MCQ: exact letter. Direct: compared with the correct answer and alternatives after removing extra spaces, punctuation, hidden direction marks, and ignoring upper/lower case. A second, more forgiving comparison also ignores Thaana vowel signs (fili), because they are hard to type on phones.
- No negative marking. Using a hint costs no points.
- The salawath counter is an honour system (the phone counts taps). The server only checks the number sent; it cannot know what a person really said. Name-only access does not verify identity; the page says so.

## Security notes
Admin password and secrets exist only as server settings, never in page code. Admin login is rate-limited, sessions are signed HttpOnly cookies, and every admin action is checked on the server. Participants never receive correct answers before submitting.

## Running on your own computer (optional)
Needs Node 18+ and a Postgres database. Copy `.env.example` to `.env`, fill it in, then: `npm install`, then `DATABASE_URL=... ADMIN_PASSWORD=... SESSION_SECRET=... npm start` and open http://localhost:3000. Tests: `npm test` (this ERASES the database it points to – use an empty test one).
