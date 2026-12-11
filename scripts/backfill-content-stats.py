#!/usr/bin/env python3
"""回填 article_content_stats（3.0.7）。

七级处理状态只需要每篇的少数字段（正文字数、正文来源、是否有七要素、
时间与来源名）。原来每次统计都以 articles 为驱动表，SQLite 按行存储，
哪怕只取 title 也会把 250MB 的 payload 读一遍；这张小表让统计只扫几 MB。

用法：
    python3 scripts/backfill-content-stats.py /opt/jianwei/data/corpus.db

只重建/补齐 article_content_stats，不改 articles 表；重复执行结果一致。
"""
import json
import sqlite3
import sys
import time

CREATE_SQL = """
CREATE TABLE article_content_stats (
  article_id TEXT PRIMARY KEY,
  payload_hash TEXT NOT NULL DEFAULT '',
  content_length INTEGER NOT NULL DEFAULT 0,
  content_basis TEXT NOT NULL DEFAULT '',
  has_seven INTEGER NOT NULL DEFAULT 0,
  sort_time INTEGER NOT NULL DEFAULT 0,
  source_name TEXT NOT NULL DEFAULT '',
  published_at TEXT,
  updated_at TEXT NOT NULL
)
"""


def main() -> int:
    db_path = sys.argv[1] if len(sys.argv) > 1 else "/opt/jianwei/data/corpus.db"
    conn = sqlite3.connect(db_path)

    columns = {row[1] for row in conn.execute("PRAGMA table_info(article_content_stats)")}
    if columns and "sort_time" not in columns:
        # 旧版只有正文三列：直接重建，派生数据可重算。
        conn.execute("DROP TABLE article_content_stats")
        conn.commit()
        columns = set()
        print("dropped legacy article_content_stats (missing sort_time)")
    if not columns:
        conn.execute(CREATE_SQL)
        conn.commit()

    known = {row[0] for row in conn.execute("SELECT article_id FROM article_content_stats")}
    total = conn.execute("SELECT COUNT(*) FROM articles").fetchone()[0]
    started = time.time()
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    written = 0
    skipped = 0
    bad_json = 0

    insert = (
        "INSERT INTO article_content_stats "
        "(article_id, payload_hash, content_length, content_basis, has_seven, "
        " sort_time, source_name, published_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(article_id) DO UPDATE SET "
        "payload_hash = excluded.payload_hash, content_length = excluded.content_length, "
        "content_basis = excluded.content_basis, has_seven = excluded.has_seven, "
        "sort_time = excluded.sort_time, source_name = excluded.source_name, "
        "published_at = excluded.published_at, updated_at = excluded.updated_at"
    )

    cursor = conn.cursor()
    cursor.execute("BEGIN")
    for article_id, payload, payload_hash, sort_time, source_name, published_at in conn.execute(
        "SELECT id, payload, COALESCE(payload_hash, ''), sort_time, source_name, published_at FROM articles"
    ):
        if article_id in known:
            skipped += 1
            continue
        try:
            data = json.loads(payload)
        except Exception:
            bad_json += 1
            continue
        content = data.get("content") or ""
        basis = data.get("contentBasis") or ""
        has_seven = 1 if data.get("sevenElements") is not None else 0
        cursor.execute(
            insert,
            (article_id, payload_hash, len(content), basis, has_seven, sort_time or 0,
             source_name or "", published_at, now),
        )
        written += 1
    conn.commit()

    print(
        f"articles={total} written={written} skipped={skipped} bad_json={bad_json} "
        f"elapsed={time.time() - started:.1f}s"
    )
    conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
