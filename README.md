# ފިނިފެންމަގޭ (Finifenmaagey) – Ramadan Quiz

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

## How scoring and hints work
- MCQ: exact letter. Direct: compared with the correct answer and alternatives after removing extra spaces, punctuation, hidden direction marks, and ignoring upper/lower case. A second, more forgiving comparison also ignores Thaana vowel signs (fili), because they are hard to type on phones.
- No negative marking. Using a hint costs no points.
- The salawath counter is an honour system (the phone counts taps). The server only checks the number sent; it cannot know what a person really said. Name-only access does not verify identity; the page says so.

## Security notes
Admin password and secrets exist only as server settings, never in page code. Admin login is rate-limited, sessions are signed HttpOnly cookies, and every admin action is checked on the server. Participants never receive correct answers before submitting.

## Running on your own computer (optional)
Needs Node 18+ and a Postgres database. Copy `.env.example` to `.env`, fill it in, then: `npm install`, then `DATABASE_URL=... ADMIN_PASSWORD=... SESSION_SECRET=... npm start` and open http://localhost:3000. Tests: `npm test` (this ERASES the database it points to – use an empty test one).
