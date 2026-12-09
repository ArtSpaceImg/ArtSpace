import os
import re
import sqlite3
import uuid
import secrets
import random
import threading

from datetime import datetime, timedelta
from functools import wraps
from urllib.parse import quote

from flask import (
    Flask, render_template, request, redirect, url_for,
    jsonify, g, flash, session, abort
)
from werkzeug.utils import secure_filename
from werkzeug.security import generate_password_hash, check_password_hash

from dotenv import load_dotenv

load_dotenv()

# ==================== Пути и конфиг ====================
BASE_DIR = os.path.abspath(os.path.dirname(__file__))
INSTANCE_DIR = os.path.join(BASE_DIR, "instance")
UPLOAD_DIR = os.path.join(BASE_DIR, "static", "uploads")
AVATAR_DIR = os.path.join(UPLOAD_DIR, "avatars")
BANNER_DIR = os.path.join(UPLOAD_DIR, "banners")
DB_PATH = os.path.join(INSTANCE_DIR, "artspace.db")

ALLOWED_EXT = {"png", "jpg", "jpeg", "gif", "webp", "svg"}

for _d in (INSTANCE_DIR, UPLOAD_DIR, AVATAR_DIR, BANNER_DIR):
    os.makedirs(_d, exist_ok=True)

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "dev-artspace-secret")
app.config["MAX_CONTENT_LENGTH"] = 100 * 1024 * 1024
app.permanent_session_lifetime = timedelta(days=30)

from werkzeug.middleware.proxy_fix import ProxyFix

app.wsgi_app = ProxyFix(app.wsgi_app, x_proto=1, x_host=1)

app.config['PREFERRED_URL_SCHEME'] = 'https'
# Если вы тестируете локально, это может сломать http://127.0.0.1
# Поэтому лучше сделать так:
if not app.debug:
    app.config['PREFERRED_URL_SCHEME'] = 'https'

SMTP_HOST = os.environ.get("SMTP_HOST", "").strip()
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USE_SSL = os.environ.get("SMTP_USE_SSL", "0") == "1"
SMTP_USER = os.environ.get("SMTP_USER", "").strip()
SMTP_PASS = os.environ.get("SMTP_PASS", "").strip()
SMTP_FROM = os.environ.get("SMTP_FROM", SMTP_USER or "noreply@artspace.local")

PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")

if SMTP_HOST and not SMTP_USER:
    print("[warn] SMTP_HOST задан, но SMTP_USER пуст — письма не будут отправляться")


# ==================== Пресеты аватаров ====================
def _preset_avatar(hue: int) -> str:
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">'
        f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="hsl({hue},72%,68%)"/>'
        f'<stop offset="100%" stop-color="hsl({(hue + 60) % 360},72%,45%)"/>'
        f'</linearGradient></defs>'
        f'<rect width="200" height="200" fill="url(#g)"/>'
        f'<circle cx="100" cy="80" r="42" fill="#fff" opacity="0.4"/>'
        f'<circle cx="55" cy="155" r="30" fill="#fff" opacity="0.25"/>'
        f'<circle cx="150" cy="165" r="36" fill="#fff" opacity="0.2"/>'
        f'</svg>'
    )
    return "data:image/svg+xml;charset=utf-8," + quote(svg)


AVATAR_PRESETS = [_preset_avatar(h) for h in (250, 275, 300, 325, 205, 180, 20, 60)]

NAME_COLORS = [
    "#ff5c8a",  # rose
    "#a485ff",  # lavender
    "#4ab5ff",  # blue
    "#4ade80",  # green
    "#ff9d5c",  # orange
    "#ff5c5c",  # red
    "#2dd4bf",  # teal
    "#f5b93a",  # gold
]


# ==================== База данных ====================
def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


@app.teardown_appcontext
def close_db(exception=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    name                TEXT NOT NULL,
    email               TEXT NOT NULL UNIQUE,
    password_hash       TEXT NOT NULL,
    avatar_url          TEXT NOT NULL DEFAULT '',
    banner_url          TEXT NOT NULL DEFAULT '',
    bio                 TEXT NOT NULL DEFAULT '',
    has_subscription    INTEGER NOT NULL DEFAULT 0,
    name_color          TEXT NOT NULL DEFAULT '',
    nameplate           TEXT NOT NULL DEFAULT '',
    role                TEXT NOT NULL DEFAULT 'user',
    verified            INTEGER NOT NULL DEFAULT 0,
    verify_code         TEXT NOT NULL DEFAULT '',
    verify_code_created TEXT NOT NULL DEFAULT '',
    created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS artworks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL,
    title      TEXT NOT NULL,
    tags       TEXT NOT NULL DEFAULT '',
    image      TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS artwork_images (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    artwork_id INTEGER NOT NULL,
    url        TEXT NOT NULL,
    position   INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (artwork_id) REFERENCES artworks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_artwork_images_art ON artwork_images(artwork_id);

CREATE TABLE IF NOT EXISTS comments (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    artwork_id INTEGER NOT NULL,
    user_id    INTEGER NOT NULL,
    text       TEXT NOT NULL,
    reply_to_id INTEGER REFERENCES comments(id),
    created_at TEXT NOT NULL,
    FOREIGN KEY (artwork_id) REFERENCES artworks(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id)    REFERENCES users(id)    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS likes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    artwork_id INTEGER NOT NULL,
    user_id    INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, artwork_id),
    FOREIGN KEY (artwork_id) REFERENCES artworks(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id)    REFERENCES users(id)    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_artworks_user ON artworks(user_id);
CREATE INDEX IF NOT EXISTS idx_comments_art  ON comments(artwork_id);
CREATE INDEX IF NOT EXISTS idx_likes_art     ON likes(artwork_id);

CREATE TABLE IF NOT EXISTS follows (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    follower_id  INTEGER NOT NULL,
    following_id INTEGER NOT NULL,
    created_at   TEXT NOT NULL,
    UNIQUE (follower_id, following_id),
    FOREIGN KEY (follower_id)  REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_follows_follower  ON follows(follower_id);
CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);

CREATE TABLE IF NOT EXISTS materials (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image       TEXT NOT NULL DEFAULT '',
    is_premium  INTEGER NOT NULL DEFAULT 0,
    link        TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_materials_created ON materials(created_at);

CREATE TABLE IF NOT EXISTS chats (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user1_id    INTEGER NOT NULL,
    user2_id    INTEGER NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    UNIQUE(user1_id, user2_id),
    FOREIGN KEY (user1_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (user2_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id     INTEGER NOT NULL,
    sender_id   INTEGER NOT NULL,
    text        TEXT NOT NULL DEFAULT '',
    media_url   TEXT NOT NULL DEFAULT '',
    media_type  TEXT NOT NULL DEFAULT '',
    reply_to_id INTEGER REFERENCES messages(id),
    is_read     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id);

CREATE TABLE IF NOT EXISTS notifications (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,       -- кому пришло
    actor_id    INTEGER NOT NULL,       -- кто сделал действие
    type        TEXT NOT NULL,          -- 'like', 'comment', 'follow'
    artwork_id  INTEGER,                -- с какой работой связано
    is_read     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS message_attachments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id  INTEGER NOT NULL,
    url         TEXT NOT NULL,
    media_type  TEXT NOT NULL,
    FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS suggestions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    title       TEXT NOT NULL,
    description TEXT NOT NULL,
    link        TEXT NOT NULL DEFAULT '',
    image       TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'pending',
    created_at  TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
"""


def _schema_is_current(db) -> bool:
    """True, если структура БД соответствует SCHEMA (по ключевым колонкам)."""
    try:
        users_cols = {r[1] for r in db.execute("PRAGMA table_info(users)")}
        artworks_cols = {r[1] for r in db.execute("PRAGMA table_info(artworks)")}
        comments_cols = {r[1] for r in db.execute("PRAGMA table_info(comments)")}
    except sqlite3.DatabaseError:
        return False

    if users_cols and not {"avatar_url", "banner_url", "role", "verified",
                           "verify_code", "verify_code_created"} <= users_cols:
        return False
    if artworks_cols and "user_id" not in artworks_cols:
        return False
    if artworks_cols and "author" in artworks_cols:
        return False
    if comments_cols and "user_id" not in comments_cols:
        return False
    return True


def _add_column_if_missing(db, table: str, column: str, decl: str):
    cols = {r[1] for r in db.execute(f"PRAGMA table_info({table})")}
    if column not in cols:
        db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
        db.commit()


def init_db():
    # Если файл БД существует, но схема старая — удаляем и создаём заново.
    if os.path.exists(DB_PATH):
        probe = sqlite3.connect(DB_PATH)
        try:
            ok = _schema_is_current(probe)
        except Exception:
            ok = False
        probe.close()
        if not ok:
            os.remove(DB_PATH)
            print("[init_db] Обнаружена старая схема БД — база пересоздана.")

    db = sqlite3.connect(DB_PATH)
    db.executescript(SCHEMA)
    db.commit()

    try:
        # Проверяем таблицу messages
        cols = {r[1] for r in db.execute("PRAGMA table_info(messages)")}
        if "media_url" not in cols:
            db.execute("ALTER TABLE messages ADD COLUMN media_url TEXT NOT NULL DEFAULT ''")
        if "media_type" not in cols:
            db.execute("ALTER TABLE messages ADD COLUMN media_type TEXT NOT NULL DEFAULT ''")

        # Проверяем таблицу users на всякий случай (плашки и т.д.)
        u_cols = {r[1] for r in db.execute("PRAGMA table_info(users)")}
        for col, decl in [
            ("bio", "TEXT NOT NULL DEFAULT ''"),
            ("has_subscription", "INTEGER NOT NULL DEFAULT 0"),
            ("name_color", "TEXT NOT NULL DEFAULT ''"),
            ("nameplate", "TEXT NOT NULL DEFAULT ''")
        ]:
            if col not in u_cols:
                db.execute(f"ALTER TABLE users ADD COLUMN {col} {decl}")

        db.execute("""
            CREATE TABLE IF NOT EXISTS suggestions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                link TEXT NOT NULL DEFAULT '',
                image TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        """)
        db.commit()
    except Exception as e:
        print(f"Ошибка миграции: {e}")

    if db.execute("SELECT COUNT(*) AS c FROM users").fetchone() == 0:
        # Запускаем тестовые данные ТОЛЬКО если в .env есть ENABLE_DEMO_SEED=1
        if os.environ.get("ENABLE_DEMO_SEED", "0") == "1":
            _seed(db)
            print("-> База заполнена демо-данными.")
        else:
            print("-> База пуста. Демо-данные отключены.")

    db.close()


def _seed(db):
    now = datetime.utcnow()
    demo = [
        ("Алиса Ветрова", "alice@artspace.local", "password123",
         "Цифровая художница. Люблю неон, городские огни и киберпанк."),
        ("Марк Дюбов", "mark@artspace.local", "password123",
         "Акварельные пейзажи и тихие лесные сцены."),
        ("Ирина Соколова", "irina@artspace.local", "password123",
         "Портреты маслом. Ищу характер в каждом лице."),
        ("Дан Ким", "dan@artspace.local", "password123",
         "Иллюстратор, работаю с фэнтези и морскими сюжетами."),
        ("Лена Райт", "lena@artspace.local", "password123",
         "Минимализм, геометрия, абстракция."),
        ("Олег Тень", "oleg@artspace.local", "password123",
         "Космическая фантастика, существа и миры за пределами."),
    ]

    db.execute(
        "INSERT INTO users (name, email, password_hash, role, verified, bio, created_at) "
        "VALUES (?, ?, ?, 'admin', 1, ?, ?)",
        ("Администратор", "admin@artspace.local",
         generate_password_hash("admin123"),
         "Куратор сообщества ArtSpace.", now.isoformat())
    )

    user_ids = []
    for name, email, pwd, bio in demo:
        cur = db.execute(
            "INSERT INTO users (name, email, password_hash, verified, bio, created_at) "
            "VALUES (?, ?, ?, 1, ?, ?)",
            (name, email, generate_password_hash(pwd), bio, now.isoformat())
        )
        user_ids.append(cur.lastrowid)

    demos = [
        (0, "Неоновый город", "digital, неон, город", 2,
         "Ночной мегаполис в отражениях дождя. Смешение традиционной живописи и цифровых техник."),
        (1, "Тихий лес", "акварель, природа", 7,
         "Утро в лесу, когда туман ещё не рассеялся. Акварель по-мокрому."),
        (2, "Портрет №4", "портрет, масло", 14,
         "Эксперимент с освещением и текстурой кожи. Три сеанса позирования."),
        (3, "Сны о море", "иллюстрация, море", 26,
         "Серия иллюстраций о путешествии во сне."),
        (4, "Геометрия утра", "абстракция, минимализм", 40,
         "Формы и линии, навеянные утренним светом."),
        (5, "Космический кит", "фэнтези, космос", 61,
         "Гигантский кит, плывущий сквозь туманность. Смешанная техника."),
    ]
    art_ids = []
    for i, (u, title, tags, hours, description) in enumerate(demos):
        created = (now - timedelta(hours=hours)).isoformat()
        image_url = _make_art(i)
        cur = db.execute(
            "INSERT INTO artworks (user_id, title, tags, image, description, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (user_ids[u], title, tags, image_url, description, created)
        )
        art_id = cur.lastrowid
        db.execute(
            "INSERT INTO artwork_images (artwork_id, url, position) "
            "VALUES (?, ?, 0)", (art_id, image_url)
        )
        art_ids.append(art_id)

    for _ in range(30):
        try:
            db.execute(
                "INSERT INTO likes (artwork_id, user_id, created_at) "
                "VALUES (?, ?, ?)",
                (random.choice(art_ids), random.choice(user_ids), now.isoformat())
            )
        except sqlite3.IntegrityError:
            pass

    db.execute(
        "INSERT INTO comments (artwork_id, user_id, text, created_at) "
        "VALUES (?, ?, ?, ?)",
        (art_ids[0], user_ids[1],
         "Невероятная палитра! Как добилась такого свечения?", now.isoformat())
    )
    db.commit()


def _make_art(seed: int, w: int = 900, ht: int = 675) -> str:
    rnd = random.Random(seed * 7919 + 13)
    base = rnd.randint(0, 360)
    hue2 = (base + rnd.randint(90, 220)) % 360
    shapes = ""
    for _ in range(10):
        cx, cy = rnd.randint(0, w), rnd.randint(0, ht)
        r = rnd.randint(40, 200)
        hue = (base + rnd.randint(0, 220)) % 360
        op = round(0.10 + rnd.random() * 0.38, 2)
        shapes += (
            f'<circle cx="{cx}" cy="{cy}" r="{r}" '
            f'fill="hsl({hue},85%,62%)" opacity="{op}"/>'
        )
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{ht}" '
        f'viewBox="0 0 {w} {ht}">'
        f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="hsl({base},65%,18%)"/>'
        f'<stop offset="100%" stop-color="hsl({hue2},70%,52%)"/>'
        f'</linearGradient></defs>'
        f'<rect width="{w}" height="{ht}" fill="url(#g)"/>{shapes}</svg>'
    )
    return "data:image/svg+xml;charset=utf-8," + quote(svg)


# ==================== Пользователь в контексте ====================
class AnonymousUser:
    id = None
    name = "Гость"
    email = ""
    avatar_url = ""
    banner_url = ""
    bio = ""
    has_subscription = False
    name_color = ""
    nameplate = ""
    role = "guest"
    is_authenticated = False
    is_admin = False


class AuthUser:
    def __init__(self, row):
        self.id = row["id"]
        self.name = row["name"]
        self.email = row["email"]
        self.avatar_url = row["avatar_url"] or ""
        self.banner_url = row["banner_url"] or ""
        self.bio = row["bio"] or ""
        self.has_subscription = bool(row["has_subscription"])
        self.name_color = row["name_color"] or ""
        self.nameplate = row["nameplate"] or ""
        self.role = row["role"]
        self.is_authenticated = True

    @property
    def is_admin(self):
        return self.role == "admin"


@app.context_processor
def inject_user():
    uid = session.get("user_id")
    user = AnonymousUser()
    if uid:
        row = get_db().execute(
            "SELECT id, name, email, avatar_url, banner_url, bio, "
            "       has_subscription, name_color, nameplate, role "
            "FROM users WHERE id = ?", (uid,)
        ).fetchone()
        if row:
            user = AuthUser(row)
        else:
            session.clear()
    return {
        "current_user": user,
        "avatar_presets": AVATAR_PRESETS,
        "name_colors": NAME_COLORS,
    }


# ==================== Декораторы ====================
def login_required(f):
    @wraps(f)
    def wrapper(*a, **kw):
        if not session.get("user_id"):
            if request.is_json or request.path.startswith(
                    ("/like", "/comment", "/admin", "/profile")
            ):
                return jsonify({"ok": False, "error": "auth_required"}), 401
            return redirect(url_for("login", next=request.path))
        return f(*a, **kw)

    return wrapper


def admin_required(f):
    @wraps(f)
    def wrapper(*a, **kw):
        uid = session.get("user_id")
        if not uid:
            return jsonify({"ok": False, "error": "auth_required"}), 401
        row = get_db().execute("SELECT role FROM users WHERE id=?", (uid,)).fetchone()
        if not row or row["role"] != "admin":
            return jsonify({"ok": False, "error": "forbidden"}), 403
        return f(*a, **kw)

    return wrapper


# ==================== Фильтры Jinja ====================
@app.template_filter("humanize")
def humanize(value):
    try:
        dt = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return ""
    # Возвращаем точное время: ДД.ММ.ГГГГ ЧЧ:ММ
    return dt.strftime("%d.%m.%Y %H:%M")


@app.template_filter("initial")
def initial(name):
    name = (name or "?").strip()
    return name[0].upper() if name else "?"


@app.template_filter("hue")
def hue(name):
    return sum(ord(c) for c in (name or "x")) % 360


# ==================== Хелперы ====================
def _allowed(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXT


def fetch_artworks(user_id=None, sort="new", q="", author_id=None,
                   feed="all", artwork_id=None):
    db = get_db()
    order = ("likes_count DESC, a.created_at DESC" if sort == "popular"
             else "a.created_at DESC")
    sql = (
        "SELECT a.*, u.name AS author_name, u.avatar_url AS author_avatar, "
        "u.has_subscription AS author_has_subscription, "
        "u.name_color AS author_name_color, u.nameplate AS author_nameplate, "
        "(SELECT COUNT(*) FROM likes WHERE artwork_id = a.id) AS likes_count "
        "FROM artworks a JOIN users u ON u.id = a.user_id"
    )
    where, params = [], []

    if q:
        where.append("(a.title LIKE ? OR a.tags LIKE ? OR u.name LIKE ?)")
        like = f"%{q}%"
        params += [like, like, like]

    if author_id:
        where.append("a.user_id = ?")
        params.append(author_id)

    if feed == "following" and user_id:
        where.append(
            "a.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)"
        )
        params.append(user_id)

    # >>> ВАЖНО: именно этот блок отвечает за «показать одну конкретную работу» <<<
    if artwork_id:
        where.append("a.id = ?")
        params.append(artwork_id)

    if where:
        sql += " WHERE " + " AND ".join(where)

    sql += f" ORDER BY {order}"

    rows = db.execute(sql, params).fetchall()

    liked_ids = set()
    if user_id:
        for r in db.execute(
                "SELECT artwork_id FROM likes WHERE user_id = ?", (user_id,)
        ).fetchall():
            liked_ids.add(r["artwork_id"])

    followed_author_ids = set()
    if user_id:
        for r in db.execute(
                "SELECT following_id FROM follows WHERE follower_id = ?", (user_id,)
        ).fetchall():
            followed_author_ids.add(r["following_id"])

    result = []
    for row in rows:
        comments = db.execute(
            "SELECT c.id, c.user_id, c.text, c.created_at, c.reply_to_id, "
            "       u.name AS author_name, u.avatar_url AS author_avatar, "
            "       u.has_subscription, u.name_color, u.nameplate, "
            "       rc.text AS reply_text, ru.name AS reply_author "
            "FROM comments c JOIN users u ON u.id = c.user_id "
            "LEFT JOIN comments rc ON rc.id = c.reply_to_id "
            "LEFT JOIN users ru ON ru.id = rc.user_id "
            "WHERE c.artwork_id = ? ORDER BY c.created_at ASC",
            (row["id"],)
        ).fetchall()
        images = [r["url"] for r in db.execute(
            "SELECT url FROM artwork_images WHERE artwork_id = ? "
            "ORDER BY position, id", (row["id"],)
        ).fetchall()]
        if not images:
            images = [row["image"]]

        result.append({
            "id": row["id"],
            "user_id": row["user_id"],
            "author_id": row["user_id"],
            "author_name": row["author_name"],
            "author_avatar": row["author_avatar"] or "",
            "title": row["title"],
            "description": row["description"] or "",
            "tags": [t.strip() for t in (row["tags"] or "").split(",") if t.strip()],
            "image": row["image"],
            "images": images,
            "likes": row["likes_count"],
            "liked_by_me": row["id"] in liked_ids,
            "author_is_followed_by_me": (row["user_id"] in followed_author_ids
                                         and row["user_id"] != user_id),
            "author_has_subscription": bool(row["author_has_subscription"]),
            "author_name_color": (
                (row["author_name_color"] or "")
                if row["author_has_subscription"] else ""
            ),
            "author_nameplate": (row["author_nameplate"] or "") if row["author_has_subscription"] else "",
            "created_at": row["created_at"],
            "comments": [{
                "id": c["id"],
                "author_id": c["user_id"],
                # Новые ключи (для лайтбокса и новых комментов)
                "author": c["author_name"],
                "avatar_url": c["author_avatar"] or "",
                "has_subscription": bool(c["has_subscription"]),
                "name_color": (c["name_color"] or "") if c["has_subscription"] else "",
                "nameplate": (c["nameplate"] or "") if c["has_subscription"] else "",
                # Старые ключи (для карточек в ленте)
                "author_name": c["author_name"],
                "author_avatar": c["author_avatar"] or "",
                "author_has_subscription": bool(c["has_subscription"]),
                "author_name_color": (c["name_color"] or "") if c["has_subscription"] else "",
                "author_nameplate": (c["nameplate"] or "") if c["has_subscription"] else "",

                "text": c["text"],
                "created_at": c["created_at"],
                "reply_to": {
                    "id": c["reply_to_id"],  # <--- ДОБАВИТЬ ЭТУ СТРОКУ
                    "text": c["reply_text"],
                    "author": c["reply_author"]
                } if c["reply_to_id"] else None
            } for c in comments],
        })
    return result


def get_follow_stats(user_id):
    """Возвращает (followers, following) для пользователя."""
    if not user_id:
        return 0, 0
    db = get_db()
    followers = db.execute(
        "SELECT COUNT(*) AS c FROM follows WHERE following_id=?", (user_id,)
    ).fetchone()["c"]
    following = db.execute(
        "SELECT COUNT(*) AS c FROM follows WHERE follower_id=?", (user_id,)
    ).fetchone()["c"]
    return followers, following


def get_or_create_chat(user_a, user_b):
    """Возвращает ID чата между двумя пользователями, создавая его при необходимости."""
    if user_a == user_b:
        return None
    # Сортируем ID, чтобы чат (1,2) и (2,1) считались одним и тем же
    u1, u2 = min(user_a, user_b), max(user_a, user_b)
    db = get_db()
    row = db.execute(
        "SELECT id FROM chats WHERE user1_id=? AND user2_id=?", (u1, u2)
    ).fetchone()
    if row:
        return row["id"]

    now = datetime.utcnow().isoformat()
    cur = db.execute(
        "INSERT INTO chats (user1_id, user2_id, created_at, updated_at) "
        "VALUES (?, ?, ?, ?)", (u1, u2, now, now)
    )
    db.commit()
    return cur.lastrowid


def is_following(follower_id, following_id):
    if not follower_id or not following_id or follower_id == following_id:
        return False
    return get_db().execute(
        "SELECT 1 FROM follows WHERE follower_id=? AND following_id=?",
        (follower_id, following_id)
    ).fetchone() is not None


def _users_list_with_relations(user_ids, me):
    """Возвращает список пользователей с признаками is_me / is_following_me."""
    if not user_ids:
        return []
    db = get_db()
    placeholders = ",".join("?" * len(user_ids))
    rows = db.execute(
        f"SELECT id, name, avatar_url, role FROM users "
        f"WHERE id IN ({placeholders})", user_ids
    ).fetchall()
    by_id = {r["id"]: dict(r) for r in rows}

    result = []
    for uid in user_ids:
        r = by_id.get(uid)
        if not r:
            continue
        r["avatar_url"] = r["avatar_url"] or ""
        r["is_admin"] = r["role"] == "admin"
        r["is_me"] = (me == uid)
        r["is_following_me"] = is_following(me, uid)
        result.append(r)
    return result


@app.route("/")
def landing():
    # Если пользователь уже авторизован, можно сразу перекидывать в ленту
    # (если хотите, чтобы лендинг видели только гости, раскомментируйте строку ниже)
    # if session.get("user_id"): return redirect(url_for("feed"))
    return render_template("landing.html")


# ==================== Лента ====================
@app.route("/feed")
def feed():
    sort = request.args.get("sort", "new")
    q = request.args.get("q", "").strip()
    feed_mode = request.args.get("feed", "all")

    if feed_mode == "following" and not session.get("user_id"):
        return redirect(url_for("login", next="/feed?feed=following"))

    artworks = fetch_artworks(
        user_id=session.get("user_id"), sort=sort, q=q, feed=feed_mode
    )

    # НОВОЕ: Ищем пользователей по имени для выдачи на ленте
    users = []
    if q:
        db = get_db()
        users = db.execute(
            "SELECT id, name, avatar_url, has_subscription, nameplate, name_color "
            "FROM users WHERE name LIKE ? LIMIT 6", (f"%{q}%",)
        ).fetchall()
        users = [dict(u) for u in users]

    return render_template(
        "index.html", artworks=artworks, sort=sort, q=q, feed=feed_mode, users=users
    )


# ==================== Регистрация / вход ====================
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _send_code_email(email: str, code: str) -> bool:
    """Отправляет код на email. Возвращает True при успехе.

    Если SMTP не настроен — печатает код в консоль (dev-режим).
    """
    if not SMTP_HOST:
        print("\n=== ArtSpace verification (SMTP не настроен) ===")
        print(f"Email: {email}")
        print(f"Code:  {code}")
        print("===============================================\n")
        return False

    import smtplib
    from email.message import EmailMessage
    from email.utils import formataddr

    msg = EmailMessage()
    msg["Subject"] = "ArtSpace — код подтверждения"
    msg["From"] = SMTP_FROM
    msg["To"] = email

    text_body = (
        f"Здравствуйте!\n\n"
        f"Ваш код подтверждения для входа в ArtSpace:\n\n"
        f"    {code}\n\n"
        f"Код действует 15 минут.\n"
        f"Если вы не регистрировались — просто проигнорируйте это письмо.\n\n"
        f"— ArtSpace"
    )
    html_body = f"""\
<!doctype html>
<html lang="ru">
<body style="margin:0;padding:24px;background:#f4f5f8;
             font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;">
  <div style="max-width:480px;margin:0 auto;background:#fff;
              border-radius:16px;padding:32px;
              box-shadow:0 8px 24px -12px rgba(20,22,28,.15);">
    <h1 style="margin:0 0 8px;font-size:22px;color:#14161c;">ArtSpace</h1>
    <p style="margin:0 0 20px;color:#5b6070;font-size:14px;">
      Подтверждение почты
    </p>
    <p style="margin:0 0 12px;color:#14161c;font-size:15px;">
      Ваш код подтверждения:
    </p>
    <div style="font-size:32px;font-weight:800;letter-spacing:8px;
                color:#6d4cff;background:#efeaff;
                padding:16px 0;text-align:center;border-radius:12px;
                font-family:ui-monospace,Menlo,monospace;">
      {code}
    </div>
    <p style="margin:20px 0 0;color:#8e93a4;font-size:13px;line-height:1.5;">
      Код действует <b>15 минут</b>. Если вы не регистрировались —
      просто проигнорируйте это письмо.
    </p>
  </div>
</body>
</html>"""

    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        if SMTP_USE_SSL:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                s.ehlo()
                s.starttls()
                s.ehlo()
                s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg)

        print(f"[email] Код отправлен на {email}")
        return True

    except smtplib.SMTPAuthenticationError:
        print(f"[email] Ошибка авторизации SMTP для {SMTP_USER}. "
              f"Проверьте SMTP_USER и SMTP_PASS (пароль приложения).")
    except smtplib.SMTPException as e:
        print(f"[email] SMTP-ошибка: {e}")
    except Exception as e:
        print(f"[email] Не удалось отправить письмо: {e}")

    # Fallback: печатаем код в консоль, чтобы разработка не ломалась
    print(f"[email fallback] Код для {email}: {code}")
    return False


def _send_new_artwork_email(to_email, author_name, artwork_title,
                            artwork_url, artwork_image="", description=""):
    """Письмо подписчику о новой работе автора."""
    if not SMTP_HOST:
        print(f"\n=== ArtSpace: новая работа (SMTP не настроен) ===")
        print(f"Кому:   {to_email}")
        print(f"Автор:  {author_name}")
        print(f"Работа: {artwork_title}")
        print(f"Ссылка: {artwork_url}")
        print("==================================================\n")
        return False

    import smtplib
    from email.message import EmailMessage

    msg = EmailMessage()
    msg["Subject"] = f"{author_name} опубликовал(а) новую работу — «{artwork_title}»"
    msg["From"] = SMTP_FROM
    msg["To"] = to_email

    desc_short = (description or "").strip()
    if len(desc_short) > 300:
        desc_short = desc_short[:300].rstrip() + "…"

    text_body = (
        f"Здравствуйте!\n\n"
        f"{author_name} только что опубликовал(а) новую работу на ArtSpace:\n\n"
        f"    «{artwork_title}»\n\n"
    )
    if desc_short:
        text_body += f"{desc_short}\n\n"
    text_body += (
        f"Посмотреть: {artwork_url}\n\n"
        f"— ArtSpace\n"
    )

    image_html = ""
    if artwork_image:
        image_html = (
            f'<img src="{artwork_image}" alt="{artwork_title}" '
            f'style="width:100%;max-height:320px;object-fit:cover;'
            f'border-radius:12px;display:block;margin:0 0 18px;">'
        )

    html_body = f"""\
<!doctype html>
<html lang="ru">
<body style="margin:0;padding:24px;background:#f4f5f8;
             font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#fff;
              border-radius:16px;padding:28px;
              box-shadow:0 8px 24px -12px rgba(20,22,28,.15);">
    <p style="margin:0 0 6px;font-size:13px;color:#8e93a4;
              text-transform:uppercase;letter-spacing:1.2px;font-weight:700;">
      Новая работа
    </p>
    <h1 style="margin:0 0 6px;font-size:22px;color:#14161c;">
      {artwork_title}
    </h1>
    <p style="margin:0 0 18px;color:#5b6070;font-size:14px;">
      Автор: <b>{author_name}</b>
    </p>
    {image_html}
    <p style="margin:0 0 20px;color:#2d2743;font-size:14px;line-height:1.55;">
      {desc_short or 'Без описания.'}
    </p>
    <p style="margin:0 0 18px;text-align:center;">
      <a href="{artwork_url}" style="display:inline-block;
         background:#a485ff;color:#fff;text-decoration:none;
         padding:12px 24px;border-radius:10px;font-weight:700;font-size:14px;">
        Посмотреть работу
      </a>
    </p>
    <p style="margin:18px 0 0;font-size:12px;color:#8e93a4;">
      Вы получили это письмо, потому что подписаны на {author_name}.
      Управлять подписками можно в профиле автора.
    </p>
  </div>
</body>
</html>"""

    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        if SMTP_USE_SSL:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                s.ehlo();
                s.starttls();
                s.ehlo()
                s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg)
        print(f"[email] Уведомление о новой работе → {to_email}")
        return True
    except Exception as e:
        print(f"[email] Ошибка отправки {to_email}: {e}")
        return False


def _notify_followers(artwork_url, author_id, author_name, title,
                      image, description):
    """Рассылка подписчикам в фоновом потоке (не блокирует публикацию).

    `artwork_url` уже собран в request-контексте (см. /upload),
    поэтому внутри потока нам не нужен app/request context.
    """

    def worker():
        try:
            db = sqlite3.connect(DB_PATH)
            db.row_factory = sqlite3.Row
            rows = db.execute("""
                SELECT u.email FROM follows f
                JOIN users u ON u.id = f.follower_id
                WHERE f.following_id = ?
                  AND u.verified = 1
                  AND u.id != ?
            """, (author_id, author_id)).fetchall()
            db.close()

            if not rows:
                return

            for r in rows:
                _send_new_artwork_email(
                    r["email"], author_name, title, artwork_url,
                    image, description
                )
        except Exception as e:
            print(f"[notify_followers] Ошибка: {e}")

    threading.Thread(target=worker, daemon=True).start()


def _send_contact_email(sender_name, sender_email, message_text):
    """Отправляет копию сообщения пользователю и уведомление администратору."""
    import smtplib
    from email.message import EmailMessage

    # 1. Письмо пользователю (Автоответ)
    msg_user = EmailMessage()
    msg_user["Subject"] = "ArtSpace: Копия вашего обращения"
    msg_user["From"] = SMTP_FROM
    msg_user["To"] = sender_email

    html_user = f"""\
    <!doctype html>
    <html lang="ru">
    <body style="margin:0;padding:24px;background:#f4f5f8;
                 font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;">
      <div style="max-width:520px;margin:0 auto;background:#fff;
                  border-radius:16px;padding:32px;
                  box-shadow:0 8px 24px -12px rgba(20,22,28,.15);">
        <h2 style="margin:0 0 16px;color:#14161c;">Спасибо за обращение, {sender_name}!</h2>
        <p style="color:#5b6070;font-size:15px;line-height:1.5;margin:0 0 20px;">
          Мы получили ваше сообщение. Администраторы ArtSpace скоро свяжутся с вами.
        </p>
        <div style="background:#F6ECFF;padding:16px;border-radius:12px;border-left:4px solid #a485ff;">
          <p style="margin:0;color:#6d6488;font-size:14px;font-style:italic;">
            «{message_text}»
          </p>
        </div>
        <p style="margin:24px 0 0;color:#8e93a4;font-size:13px;">
          Это письмо сгенерировано автоматически. Отвечать на него не нужно.
        </p>
      </div>
    </body>
    </html>"""

    msg_user.set_content(f"Спасибо за обращение, {sender_name}!\n\nВаше сообщение:\n{message_text}")
    msg_user.add_alternative(html_user, subtype="html")

    # 2. Письмо администратору
    admin_email = os.environ.get("ADMIN_EMAIL", SMTP_USER)
    msg_admin = None
    if admin_email:
        msg_admin = EmailMessage()
        msg_admin["Subject"] = f"ArtSpace: Сообщение от {sender_name}"
        msg_admin["From"] = SMTP_FROM
        msg_admin["To"] = admin_email
        msg_admin["Reply-To"] = sender_email
        msg_admin.set_content(f"Имя: {sender_name}\nEmail: {sender_email}\n\nСообщение:\n{message_text}")

    try:
        if SMTP_USE_SSL:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg_user)
                if msg_admin:
                    s.send_message(msg_admin)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                s.ehlo()
                s.starttls()
                s.ehlo()
                s.login(SMTP_USER, SMTP_PASS)
                s.send_message(msg_user)
                if msg_admin:
                    s.send_message(msg_admin)
        print(f"[contact] Сообщения отправлены (автоответ на {sender_email})")
        return True
    except Exception as e:
        print(f"[contact] Ошибка SMTP: {e}")
        return False


@app.route("/contact", methods=["POST"])
def contact():
    data = request.get_json(silent=True) or request.form
    name = (data.get("name") or "").strip()[:100]
    email = (data.get("email") or "").strip()[:100]
    message = (data.get("message") or "").strip()[:2000]

    if not name or not email or not message:
        return jsonify({"ok": False, "error": "empty_fields"}), 400

    sent = _send_contact_email(name, email, message)
    if sent:
        return jsonify({"ok": True})

    return jsonify({"ok": False, "error": "send_failed"}), 500


@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "GET":
        return render_template("register.html", error=None)

    name = (request.form.get("name") or "").strip()[:40]
    email = (request.form.get("email") or "").strip().lower()
    password = request.form.get("password") or ""

    if not name or not email or len(password) < 8:
        return render_template(
            "register.html",
            error="Заполните все поля (пароль ≥ 8 символов)."
        ), 400
    if not EMAIL_RE.match(email):
        return render_template("register.html", error="Некорректный email."), 400

    db = get_db()
    exists = db.execute("SELECT id, verified FROM users WHERE email=?",
                        (email,)).fetchone()
    code = f"{secrets.randbelow(1_000_000):06d}"
    now = datetime.utcnow().isoformat()

    if exists:
        if exists["verified"]:
            return render_template(
                "register.html", error="Этот email уже зарегистрирован."
            ), 400
        db.execute(
            "UPDATE users SET name=?, password_hash=?, "
            "verify_code=?, verify_code_created=? WHERE id=?",
            (name, generate_password_hash(password), code, now, exists["id"])
        )
    else:
        db.execute(
            "INSERT INTO users (name, email, password_hash, "
            "verify_code, verify_code_created, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (name, email, generate_password_hash(password), code, now, now)
        )
    db.commit()
    sent = _send_code_email(email, code)
    if not sent:
        flash("Письмо не удалось отправить автоматически — код выводится в консоль сервера.")
    return redirect(url_for("verify", email=email))


@app.route("/verify", methods=["GET", "POST"])
def verify():
    email = request.values.get("email", "").strip().lower()
    if request.method == "GET":
        return render_template("verify.html", email=email, error=None)

    code = (request.form.get("code") or "").strip()
    db = get_db()
    row = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()

    if not row or row["verified"]:
        return render_template("verify.html", email=email,
                               error="Пользователь не найден."), 400
    if not code or code != row["verify_code"]:
        return render_template("verify.html", email=email,
                               error="Неверный код."), 400

    try:
        created = datetime.fromisoformat(row["verify_code_created"])
    except ValueError:
        created = datetime.utcnow()
    if datetime.utcnow() - created > timedelta(minutes=15):
        return render_template(
            "verify.html", email=email,
            error="Код истёк. Зарегистрируйтесь заново."
        ), 400

    db.execute(
        "UPDATE users SET verified=1, verify_code='', verify_code_created='' "
        "WHERE id=?", (row["id"],)
    )
    db.commit()

    session.permanent = True
    session["user_id"] = row["id"]
    return redirect(url_for("feed"))


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "GET":
        return render_template("login.html", error=None)

    email = (request.form.get("email") or "").strip().lower()
    password = request.form.get("password") or ""
    db = get_db()
    row = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()

    if not row or not check_password_hash(row["password_hash"], password):
        return render_template("login.html",
                               error="Неверный email или пароль."), 400
    if not row["verified"]:
        return render_template(
            "login.html",
            error="Email не подтверждён."
        ), 400

    session.permanent = True
    session["user_id"] = row["id"]
    return redirect(url_for("feed"))


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("feed"))


# ==================== Загрузка работ ====================
@app.route("/upload", methods=["GET", "POST"])
@login_required
def upload():
    if request.method == "GET":
        return render_template("upload.html")

    user_row = get_db().execute(
        "SELECT has_subscription FROM users WHERE id=?",
        (session["user_id"],)
    ).fetchone()
    max_files = 6 if (user_row and user_row["has_subscription"]) else 2

    title = (request.form.get("title") or "").strip()[:80]
    tags_raw = (request.form.get("tags") or "").strip()
    description = (request.form.get("description") or "").strip()[:1000]
    url_input = (request.form.get("url") or "").strip()
    files = request.files.getlist("files")[:max_files]

    if not title:
        flash("Название обязательно.")
        return redirect(url_for("upload"))

    image_urls = []
    for f in files:
        if f and f.filename and _allowed(f.filename):
            ext = f.filename.rsplit(".", 1)[1].lower()
            fname = f"{uuid.uuid4().hex}.{ext}"
            f.save(os.path.join(UPLOAD_DIR, secure_filename(fname)))
            image_urls.append(url_for("static", filename=f"uploads/{fname}"))

    if not image_urls and url_input:
        image_urls.append(url_input)

    if not image_urls:
        image_urls = [_make_art(abs(hash(title)) % 100)]

    image_urls = image_urls[:max_files]

    tags = ", ".join(
        t.strip().lstrip("#") for t in tags_raw.split(",") if t.strip()
    )[:120]

    db = get_db()
    cur = db.execute(
        "INSERT INTO artworks (user_id, title, tags, image, description, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (session["user_id"], title, tags, image_urls[0], description,
         datetime.utcnow().isoformat())
    )
    art_id = cur.lastrowid
    for i, url in enumerate(image_urls):
        db.execute(
            "INSERT INTO artwork_images (artwork_id, url, position) "
            "VALUES (?, ?, ?)", (art_id, url, i)
        )
    db.commit()

    # Строим URL здесь, в активном request-контексте — url_for с _external
    # работает только внутри запроса. В фоновый поток передаём готовую ссылку.
    if PUBLIC_URL:
        artwork_url = f"{PUBLIC_URL}/?open={art_id}"
    else:
        artwork_url = url_for("feed", _external=True) + f"?open={art_id}"

    row = db.execute("SELECT name FROM users WHERE id=?",
                     (session["user_id"],)).fetchone()
    _notify_followers(
        artwork_url=artwork_url,
        author_id=session["user_id"],
        author_name=row["name"],
        title=title,
        image=image_urls[0] if image_urls else "",
        description=description,
    )

    return redirect(url_for("feed"))


# ==================== Лайки / комментарии / удаление ====================
@app.route("/like/<int:artwork_id>", methods=["POST"])
@login_required
def like(artwork_id):
    data = request.get_json(silent=True) or {}
    liked = bool(data.get("liked", True))
    uid = session["user_id"]
    db = get_db()

    if not db.execute("SELECT 1 FROM artworks WHERE id=?",
                      (artwork_id,)).fetchone():
        return jsonify({"ok": False, "error": "not_found"}), 404

    exists = db.execute(
        "SELECT id FROM likes WHERE user_id=? AND artwork_id=?",
        (uid, artwork_id)
    ).fetchone()

    if liked and not exists:
        db.execute(
            "INSERT INTO likes (artwork_id, user_id, created_at) "
            "VALUES (?, ?, ?)",
            (artwork_id, uid, datetime.utcnow().isoformat())
        )
    elif not liked and exists:
        db.execute("DELETE FROM likes WHERE id=?", (exists["id"],))
    db.commit()

    if liked and session["user_id"] != db.execute("SELECT user_id FROM artworks WHERE id=?", (artwork_id,)).fetchone()[
        "user_id"]:
        art_owner = db.execute("SELECT user_id FROM artworks WHERE id=?", (artwork_id,)).fetchone()["user_id"]
        db.execute(
            "INSERT INTO notifications (user_id, actor_id, type, artwork_id, created_at) VALUES (?, ?, 'like', ?, ?)",
            (art_owner, session["user_id"], artwork_id, datetime.utcnow().isoformat())
        )
        db.commit()

    new_count = db.execute(
        "SELECT COUNT(*) AS c FROM likes WHERE artwork_id=?", (artwork_id,)
    ).fetchone()["c"]
    still_liked = db.execute(
        "SELECT 1 FROM likes WHERE user_id=? AND artwork_id=?",
        (uid, artwork_id)
    ).fetchone() is not None

    return jsonify({"ok": True, "likes": new_count, "liked": still_liked})


@app.route("/follow/<int:user_id>", methods=["POST"])
@login_required
def follow(user_id):
    me = session["user_id"]
    if user_id == me:
        return jsonify({"ok": False, "error": "self"}), 400

    db = get_db()
    target = db.execute("SELECT 1 FROM users WHERE id=?", (user_id,)).fetchone()
    if not target:
        return jsonify({"ok": False, "error": "not_found"}), 404

    data = request.get_json(silent=True) or {}
    want = bool(data.get("follow", True))

    exists = db.execute(
        "SELECT id FROM follows WHERE follower_id=? AND following_id=?",
        (me, user_id)
    ).fetchone()

    if want and not exists:
        db.execute(
            "INSERT INTO follows (follower_id, following_id, created_at) "
            "VALUES (?, ?, ?)",
            (me, user_id, datetime.utcnow().isoformat())
        )
    elif not want and exists:
        db.execute("DELETE FROM follows WHERE id=?", (exists["id"],))
    db.commit()

    if want and me != user_id:
        db.execute(
            "INSERT INTO notifications (user_id, actor_id, type, created_at) VALUES (?, ?, 'follow', ?)",
            (user_id, me, datetime.utcnow().isoformat())
        )
        db.commit()

    followers = db.execute(
        "SELECT COUNT(*) AS c FROM follows WHERE following_id=?", (user_id,)
    ).fetchone()["c"]
    still = db.execute(
        "SELECT 1 FROM follows WHERE follower_id=? AND following_id=?",
        (me, user_id)
    ).fetchone() is not None

    return jsonify({"ok": True, "following": still, "followers": followers})


@app.route("/comment/<int:artwork_id>", methods=["POST"])
@login_required
def comment(artwork_id):
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()[:400]
    reply_to_id = data.get("reply_to_id")

    if not text: return jsonify({"ok": False, "error": "empty"}), 400

    uid = session["user_id"]
    db = get_db()
    if not db.execute("SELECT 1 FROM artworks WHERE id=?", (artwork_id,)).fetchone():
        return jsonify({"ok": False, "error": "not_found"}), 404

    created = datetime.utcnow().isoformat()
    cur = db.execute(
        "INSERT INTO comments (artwork_id, user_id, text, reply_to_id, created_at) "
        "VALUES (?, ?, ?, ?, ?)", (artwork_id, uid, text, reply_to_id, created)
    )
    comment_id = cur.lastrowid

    # Логика уведомлений
    art_owner = db.execute("SELECT user_id FROM artworks WHERE id=?", (artwork_id,)).fetchone()["user_id"]

    if reply_to_id:
        # Если это ответ, уведомляем автора оригинального комментария
        parent = db.execute("SELECT user_id FROM comments WHERE id=?", (reply_to_id,)).fetchone()
        if parent and parent["user_id"] != uid:
            db.execute(
                "INSERT INTO notifications (user_id, actor_id, type, artwork_id, comment_id, created_at) "
                "VALUES (?, ?, 'reply', ?, ?, ?)",
                (parent["user_id"], uid, artwork_id, comment_id, created)
            )
    else:
        # Если это обычный комментарий, уведомляем автора работы
        if art_owner != uid:
            db.execute(
                "INSERT INTO notifications (user_id, actor_id, type, artwork_id, comment_id, created_at) "
                "VALUES (?, ?, 'comment', ?, ?, ?)",
                (art_owner, uid, artwork_id, comment_id, created)
            )

    db.commit()

    row = db.execute("SELECT name, avatar_url, has_subscription, name_color, nameplate FROM users WHERE id=?",
                     (uid,)).fetchone()
    reply_data = None
    if reply_to_id:
        r_row = db.execute(
            "SELECT text, u.name AS author FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id=?",
            (reply_to_id,)).fetchone()
        if r_row: reply_data = {"id": reply_to_id, "text": r_row["text"], "author": r_row["author"]}

    return jsonify({
        "ok": True,
        "comment": {
            "id": comment_id, "author_id": uid, "author": row["name"], "avatar_url": row["avatar_url"] or "",
            "has_subscription": bool(row["has_subscription"]),
            "name_color": (row["name_color"] or "") if row["has_subscription"] else "",
            "nameplate": (row["nameplate"] or "") if row["has_subscription"] else "",
            "text": text, "created_at": created, "reply_to": reply_data
        }
    })


@app.route("/delete/<int:artwork_id>", methods=["POST"])
@login_required
def delete_art(artwork_id):
    uid = session["user_id"]
    db = get_db()
    row = db.execute(
        "SELECT a.user_id, u.role FROM artworks a "
        "JOIN users u ON u.id=? WHERE a.id=?",
        (uid, artwork_id)
    ).fetchone()
    if not row:
        return jsonify({"ok": False, "error": "not_found"}), 404
    if row["user_id"] != uid and row["role"] != "admin":
        return jsonify({"ok": False, "error": "forbidden"}), 403

    db.execute("DELETE FROM artworks WHERE id=?", (artwork_id,))
    db.commit()
    return jsonify({"ok": True})


@app.route("/comment/<int:comment_id>/delete", methods=["POST"])
@login_required
def delete_comment(comment_id):
    uid = session["user_id"]
    db = get_db()
    row = db.execute(
        "SELECT c.user_id, u.role FROM comments c "
        "JOIN users u ON u.id=? WHERE c.id=?",
        (uid, comment_id)
    ).fetchone()
    if not row:
        return jsonify({"ok": False, "error": "not_found"}), 404
    if row["user_id"] != uid and row["role"] != "admin":
        return jsonify({"ok": False, "error": "forbidden"}), 403

    db.execute("DELETE FROM comments WHERE id=?", (comment_id,))
    db.commit()
    return jsonify({"ok": True})


@app.route("/comment/<int:comment_id>/edit", methods=["POST"])
@login_required
def edit_comment(comment_id):
    uid = session["user_id"]
    db = get_db()
    row = db.execute("SELECT user_id FROM comments WHERE id=?", (comment_id,)).fetchone()
    if not row or (row["user_id"] != uid and session.get("role") != "admin"):
        return jsonify({"ok": False, "error": "forbidden"}), 403

    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()[:400]
    if text:
        db.execute("UPDATE comments SET text=? WHERE id=?", (text, comment_id))
        db.commit()
        return jsonify({"ok": True})
    return jsonify({"ok": False, "error": "empty"}), 400


@app.route("/admin/user/<int:user_id>/toggle-admin", methods=["POST"])
@admin_required
def admin_toggle_admin(user_id):
    # Защита от случайного лишения прав самого себя
    if user_id == session["user_id"]:
        return jsonify({"ok": False, "error": "self_demote"}), 400

    db = get_db()
    row = db.execute("SELECT role FROM users WHERE id=?", (user_id,)).fetchone()
    if not row:
        return jsonify({"ok": False, "error": "not_found"}), 404

    new_role = 'user' if row["role"] == 'admin' else 'admin'
    db.execute("UPDATE users SET role=? WHERE id=?", (new_role, user_id))
    db.commit()
    return jsonify({"ok": True, "is_admin": (new_role == "admin")})


@app.route("/admin/user/<int:user_id>/delete", methods=["POST"])
@admin_required
def admin_delete_user(user_id):
    # Защита от удаления самого себя
    if user_id == session["user_id"]:
        return jsonify({"ok": False, "error": "self_delete"}), 400

    db = get_db()
    # Благодаря ON DELETE CASCADE в схеме БД, удалятся все работы, комменты, лайки и чаты
    db.execute("DELETE FROM users WHERE id=?", (user_id,))
    db.commit()
    return jsonify({"ok": True})


# ==================== Профиль ====================
@app.route("/profile")
@login_required
def profile():
    uid = session["user_id"]
    artworks = fetch_artworks(user_id=uid, author_id=uid)
    likes_total = sum(a["likes"] for a in artworks)
    followers, following = get_follow_stats(uid)
    return render_template(
        "profile.html",
        artworks=artworks,
        likes_total=likes_total,
        followers_count=followers,
        following_count=following,
    )


@app.route("/profile/update", methods=["POST"])
@login_required
def profile_update():
    name = (request.form.get("name") or "").strip()[:40]
    bio = (request.form.get("bio") or "").strip()[:500]
    if not name:
        flash("Имя обязательно.")
        return redirect(url_for("profile"))
    db = get_db()
    db.execute("UPDATE users SET name=?, bio=? WHERE id=?",
               (name, bio, session["user_id"]))
    db.commit()
    flash("Профиль обновлён.")
    return redirect(url_for("profile"))


@app.route("/profile/avatar", methods=["POST"])
@login_required
def profile_avatar():
    uid = session["user_id"]
    db = get_db()

    if request.is_json:
        data = request.get_json(silent=True) or {}
        url = (data.get("url") or "").strip()
        if not url or url not in AVATAR_PRESETS:
            return jsonify({"ok": False, "error": "invalid_url"}), 400
        db.execute("UPDATE users SET avatar_url=? WHERE id=?", (url, uid))
        db.commit()
        return jsonify({"ok": True, "url": url})

    file = request.files.get("file")
    if not file or not file.filename or not _allowed(file.filename):
        return jsonify({"ok": False, "error": "invalid_file"}), 400
    ext = file.filename.rsplit(".", 1)[1].lower()
    fname = f"av_{uuid.uuid4().hex}.{ext}"
    file.save(os.path.join(AVATAR_DIR, secure_filename(fname)))
    url = url_for("static", filename=f"uploads/avatars/{fname}")
    db.execute("UPDATE users SET avatar_url=? WHERE id=?", (url, uid))
    db.commit()
    return jsonify({"ok": True, "url": url})


@app.route("/profile/banner", methods=["POST"])
@login_required
def profile_banner():
    uid = session["user_id"]
    row = get_db().execute(
        "SELECT has_subscription FROM users WHERE id=?", (uid,)
    ).fetchone()
    if not row or not row["has_subscription"]:
        return jsonify({"ok": False, "error": "subscription_required"}), 403
    file = request.files.get("file")
    if not file or not file.filename or not _allowed(file.filename):
        return jsonify({"ok": False, "error": "invalid_file"}), 400
    ext = file.filename.rsplit(".", 1)[1].lower()
    fname = f"bn_{uuid.uuid4().hex}.{ext}"
    file.save(os.path.join(BANNER_DIR, secure_filename(fname)))
    url = url_for("static", filename=f"uploads/banners/{fname}")
    db = get_db()
    db.execute("UPDATE users SET banner_url=? WHERE id=?", (url, uid))
    db.commit()
    return jsonify({"ok": True, "url": url})


@app.route("/profile/name-color", methods=["POST"])
@login_required
def profile_name_color():
    uid = session["user_id"]
    db = get_db()
    row = db.execute(
        "SELECT has_subscription FROM users WHERE id=?", (uid,)
    ).fetchone()
    if not row or not row["has_subscription"]:
        return jsonify({"ok": False, "error": "subscription_required"}), 403

    data = request.get_json(silent=True) or {}
    color = (data.get("color") or "").strip()
    if color and color not in NAME_COLORS:
        return jsonify({"ok": False, "error": "invalid_color"}), 400

    db.execute("UPDATE users SET name_color=? WHERE id=?", (color, uid))
    db.commit()
    return jsonify({"ok": True, "color": color})


@app.route("/profile/nameplate", methods=["POST"])
@login_required
def profile_nameplate():
    uid = session["user_id"]
    db = get_db()
    row = db.execute("SELECT has_subscription FROM users WHERE id=?", (uid,)).fetchone()
    if not row or not row["has_subscription"]:
        return jsonify({"ok": False, "error": "subscription_required"}), 403

    data = request.get_json(silent=True) or {}
    plate = (data.get("plate") or "").strip()
    # Допустимые классы: plate-1 ... plate-12 или пусто
    if plate and not (plate.startswith("plate-") and 1 <= int(plate.split("-")[1]) <= 20):
        return jsonify({"ok": False, "error": "invalid_plate"}), 400

    db.execute("UPDATE users SET nameplate=? WHERE id=?", (plate, uid))
    db.commit()
    return jsonify({"ok": True, "plate": plate})


# ==================== Художники ====================
@app.route("/artists")
def artists():
    db = get_db()
    q = request.args.get("q", "").strip()

    # Базовый запрос (только те, у кого есть работы)
    query = """
        SELECT u.id, u.name, u.avatar_url, u.role,
               u.has_subscription, u.name_color, u.nameplate,
               COUNT(DISTINCT a.id) AS artworks_count,
               COALESCE((
                   SELECT COUNT(*) FROM likes l
                   JOIN artworks a2 ON a2.id = l.artwork_id
                   WHERE a2.user_id = u.id
               ), 0) AS likes_total,
               (SELECT COUNT(*) FROM follows WHERE following_id = u.id) AS followers_count
        FROM users u
        JOIN artworks a ON a.user_id = u.id
    """
    params = []
    if q:
        query += " WHERE u.name LIKE ?"
        params.append(f"%{q}%")

    query += " GROUP BY u.id ORDER BY likes_total DESC, artworks_count DESC, u.name"
    rows = db.execute(query, params).fetchall()

    me = session.get("user_id")
    followed_ids = set()
    if me:
        for r in db.execute("SELECT following_id FROM follows WHERE follower_id=?", (me,)).fetchall():
            followed_ids.add(r["following_id"])

    artists_list = [{
        "id": r["id"],
        "name": r["name"],
        "avatar_url": r["avatar_url"] or "",
        "artworks_count": r["artworks_count"],
        "likes_total": r["likes_total"],
        "followers_count": r["followers_count"],
        "is_admin": r["role"] == "admin",
        "is_following_me": r["id"] in followed_ids,
        "has_subscription": bool(r["has_subscription"]),
        "name_color": (r["name_color"] or "") if r["has_subscription"] else "",
        "nameplate": (r["nameplate"] or "") if r["has_subscription"] else "",
    } for r in rows]
    return render_template("artists.html", artists=artists_list, q=q)


@app.route("/artwork/<int:artwork_id>")
def artwork_json(artwork_id):
    arts = fetch_artworks(artwork_id=artwork_id)
    if not arts:
        return jsonify({"ok": False, "error": "not_found"}), 404
    return jsonify({"ok": True, "artwork": arts[0]})


@app.route("/artist/<int:user_id>")
def artist_public(user_id):
    db = get_db()
    row = db.execute(
        "SELECT id, name, avatar_url, banner_url, bio, "
        "       has_subscription, name_color, role "
        "FROM users WHERE id=?", (user_id,)
    ).fetchone()
    if not row:
        abort(404)

    artworks = fetch_artworks(user_id=session.get("user_id"),
                              author_id=user_id, sort="new")
    likes_total = sum(a["likes"] for a in artworks)

    artist = {
        "id": row["id"],
        "name": row["name"],
        "avatar_url": row["avatar_url"] or "",
        "banner_url": row["banner_url"] or "",
        "bio": row["bio"] or "",
        "has_subscription": bool(row["has_subscription"]),
        "name_color": (row["name_color"] or "") if row["has_subscription"] else "",
        "is_admin": row["role"] == "admin",
    }
    me = session.get("user_id")
    followers, following = get_follow_stats(user_id)
    is_follow = is_following(me, user_id)

    return render_template(
        "artist_public.html",
        artist=artist, artworks=artworks, likes_total=likes_total,
        followers_count=followers, following_count=following,
        is_following=is_follow,
    )


@app.route("/artist/<int:user_id>/followers")
def artist_followers(user_id):
    db = get_db()
    owner = db.execute(
        "SELECT id, name FROM users WHERE id=?", (user_id,)
    ).fetchone()
    if not owner:
        abort(404)

    rows = db.execute(
        "SELECT follower_id FROM follows WHERE following_id=? "
        "ORDER BY created_at DESC", (user_id,)
    ).fetchall()
    user_ids = [r["follower_id"] for r in rows]
    users = _users_list_with_relations(user_ids, session.get("user_id"))

    followers_count, following_count = get_follow_stats(user_id)
    return render_template(
        "follow_list.html",
        owner={"id": owner["id"], "name": owner["name"]},
        users=users, tab="followers",
        followers_count=followers_count, following_count=following_count,
    )


@app.route("/artist/<int:user_id>/following")
def artist_following(user_id):
    db = get_db()
    owner = db.execute(
        "SELECT id, name FROM users WHERE id=?", (user_id,)
    ).fetchone()
    if not owner:
        abort(404)

    rows = db.execute(
        "SELECT following_id FROM follows WHERE follower_id=? "
        "ORDER BY created_at DESC", (user_id,)
    ).fetchall()
    user_ids = [r["following_id"] for r in rows]
    users = _users_list_with_relations(user_ids, session.get("user_id"))

    followers_count, following_count = get_follow_stats(user_id)
    return render_template(
        "follow_list.html",
        owner={"id": owner["id"], "name": owner["name"]},
        users=users, tab="following",
        followers_count=followers_count, following_count=following_count,
    )


@app.route("/pikme")
@login_required
def pikme():
    return render_template("pikme.html")


# ==================== Обучение ====================
@app.route("/learn")
def learn():
    q = request.args.get("q", "").strip()
    db = get_db()

    sql = """
        SELECT m.id, m.user_id, m.title, m.description, m.image, m.link, 
               m.is_premium, m.created_at, u.name AS author_name
        FROM materials m JOIN users u ON u.id = m.user_id
    """
    params = []
    if q:
        sql += " WHERE m.title LIKE ? OR m.description LIKE ? OR u.name LIKE ?"
        like = f"%{q}%"
        params = [like, like, like]
    sql += " ORDER BY m.created_at DESC"

    rows = db.execute(sql, params).fetchall()
    materials = [dict(r) for r in rows]
    return render_template("learn.html", materials=materials, q=q)


@app.route("/learn/add", methods=["POST"])
@admin_required
def learn_add():
    title = (request.form.get("title") or "").strip()[:120]
    description = (request.form.get("description") or "").strip()[:2000]
    image = (request.form.get("image") or "").strip()
    link = (request.form.get("link") or "").strip()
    is_premium = 1 if request.form.get("is_premium") else 0

    if not title:
        flash("Название материала обязательно.")
        return redirect(url_for("learn"))

    file = request.files.get("file")
    if file and file.filename and _allowed(file.filename):
        ext = file.filename.rsplit(".", 1)[1].lower()
        fname = f"mat_{uuid.uuid4().hex}.{ext}"
        file.save(os.path.join(UPLOAD_DIR, secure_filename(fname)))
        image = url_for("static", filename=f"uploads/{fname}")

    db = get_db()
    db.execute(
        "INSERT INTO materials (user_id, title, description, image, link, is_premium, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (session["user_id"], title, description, image, link, is_premium,
         datetime.utcnow().isoformat())
    )
    db.commit()
    flash("Материал добавлен.")
    return redirect(url_for("learn"))


@app.route("/learn/<int:material_id>/delete", methods=["POST"])
@admin_required
def learn_delete(material_id):
    db = get_db()
    db.execute("DELETE FROM materials WHERE id=?", (material_id,))
    db.commit()
    return jsonify({"ok": True})


@app.route("/suggest_article", methods=["POST"])
@login_required
def suggest_article():
    title = (request.form.get("title") or "").strip()[:120]
    description = (request.form.get("description") or "").strip()[:2000]
    link = (request.form.get("link") or "").strip()
    file = request.files.get("file")

    if not title or not description:
        flash("Название и описание обязательны.")
        return redirect(url_for("learn"))

    image_url = ""
    if file and file.filename and _allowed(file.filename):
        ext = file.filename.rsplit(".", 1)[1].lower()
        fname = f"sug_{uuid.uuid4().hex}.{ext}"
        file.save(os.path.join(UPLOAD_DIR, secure_filename(fname)))
        image_url = url_for("static", filename=f"uploads/{fname}")

    db = get_db()
    cur = db.execute(
        "INSERT INTO suggestions (user_id, title, description, link, image, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (session["user_id"], title, description, link, image_url, datetime.utcnow().isoformat())
    )
    sid = cur.lastrowid
    db.commit()

    # Отправляем письмо администратору
    admin_email = os.environ.get("ADMIN_EMAIL", SMTP_USER)
    if admin_email and SMTP_HOST:
        import smtplib
        from email.message import EmailMessage

        # Получаем имя пользователя и ссылку на его профиль
        db = get_db()
        user_row = db.execute("SELECT name FROM users WHERE id=?", (session["user_id"],)).fetchone()
        user_name = user_row["name"] if user_row else "Неизвестный"

        # Формируем ссылку на профиль
        if PUBLIC_URL:
            profile_url = f"{PUBLIC_URL}/artist/{session['user_id']}"
        else:
            profile_url = url_for("artist_public", user_id=session["user_id"], _external=True)

        approve_url = url_for("approve_suggestion", sid=sid, _external=True)

        msg = EmailMessage()
        msg["Subject"] = f"ArtSpace: Предложение статьи от {user_name}"
        msg["From"] = SMTP_FROM
        msg["To"] = admin_email

        text_body = f"""
        Пользователь {user_name} предложил статью:

        Название: {title}
        Описание: {description}
        Ссылка: {link or 'нет'}

        Профиль пользователя: {profile_url}

        Для подтверждения публикации перейдите: {approve_url}
        """

        html_body = f"""
        <html><body style="font-family: sans-serif; background: #f4f5f8; padding: 20px;">
            <div style="max-width: 600px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 24px;">
                <h2 style="margin-top:0; color:#14161c;">Предложение статьи</h2>
                <p><strong>Автор:</strong> <a href="{profile_url}" style="color: #6d4cff;">{user_name}</a></p>
                <p><strong>Название:</strong> {title}</p>
                <p><strong>Описание:</strong><br>{description}</p>
                <p><strong>Ссылка:</strong> <a href="{link}">{link or 'нет'}</a></p>
                <p style="margin-top: 24px;">
                    <a href="{approve_url}" style="background: #6d4cff; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: bold;">Опубликовать статью</a>
                </p>
            </div>
        </body></html>
        """

        msg.set_content(text_body)
        msg.add_alternative(html_body, subtype="html")

        try:
            if SMTP_USE_SSL:
                with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                    s.login(SMTP_USER, SMTP_PASS)
                    s.send_message(msg)
            else:
                with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as s:
                    s.ehlo();
                    s.starttls();
                    s.ehlo()
                    s.login(SMTP_USER, SMTP_PASS)
                    s.send_message(msg)
        except Exception as e:
            print(f"[suggest] Ошибка отправки: {e}")

    flash("Спасибо! Ваша идея отправлена на рассмотрение.")
    return redirect(url_for("learn"))


@app.route("/admin/approve_suggestion/<int:sid>", methods=["GET", "POST"])
def approve_suggestion(sid):
    uid = session.get("user_id")
    if not uid:
        return redirect(url_for("login", next=request.path))

    db = get_db()
    user = db.execute("SELECT role FROM users WHERE id=?", (uid,)).fetchone()
    if not user or user["role"] != "admin":
        flash("У вас нет прав для этого действия.")
        return redirect(url_for("landing"))  # <--- ИСПРАВЛЕНО ТУТ

    sug = db.execute("SELECT * FROM suggestions WHERE id=?", (sid,)).fetchone()
    if not sug:
        abort(404)

    if request.method == "POST":
        db.execute(
            "INSERT INTO materials (user_id, title, description, image, link, is_premium, created_at) "
            "VALUES (?, ?, ?, ?, ?, 0, ?)",
            (sug["user_id"], sug["title"], sug["description"], sug["image"], sug["link"], datetime.utcnow().isoformat())
        )
        db.execute("DELETE FROM suggestions WHERE id=?", (sid,))
        db.commit()
        flash("Статья успешно опубликована!")
        return redirect(url_for("learn"))

    return render_template("approve_suggestion.html", suggestion=sug)


# ==================== Админ ====================
@app.route("/admin/user/<int:user_id>/toggle-subscription", methods=["POST"])
@admin_required
def admin_toggle_subscription(user_id):
    db = get_db()
    row = db.execute(
        "SELECT has_subscription FROM users WHERE id=?", (user_id,)
    ).fetchone()
    if not row:
        return jsonify({"ok": False, "error": "not_found"}), 404
    new_value = 0 if row["has_subscription"] else 1
    db.execute("UPDATE users SET has_subscription=? WHERE id=?",
               (new_value, user_id))
    db.commit()
    return jsonify({"ok": True, "has_subscription": bool(new_value)})


@app.route("/admin/user/<int:user_id>/clear-avatar", methods=["POST"])
@admin_required
def admin_clear_avatar(user_id):
    db = get_db()
    db.execute("UPDATE users SET avatar_url='' WHERE id=?", (user_id,))
    db.commit()
    return jsonify({"ok": True})


@app.route("/admin/user/<int:user_id>/clear-banner", methods=["POST"])
@admin_required
def admin_clear_banner(user_id):
    db = get_db()
    db.execute("UPDATE users SET banner_url='' WHERE id=?", (user_id,))
    db.commit()
    return jsonify({"ok": True})


# ==================== Bootstrap ====================
init_db()


def _bootstrap_admin():
    email = os.environ.get("ADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("ADMIN_PASSWORD", "").strip()
    if not email or not password:
        return
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    row = db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
    if row:
        db.execute(
            "UPDATE users SET role='admin', verified=1, password_hash=? "
            "WHERE id=?",
            (generate_password_hash(password), row["id"])
        )
    else:
        db.execute(
            "INSERT INTO users (name, email, password_hash, role, verified, "
            "created_at) VALUES (?, ?, ?, 'admin', 1, ?)",
            ("Администратор", email, generate_password_hash(password),
             datetime.utcnow().isoformat())
        )
    db.commit()
    db.close()


@app.route("/chats")
@login_required
def chats():
    db = get_db()
    uid = session["user_id"]

    # 1. Получаем существующие чаты
    rows = db.execute("""
        SELECT c.id AS chat_id, c.updated_at,
               u.id AS peer_id, u.name AS peer_name, u.avatar_url AS peer_avatar,
               u.has_subscription AS peer_has_sub, u.nameplate AS peer_nameplate, u.name_color AS peer_name_color,
               (SELECT text FROM messages WHERE chat_id = c.id ORDER BY id DESC LIMIT 1) AS last_msg,
               (SELECT id FROM messages WHERE chat_id = c.id ORDER BY id DESC LIMIT 1) AS last_msg_id,
               (SELECT sender_id FROM messages WHERE chat_id = c.id ORDER BY id DESC LIMIT 1) AS last_sender,
               (SELECT is_read FROM messages WHERE chat_id = c.id ORDER BY id DESC LIMIT 1) AS last_is_read,
               (SELECT COUNT(*) FROM messages WHERE chat_id = c.id AND sender_id != ? AND is_read = 0) AS unread_count,
               (SELECT COUNT(*) FROM message_attachments WHERE message_id = (SELECT id FROM messages WHERE chat_id = c.id ORDER BY id DESC LIMIT 1)) AS last_has_media
        FROM chats c
        JOIN users u ON u.id = CASE WHEN c.user1_id = ? THEN c.user2_id ELSE c.user1_id END
        WHERE c.user1_id = ? OR c.user2_id = ?
        ORDER BY c.updated_at DESC
    """, (uid, uid, uid, uid)).fetchall()

    chat_list = []
    for r in rows:
        d = dict(r)
        # Если текста нет, но есть вложение — подставляем "Вложение"
        if not d["last_msg"] and d["last_has_media"] > 0:
            d["last_msg"] = "Вложение"
        elif not d["last_msg"]:
            d["last_msg"] = "Нет сообщений"
        chat_list.append(d)

    # 2. Получаем всех пользователей
    users_rows = db.execute("""
        SELECT u.id, u.name, u.avatar_url, u.has_subscription, u.nameplate, u.name_color,
               m.text AS last_msg, m.id AS last_msg_id, m.sender_id AS last_sender, 
               m.is_read AS last_is_read, m.created_at AS last_created_at,
               (SELECT COUNT(*) FROM message_attachments WHERE message_id = m.id) AS last_has_media
        FROM users u
        LEFT JOIN chats c ON (c.user1_id = ? AND c.user2_id = u.id) OR (c.user1_id = u.id AND c.user2_id = ?)
        LEFT JOIN messages m ON m.id = (
            SELECT id FROM messages WHERE chat_id = c.id ORDER BY id DESC LIMIT 1
        )
        WHERE u.id != ?
    """, (uid, uid, uid)).fetchall()

    all_users = []
    for u in users_rows:
        u_dict = dict(u)
        if not u_dict["last_msg"] and u_dict["last_has_media"] > 0:
            u_dict["last_msg"] = "Вложение"
        all_users.append(u_dict)

    return render_template("chats.html", chat_list=chat_list, all_users=all_users)


@app.route("/api/unread")
@login_required
def api_unread():
    db = get_db()
    uid = session["user_id"]
    # Считаем только те, где is_read = 0
    msgs = db.execute("""
        SELECT COUNT(*) AS c FROM messages m
        JOIN chats c ON c.id = m.chat_id
        WHERE (c.user1_id = ? OR c.user2_id = ?) AND m.sender_id != ? AND m.is_read = 0
    """, (uid, uid, uid)).fetchone()["c"]
    notifs = db.execute("SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND is_read=0", (uid,)).fetchone()["c"]
    return jsonify({"ok": True, "messages": msgs, "notifications": notifs})


@app.route("/api/chat/<int:peer_id>/read", methods=["POST"])
@login_required
def api_chat_read(peer_id):
    uid = session["user_id"]
    chat_id = get_or_create_chat(uid, peer_id)
    if chat_id:
        db = get_db()
        db.execute("UPDATE messages SET is_read=1 WHERE chat_id=? AND sender_id!=?", (chat_id, uid))
        db.commit()
    return jsonify({"ok": True})


@app.route("/api/chat/<int:peer_id>", methods=["GET", "POST"])
@login_required
def api_chat(peer_id):
    uid = session["user_id"]
    if peer_id == uid: return jsonify({"ok": False, "error": "self_chat"}), 400
    chat_id = get_or_create_chat(uid, peer_id)
    if not chat_id: return jsonify({"ok": False, "error": "invalid_chat"}), 400
    db = get_db()

    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        text = (data.get("text") or "").strip()
        files_data = data.get("files", [])
        reply_to_id = data.get("reply_to_id")  # Получаем ID сообщения, на которое отвечаем

        if not text and not files_data:
            return jsonify({"ok": False, "error": "empty"}), 400

        now = datetime.utcnow().isoformat()
        cur = db.execute(
            "INSERT INTO messages (chat_id, sender_id, text, reply_to_id, created_at) VALUES (?, ?, ?, ?, ?)",
            (chat_id, uid, text[:2000], reply_to_id, now)
        )
        msg_id = cur.lastrowid

        for f in files_data:
            db.execute("INSERT INTO message_attachments (message_id, url, media_type) VALUES (?, ?, ?)",
                       (msg_id, f["url"], f["type"]))

        db.execute("UPDATE messages SET is_read=1 WHERE chat_id=? AND sender_id!=?", (chat_id, uid))
        db.execute("UPDATE chats SET updated_at=? WHERE id=?", (now, chat_id))
        db.commit()
        return jsonify({"ok": True, "message": {"id": msg_id}})
    else:
        unread = db.execute(
            "SELECT id FROM messages WHERE chat_id=? AND sender_id!=? AND is_read=0 ORDER BY id ASC LIMIT 1",
            (chat_id, uid)).fetchone()
        unread_id = unread["id"] if unread else None

        # Запрос с JOIN для получения данных о сообщении, на которое отвечают
        rows = db.execute("""
                SELECT m.id, m.sender_id, m.text, m.created_at, m.is_read, m.reply_to_id,
                       u.name AS sender_name,
                       r.text AS reply_text, r.media_url AS reply_media, r.sender_id AS reply_sender_id,
                       ru.name AS reply_sender_name
                FROM messages m 
                JOIN users u ON u.id = m.sender_id 
                LEFT JOIN messages r ON r.id = m.reply_to_id
                LEFT JOIN users ru ON ru.id = r.sender_id
                WHERE m.chat_id = ? ORDER BY m.id ASC
            """, (chat_id,)).fetchall()

        messages = []
        for r in rows:
            m = dict(r)
            atts = db.execute("SELECT url, media_type FROM message_attachments WHERE message_id=?",
                              (m["id"],)).fetchall()
            m["attachments"] = [dict(a) for a in atts]

            if m["reply_to_id"]:
                m["reply_to"] = {
                    "id": m["reply_to_id"],
                    "text": m["reply_text"] or "",
                    "media": m["reply_media"] or "",
                    "sender_name": m["reply_sender_name"] or ""
                }
            messages.append(m)

        peer = db.execute("SELECT name, avatar_url FROM users WHERE id=?", (peer_id,)).fetchone()
        return jsonify({"ok": True, "messages": messages, "peer": dict(peer), "unread_id": unread_id})


@app.route("/api/chat/<int:peer_id>/read_until", methods=["POST"])
@login_required
def api_chat_read_until(peer_id):
    uid = session["user_id"]
    data = request.get_json(silent=True) or {}
    max_id = data.get("message_id")
    if not max_id: return jsonify({"ok": False, "error": "no_id"}), 400

    chat_id = get_or_create_chat(uid, peer_id)
    db = get_db()

    # Помечаем прочитанными ВСЕ сообщения от собеседника до этого ID
    db.execute("UPDATE messages SET is_read=1 WHERE chat_id=? AND sender_id!=? AND id<=?", (chat_id, uid, max_id))
    db.commit()

    # Считаем новые непрочитанные
    chat_unread = db.execute("SELECT COUNT(*) AS c FROM messages WHERE chat_id=? AND sender_id!=? AND is_read=0",
                             (chat_id, uid)).fetchone()["c"]
    total_msgs = db.execute("""
        SELECT COUNT(*) AS c FROM messages m
        JOIN chats c ON c.id = m.chat_id
        WHERE (c.user1_id = ? OR c.user2_id = ?) AND m.sender_id != ? AND m.is_read = 0
    """, (uid, uid, uid)).fetchone()["c"]
    notifs = db.execute("SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND is_read=0", (uid,)).fetchone()["c"]

    return jsonify({"ok": True, "chat_unread": chat_unread, "total_msgs": total_msgs, "notifs": notifs})


@app.route("/api/notifications")
@login_required
def api_notifications():
    db = get_db()
    uid = session["user_id"]
    rows = db.execute("""
        SELECT n.*, u.name AS actor_name, u.avatar_url AS actor_avatar, a.image AS artwork_image, n.comment_id,
               (SELECT text FROM comments WHERE artwork_id = n.artwork_id AND user_id = n.actor_id ORDER BY id DESC LIMIT 1) AS comment_text
        FROM notifications n
        JOIN users u ON u.id = n.actor_id
        LEFT JOIN artworks a ON a.id = n.artwork_id
        WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 50
    """, (uid,)).fetchall()
    db.execute("UPDATE notifications SET is_read=1 WHERE user_id=?", (uid,))
    db.commit()
    return jsonify({"ok": True, "notifications": [dict(r) for r in rows]})


@app.route("/api/upload_media", methods=["POST"])
@login_required
def upload_media():
    file = request.files.get("file")
    if not file or not file.filename: return jsonify({"ok": False}), 400

    ext = file.filename.rsplit(".", 1)[1].lower()
    if ext not in {"jpg", "jpeg", "png", "gif", "webp", "mp4", "webm", "mov", "m4v"}:
        return jsonify({"ok": False, "error": "bad_ext"}), 400

    fname = f"chat_{uuid.uuid4().hex}.{ext}"
    os.makedirs(UPLOAD_DIR, exist_ok=True)
    file.save(os.path.join(UPLOAD_DIR, secure_filename(fname)))

    url = url_for("static", filename=f"uploads/{fname}")
    mtype = "video" if ext in {"mp4", "webm", "mov", "m4v"} else "image"

    return jsonify({"ok": True, "url": url, "type": mtype})


@app.route("/api/chat/message/<int:msg_id>/delete", methods=["POST"])
@login_required
def delete_message(msg_id):
    db = get_db()
    row = db.execute("SELECT sender_id FROM messages WHERE id=?", (msg_id,)).fetchone()
    if row and row["sender_id"] == session["user_id"]:
        db.execute("DELETE FROM messages WHERE id=?", (msg_id,))
        db.commit()
        return jsonify({"ok": True})
    return jsonify({"ok": False}), 403


@app.route("/api/chat/message/<int:msg_id>/edit", methods=["POST"])
@login_required
def edit_message(msg_id):
    db = get_db()
    row = db.execute("SELECT sender_id FROM messages WHERE id=?", (msg_id,)).fetchone()
    if row and row["sender_id"] == session["user_id"]:
        data = request.get_json()
        text = (data.get("text") or "").strip()
        if text:
            db.execute("UPDATE messages SET text=? WHERE id=?", (text, msg_id))
            db.commit()
            return jsonify({"ok": True})
    return jsonify({"ok": False}), 403


_bootstrap_admin()

if __name__ == "__main__":
    app.run(debug=True)
