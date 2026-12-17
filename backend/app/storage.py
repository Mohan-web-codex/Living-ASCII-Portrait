from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from .schemas import PortraitResponse, generate_unique_slug

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover
    psycopg = None
    dict_row = None

BACKEND_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SQLITE_PATH = BACKEND_ROOT / "data" / "portraits.db"


class PortraitStorage:
    """Unified repository supporting Neon Postgres (DATABASE_URL) or local SQLite fallback."""

    def __init__(self, database_url: Optional[str] = None, sqlite_path: Optional[Path] = None) -> None:
        self.database_url = (database_url or os.environ.get("DATABASE_URL") or "").strip() or None
        self.sqlite_path = sqlite_path or Path(
            os.environ.get("PORTRAIT_DB_PATH") or str(DEFAULT_SQLITE_PATH)
        )

    @property
    def backend_kind(self) -> str:
        return "postgres" if self.database_url else "sqlite"

    def init_db(self) -> None:
        if self.database_url:
            if psycopg is None:
                raise RuntimeError("psycopg is required when DATABASE_URL is configured.")
            schema_sql = (BACKEND_ROOT / "schema.sql").read_text(encoding="utf-8")
            with psycopg.connect(self.database_url, autocommit=True) as conn:
                with conn.cursor() as cur:
                    cur.execute(schema_sql)
            return

        self.sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(self.sqlite_path) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS portraits (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    slug TEXT NOT NULL UNIQUE,
                    recipient_name TEXT NOT NULL,
                    occasion TEXT NOT NULL,
                    custom_reason TEXT,
                    portrait_data TEXT NOT NULL,
                    view_count INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_portraits_slug ON portraits (slug)")
            conn.commit()

    def create_portrait(
        self,
        recipient_name: str,
        occasion: str,
        custom_reason: Optional[str],
        portrait_data: Dict[str, Any],
    ) -> PortraitResponse:
        self.init_db()
        serialized_data = json.dumps(portrait_data, separators=(",", ":"))

        for attempt in range(8):
            suffix_len = 3 if attempt < 4 else 4
            slug = generate_unique_slug(recipient_name, suffix_length=suffix_len)
            try:
                if self.database_url:
                    return self._insert_postgres(
                        slug, recipient_name, occasion, custom_reason, serialized_data
                    )
                return self._insert_sqlite(
                    slug, recipient_name, occasion, custom_reason, serialized_data
                )
            except Exception as exc:
                msg = str(exc).lower()
                if "unique" in msg or "duplicate" in msg:
                    continue
                raise

        raise RuntimeError("Failed to generate a unique portrait slug after multiple attempts.")

    def _insert_postgres(
        self,
        slug: str,
        recipient_name: str,
        occasion: str,
        custom_reason: Optional[str],
        serialized_data: str,
    ) -> PortraitResponse:
        assert psycopg is not None and self.database_url is not None
        with psycopg.connect(self.database_url, autocommit=True, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO portraits (slug, recipient_name, occasion, custom_reason, portrait_data)
                    VALUES (%s, %s, %s, %s, %s::jsonb)
                    RETURNING slug, recipient_name, occasion, custom_reason, portrait_data, view_count, created_at
                    """,
                    (slug, recipient_name, occasion, custom_reason, serialized_data),
                )
                row = cur.fetchone()
                assert row is not None
                created = row["created_at"]
                created_iso = (
                    created.isoformat() if hasattr(created, "isoformat") else str(created)
                )
                data = (
                    json.loads(row["portrait_data"])
                    if isinstance(row["portrait_data"], str)
                    else row["portrait_data"]
                )
                return PortraitResponse(
                    slug=row["slug"],
                    recipientName=row["recipient_name"],
                    occasion=row["occasion"],
                    customReason=row["custom_reason"],
                    createdAt=created_iso,
                    viewCount=int(row["view_count"]),
                    portraitData=data,
                )

    def _insert_sqlite(
        self,
        slug: str,
        recipient_name: str,
        occasion: str,
        custom_reason: Optional[str],
        serialized_data: str,
    ) -> PortraitResponse:
        created_at = datetime.now(timezone.utc).isoformat()
        with sqlite3.connect(self.sqlite_path) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute(
                """
                INSERT INTO portraits (slug, recipient_name, occasion, custom_reason, portrait_data, view_count, created_at)
                VALUES (?, ?, ?, ?, ?, 0, ?)
                """,
                (slug, recipient_name, occasion, custom_reason, serialized_data, created_at),
            )
            conn.commit()
            return PortraitResponse(
                slug=slug,
                recipientName=recipient_name,
                occasion=occasion,
                customReason=custom_reason,
                createdAt=created_at,
                viewCount=0,
                portraitData=json.loads(serialized_data),
            )

    def get_portrait_by_slug(
        self, slug: str, increment_view: bool = True
    ) -> Optional[PortraitResponse]:
        self.init_db()
        if self.database_url:
            assert psycopg is not None
            with psycopg.connect(self.database_url, autocommit=True, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    if increment_view:
                        cur.execute(
                            """
                            UPDATE portraits
                            SET view_count = view_count + 1
                            WHERE slug = %s
                            RETURNING slug, recipient_name, occasion, custom_reason, portrait_data, view_count, created_at
                            """,
                            (slug,),
                        )
                    else:
                        cur.execute(
                            """
                            SELECT slug, recipient_name, occasion, custom_reason, portrait_data, view_count, created_at
                            FROM portraits
                            WHERE slug = %s
                            """,
                            (slug,),
                        )
                    row = cur.fetchone()
                    if not row:
                        return None
                    created = row["created_at"]
                    created_iso = (
                        created.isoformat() if hasattr(created, "isoformat") else str(created)
                    )
                    data = (
                        json.loads(row["portrait_data"])
                        if isinstance(row["portrait_data"], str)
                        else row["portrait_data"]
                    )
                    return PortraitResponse(
                        slug=row["slug"],
                        recipientName=row["recipient_name"],
                        occasion=row["occasion"],
                        customReason=row["custom_reason"],
                        createdAt=created_iso,
                        viewCount=int(row["view_count"]),
                        portraitData=data,
                    )

        with sqlite3.connect(self.sqlite_path) as conn:
            conn.row_factory = sqlite3.Row
            if increment_view:
                cur = conn.execute(
                    """
                    UPDATE portraits
                    SET view_count = view_count + 1
                    WHERE slug = ?
                    RETURNING slug, recipient_name, occasion, custom_reason, portrait_data, view_count, created_at
                    """,
                    (slug,),
                )
            else:
                cur = conn.execute(
                    """
                    SELECT slug, recipient_name, occasion, custom_reason, portrait_data, view_count, created_at
                    FROM portraits
                    WHERE slug = ?
                    """,
                    (slug,),
                )
            row = cur.fetchone()
            conn.commit()
            if not row:
                return None
            return PortraitResponse(
                slug=row["slug"],
                recipientName=row["recipient_name"],
                occasion=row["occasion"],
                customReason=row["custom_reason"],
                createdAt=row["created_at"],
                viewCount=int(row["view_count"]),
                portraitData=json.loads(row["portrait_data"]),
            )
