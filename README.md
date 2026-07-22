# Ledger — Habit Tracker (Vercel edition)

A calendar-based habit tracker with password login and Notion-style folders
for grouping habits. Backend is Flask (Python) deployed as a Vercel
serverless function; data is stored in Postgres.

## Architecture

```
Your browser → Vercel (hosts the site + /api routes) → Postgres (stores data)
```

- `frontend/` — static HTML/CSS/JS, served directly by Vercel
- `api/index.py` — the entire Flask app (routes, auth, database logic)
- `vercel.json` — tells Vercel to route `/api/*` to the Flask app and serve
  everything else as static files

## 1. Create a Postgres database

Pick one (both have free tiers):

**Option A — Vercel Postgres (powered by Neon), all in one dashboard**
1. Go to your Vercel project → **Storage** tab → **Create Database** → Postgres.
2. Vercel automatically adds a `POSTGRES_URL` environment variable to your project — you don't need to copy anything manually.

**Option B — Neon directly**
1. Create a free project at [neon.tech](https://neon.tech).
2. Copy the connection string it gives you (starts with `postgresql://`).
3. You'll add it to Vercel manually as `DATABASE_URL` in step 3.

## 2. Generate your login password hash

Your password is never stored in plain text — only a hash of it. Run this
locally once:

```bash
pip install Werkzeug
python generate_password_hash.py
```

It'll ask you to type a password (typing is hidden) and print a long hash
string. Copy that string — you'll paste it into Vercel in the next step.

## 3. Set environment variables in Vercel

In your Vercel project → **Settings** → **Environment Variables**, add:

| Name                | Value                                                        |
|----------------------|---------------------------------------------------------------|
| `DATABASE_URL`       | Only needed if you used Neon directly (Option B above). Skip if using Vercel Postgres — it's set automatically as `POSTGRES_URL`. |
| `APP_PASSWORD_HASH`  | The hash string from step 2                                   |
| `SECRET_KEY`         | Any long random string (used to sign login sessions) — e.g. run `python -c "import secrets; print(secrets.token_hex(32))"` |

## 4. Deploy

Install the Vercel CLI once if you don't have it:

```bash
npm install -g vercel
```

Then from inside the `habit-tracker-vercel` folder:

```bash
vercel
```

Follow the prompts (log in, link/create a project). For subsequent deploys:

```bash
vercel --prod
```

Vercel will give you a live URL like `https://your-project.vercel.app`. The
database tables are created automatically the first time the app runs.

## Using it

- Visit your URL → you'll land on the login page → enter the password you
  hashed in step 2.
- **Folders** (📁 button in the sidebar) group habits together, like Notion
  pages in a folder. Click a folder name to rename/recolor it, click the
  folder row to collapse/expand it.
- **Habits** (+ button) can be assigned to a folder or left uncategorized.
- Click any day on the calendar to check off habits and write a note about
  what happened that day.

## Local development

You can run this locally too, pointing at the same cloud Postgres database
(Neon and Vercel Postgres are both reachable over the internet, so there's
no need for a separate local database):

```bash
pip install -r requirements.txt
export DATABASE_URL="your connection string"
export APP_PASSWORD_HASH="your generated hash"
export SECRET_KEY="any random string"
python api/index.py
```

Then open http://127.0.0.1:5000.

## Resetting data

To wipe everything, drop and let the app recreate the tables, or run in your
Postgres console:

```sql
DROP TABLE IF EXISTS habit_logs, day_notes, habits, categories CASCADE;
```

The next request to the app will recreate them automatically, empty.
