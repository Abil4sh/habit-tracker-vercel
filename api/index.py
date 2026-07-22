"""
Ledger — Habit Tracker (Vercel deployment)

Backend: Flask + Postgres (Vercel Postgres / Neon compatible)
Auth: single-password login via signed session cookie
Runs as a Vercel Python serverless function. Locally, run with:
    python api/index.py
(requires DATABASE_URL / POSTGRES_URL env var pointing at a Postgres instance)
"""

import os
import functools
from datetime import datetime

import psycopg2
import psycopg2.extras
from flask import Flask, request, jsonify, session, send_from_directory
from werkzeug.security import check_password_hash

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")

app = Flask(__name__, static_folder=FRONTEND_DIR, static_url_path="")
app.secret_key = os.environ.get("SECRET_KEY", "dev-secret-change-me")

DATABASE_URL = os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")
APP_PASSWORD_HASH = os.environ.get("APP_PASSWORD_HASH", "")

DEFAULT_CATEGORY_COLORS = ["#e8a33d", "#3ea88f", "#6f8fd9", "#d9634f", "#c47fd9"]

# --------------------------------------------------------------------------
# DB helpers
# --------------------------------------------------------------------------

def get_conn():
    if not DATABASE_URL:
        raise RuntimeError(
            "DATABASE_URL (or POSTGRES_URL) is not set. "
            "Add a Postgres connection string to your environment variables."
        )
    return psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)


def init_db():
    conn = get_conn()
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS categories (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#e8a33d',
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS habits (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#4f46e5',
            category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
            archived BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS habit_logs (
            id SERIAL PRIMARY KEY,
            habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
            date DATE NOT NULL,
            completed BOOLEAN NOT NULL DEFAULT TRUE,
            note TEXT DEFAULT '',
            UNIQUE(habit_id, date)
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS day_notes (
            date DATE PRIMARY KEY,
            note TEXT DEFAULT ''
        )
    """)

    conn.commit()
    cur.close()
    conn.close()


_initialized = False

@app.before_request
def ensure_db():
    global _initialized
    if not _initialized:
        init_db()
        _initialized = True


# --------------------------------------------------------------------------
# Auth
# --------------------------------------------------------------------------

def login_required(fn):
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        if not session.get("authed"):
            return jsonify({"error": "Not authenticated"}), 401
        return fn(*args, **kwargs)
    return wrapper


@app.route("/api/login", methods=["POST"])
def login():
    if not APP_PASSWORD_HASH:
        return jsonify({
            "error": "Server has no APP_PASSWORD_HASH configured. See README for setup."
        }), 500

    data = request.get_json(force=True)
    password = data.get("password", "")

    if check_password_hash(APP_PASSWORD_HASH, password):
        session["authed"] = True
        session.permanent = True
        return jsonify({"success": True})

    return jsonify({"error": "Incorrect password"}), 401


@app.route("/api/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"success": True})


@app.route("/api/me", methods=["GET"])
def me():
    return jsonify({"authenticated": bool(session.get("authed"))})


# --------------------------------------------------------------------------
# Serve frontend
# --------------------------------------------------------------------------

@app.route("/")
def serve_index():
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/login.html")
def serve_login():
    return send_from_directory(FRONTEND_DIR, "login.html")


# --------------------------------------------------------------------------
# Categories CRUD ("folders")
# --------------------------------------------------------------------------

@app.route("/api/categories", methods=["GET"])
@login_required
def get_categories():
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT * FROM categories ORDER BY sort_order ASC, created_at ASC")
    rows = cur.fetchall()
    cur.close()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/categories", methods=["POST"])
@login_required
def create_category():
    data = request.get_json(force=True)
    name = (data.get("name") or "").strip()
    color = data.get("color") or DEFAULT_CATEGORY_COLORS[0]
    if not name:
        return jsonify({"error": "Category name is required"}), 400

    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM categories")
    next_order = cur.fetchone()["next"]
    cur.execute(
        "INSERT INTO categories (name, color, sort_order) VALUES (%s, %s, %s) RETURNING *",
        (name, color, next_order),
    )
    new_cat = cur.fetchone()
    conn.commit()
    cur.close()
    conn.close()
    return jsonify(dict(new_cat)), 201


@app.route("/api/categories/<int:cat_id>", methods=["PUT"])
@login_required
def update_category(cat_id):
    data = request.get_json(force=True)
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT * FROM categories WHERE id = %s", (cat_id,))
    existing = cur.fetchone()
    if not existing:
        cur.close(); conn.close()
        return jsonify({"error": "Category not found"}), 404

    name = data.get("name", existing["name"])
    color = data.get("color", existing["color"])
    sort_order = data.get("sort_order", existing["sort_order"])

    cur.execute(
        "UPDATE categories SET name = %s, color = %s, sort_order = %s WHERE id = %s RETURNING *",
        (name, color, sort_order, cat_id),
    )
    updated = cur.fetchone()
    conn.commit()
    cur.close()
    conn.close()
    return jsonify(dict(updated))


@app.route("/api/categories/<int:cat_id>", methods=["DELETE"])
@login_required
def delete_category(cat_id):
    conn = get_conn()
    cur = conn.cursor()
    # habits.category_id -> ON DELETE SET NULL, so habits just become uncategorized
    cur.execute("DELETE FROM categories WHERE id = %s", (cat_id,))
    conn.commit()
    cur.close()
    conn.close()
    return jsonify({"success": True})


# --------------------------------------------------------------------------
# Habits CRUD
# --------------------------------------------------------------------------

@app.route("/api/habits", methods=["GET"])
@login_required
def get_habits():
    include_archived = request.args.get("include_archived", "0") == "1"
    conn = get_conn()
    cur = conn.cursor()
    if include_archived:
        cur.execute("SELECT * FROM habits ORDER BY created_at ASC")
    else:
        cur.execute("SELECT * FROM habits WHERE archived = FALSE ORDER BY created_at ASC")
    rows = cur.fetchall()
    cur.close()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/habits", methods=["POST"])
@login_required
def create_habit():
    data = request.get_json(force=True)
    name = (data.get("name") or "").strip()
    color = data.get("color") or "#4f46e5"
    category_id = data.get("category_id")
    if not name:
        return jsonify({"error": "Habit name is required"}), 400

    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO habits (name, color, category_id, archived) VALUES (%s, %s, %s, FALSE) RETURNING *",
        (name, color, category_id),
    )
    new_habit = cur.fetchone()
    conn.commit()
    cur.close()
    conn.close()
    return jsonify(dict(new_habit)), 201


@app.route("/api/habits/<int:habit_id>", methods=["PUT"])
@login_required
def update_habit(habit_id):
    data = request.get_json(force=True)
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT * FROM habits WHERE id = %s", (habit_id,))
    habit = cur.fetchone()
    if not habit:
        cur.close(); conn.close()
        return jsonify({"error": "Habit not found"}), 404

    name = data.get("name", habit["name"])
    color = data.get("color", habit["color"])
    archived = data.get("archived", habit["archived"])
    category_id = data.get("category_id", habit["category_id"])

    cur.execute(
        "UPDATE habits SET name = %s, color = %s, archived = %s, category_id = %s WHERE id = %s RETURNING *",
        (name, color, archived, category_id, habit_id),
    )
    updated = cur.fetchone()
    conn.commit()
    cur.close()
    conn.close()
    return jsonify(dict(updated))


@app.route("/api/habits/<int:habit_id>", methods=["DELETE"])
@login_required
def delete_habit(habit_id):
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("DELETE FROM habits WHERE id = %s", (habit_id,))
    conn.commit()
    cur.close()
    conn.close()
    return jsonify({"success": True})


# --------------------------------------------------------------------------
# Habit logs
# --------------------------------------------------------------------------

@app.route("/api/entries", methods=["GET"])
@login_required
def get_entries():
    year = request.args.get("year")
    month = request.args.get("month")
    conn = get_conn()
    cur = conn.cursor()

    if year and month:
        cur.execute(
            "SELECT * FROM habit_logs WHERE EXTRACT(YEAR FROM date) = %s AND EXTRACT(MONTH FROM date) = %s",
            (int(year), int(month)),
        )
    else:
        cur.execute("SELECT * FROM habit_logs")

    rows = cur.fetchall()
    cur.close()
    conn.close()
    out = []
    for r in rows:
        d = dict(r)
        d["date"] = d["date"].isoformat()
        out.append(d)
    return jsonify(out)


@app.route("/api/entries", methods=["POST"])
@login_required
def upsert_entry():
    data = request.get_json(force=True)
    habit_id = data.get("habit_id")
    date = data.get("date")
    completed = bool(data.get("completed", True))
    note = data.get("note", "")

    if not habit_id or not date:
        return jsonify({"error": "habit_id and date are required"}), 400

    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        "SELECT * FROM habit_logs WHERE habit_id = %s AND date = %s", (habit_id, date)
    )
    existing = cur.fetchone()

    if not completed and not note:
        if existing:
            cur.execute("DELETE FROM habit_logs WHERE id = %s", (existing["id"],))
            conn.commit()
        cur.close(); conn.close()
        return jsonify({"success": True, "deleted": True})

    if existing:
        cur.execute(
            "UPDATE habit_logs SET completed = %s, note = %s WHERE id = %s RETURNING *",
            (completed, note, existing["id"]),
        )
    else:
        cur.execute(
            "INSERT INTO habit_logs (habit_id, date, completed, note) VALUES (%s, %s, %s, %s) RETURNING *",
            (habit_id, date, completed, note),
        )
    row = cur.fetchone()
    conn.commit()
    cur.close()
    conn.close()
    d = dict(row)
    d["date"] = d["date"].isoformat()
    return jsonify(d)


@app.route("/api/entries/<int:entry_id>", methods=["DELETE"])
@login_required
def delete_entry(entry_id):
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("DELETE FROM habit_logs WHERE id = %s", (entry_id,))
    conn.commit()
    cur.close()
    conn.close()
    return jsonify({"success": True})


# --------------------------------------------------------------------------
# Day detail
# --------------------------------------------------------------------------

@app.route("/api/day/<date>", methods=["GET"])
@login_required
def get_day(date):
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT * FROM habits WHERE archived = FALSE ORDER BY created_at ASC")
    habits = cur.fetchall()
    cur.execute("SELECT * FROM habit_logs WHERE date = %s", (date,))
    logs = cur.fetchall()
    cur.execute("SELECT * FROM day_notes WHERE date = %s", (date,))
    day_note = cur.fetchone()
    cur.close()
    conn.close()

    logs_out = []
    for l in logs:
        d = dict(l)
        d["date"] = d["date"].isoformat()
        logs_out.append(d)

    return jsonify({
        "date": date,
        "habits": [dict(h) for h in habits],
        "logs": logs_out,
        "note": day_note["note"] if day_note else "",
    })


@app.route("/api/day-note", methods=["POST"])
@login_required
def save_day_note():
    data = request.get_json(force=True)
    date = data.get("date")
    note = data.get("note", "")
    if not date:
        return jsonify({"error": "date is required"}), 400

    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT * FROM day_notes WHERE date = %s", (date,))
    existing = cur.fetchone()
    if existing:
        cur.execute("UPDATE day_notes SET note = %s WHERE date = %s", (note, date))
    else:
        cur.execute("INSERT INTO day_notes (date, note) VALUES (%s, %s)", (date, note))
    conn.commit()
    cur.close()
    conn.close()
    return jsonify({"success": True})


# --------------------------------------------------------------------------
# Stats
# --------------------------------------------------------------------------

@app.route("/api/stats", methods=["GET"])
@login_required
def get_stats():
    year = request.args.get("year")
    month = request.args.get("month")
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT * FROM habits WHERE archived = FALSE ORDER BY created_at ASC")
    habits = cur.fetchall()

    result = []
    for h in habits:
        if year and month:
            cur.execute(
                """SELECT COUNT(*) AS c FROM habit_logs
                   WHERE habit_id = %s AND completed = TRUE
                   AND EXTRACT(YEAR FROM date) = %s AND EXTRACT(MONTH FROM date) = %s""",
                (h["id"], int(year), int(month)),
            )
        else:
            cur.execute(
                "SELECT COUNT(*) AS c FROM habit_logs WHERE habit_id = %s AND completed = TRUE",
                (h["id"],),
            )
        count = cur.fetchone()["c"]
        result.append({
            "habit_id": h["id"], "name": h["name"], "color": h["color"],
            "category_id": h["category_id"], "count": count,
        })

    cur.close()
    conn.close()
    return jsonify(result)


if __name__ == "__main__":
    app.run(debug=True, port=5000)
