import sqlite3
import os

DB_PATH = os.path.join("instance", "artspace.db")
if os.path.exists(DB_PATH):
    db = sqlite3.connect(DB_PATH)

    # Миграция для комментариев
    comm_cols = {r[1] for r in db.execute("PRAGMA table_info(comments)")}
    if "reply_to_id" not in comm_cols:
        db.execute("ALTER TABLE comments ADD COLUMN reply_to_id INTEGER REFERENCES comments(id)")

    # Миграция для сообщений
    msg_cols = {r[1] for r in db.execute("PRAGMA table_info(messages)")}
    if "reply_to_id" not in msg_cols:
        db.execute("ALTER TABLE messages ADD COLUMN reply_to_id INTEGER REFERENCES messages(id)")

    # Миграция для уведомлений
    notif_cols = {r[1] for r in db.execute("PRAGMA table_info(notifications)")}
    if "comment_id" not in notif_cols:
        db.execute("ALTER TABLE notifications ADD COLUMN comment_id INTEGER REFERENCES comments(id)")

    db.commit()
    db.close()
    print("✅ База обновлена!")