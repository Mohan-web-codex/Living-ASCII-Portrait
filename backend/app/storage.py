from __future__ import annotations

import json
import os
import queue
import sqlite3
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Optional, TypeVar

from .schemas import PortraitResponse, generate_unique_slug

try:
    import psycopg
    from psycopg.rows import dict_row
except ImportError:  # pragma: no cover
    psycopg = None
    dict_row = None

T = TypeVar("T")

BACKEND_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SQLITE_PATH = BACKEND_ROOT / "data" / "portraits.db"
LRU_MAX_ENTRIES = 64


class PortraitStorage:
    """Unified repository supporting Neon Postgres (DATABASE_URL) with connection reuse or local SQLite fallback."""

    def __init__(self, database_url: Optional[str] = None, sqlite_path: Optional[Path] = None) -> None:
        self.database_url = (database_url or os.environ.get("DATABASE_URL") or "").strip() or None
        self.sqlite_path = sqlite_path or Path(
            os.environ.get("PORTRAIT_DB_PATH") or str(DEFAULT_SQLITE_PATH)
        )
        self._init_lock = threading.Lock()
        self._initialized = False
        self._last_error: Optional[str] = None
        self._pg_pool: queue.LifoQueue[Any] = queue.LifoQueue(maxsize=4)
        self._cache_lock = threading.Lock()
        self._lru_cache: OrderedDict[str, PortraitResponse] = OrderedDict()

    def _cache_get(self, slug: str) -> Optional[PortraitResponse]:
        with self._cache_lock:
            item = self._lru_cache.get(slug)
            if item is None:
                return None
            self._lru_cache.move_to_end(slug)
            return item.model_copy()

    def _cache_put(self, record: PortraitResponse) -> None:
        with self._cache_lock:
            self._lru_cache[record.slug] = record.model_copy()
            self._lru_cache.move_to_end(record.slug)
            while len(self._lru_cache) > LRU_MAX_ENTRIES:
                self._lru_cache.popitem(last=False)

    @property
    def backend_kind(self) -> str:
        return "postgres" if self.database_url else "sqlite"

    @property
    def is_ready(self) -> bool:
        return self._initialized

    @property
    def last_error(self) -> Optional[str]:
        return self._last_error

    def close_pool(self) -> None:
        while True:
            try:
                conn = self._pg_pool.get_nowait()
            except queue.Empty:
                break
            try:
                if not conn.closed:
                    conn.close()
            except Exception:
                pass

    def _acquire_pg(self):
        assert psycopg is not None and self.database_url is not None
        while True:
            try:
                conn = self._pg_pool.get_nowait()
            except queue.Empty:
                return psycopg.connect(
                    self.database_url,
                    autocommit=True,
                    row_factory=dict_row,
                    connect_timeout=5,
                    prepare_threshold=None,
                )
            if not getattr(conn, "closed", True):
                return conn
            try:
                conn.close()
            except Exception:
                pass

    def _release_pg(self, conn: Any) -> None:
        if conn is None or getattr(conn, "closed", True):
            return
        try:
            self._pg_pool.put_nowait(conn)
        except queue.Full:
            try:
                conn.close()
            except Exception:
                pass

    def _with_pg_conn(self, fn: Callable[[Any], T]) -> T:
        assert psycopg is not None
        last_exc: Optional[Exception] = None
        for attempt in range(2):
            conn = self._acquire_pg()
            try:
                result = fn(conn)
                self._release_pg(conn)
                return result
            except (psycopg.OperationalError, psycopg.InterfaceError) as exc:
                last_exc = exc
                try:
                    conn.close()
                except Exception:
                    pass
                if attempt == 0:
                    continue
                raise
            except Exception:
                self._release_pg(conn)
                raise
        assert last_exc is not None
        raise last_exc

    def init_db(self) -> None:
        if self._initialized:
            return
        with self._init_lock:
            if self._initialized:
                return
            try:
                if self.database_url:
                    if psycopg is None:
                        raise RuntimeError("psycopg is required when DATABASE_URL is configured.")
                    schema_sql = (BACKEND_ROOT / "schema.sql").read_text(encoding="utf-8")

                    def _apply_schema(conn: Any) -> None:
                        with conn.cursor() as cur:
                            cur.execute(schema_sql)

                    self._with_pg_conn(_apply_schema)
                    self._last_error = None
                    self._initialized = True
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
                self._last_error = None
                self._initialized = True
            except Exception as exc:
                import re

                raw_msg = str(exc).strip().splitlines()[0] if str(exc).strip() else exc.__class__.__name__
                self._last_error = re.sub(r"://[^/@\s]+@", "://***@", raw_msg)[:140]
                raise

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
                    created = self._insert_postgres(
                        slug, recipient_name, occasion, custom_reason, serialized_data
                    )
                else:
                    created = self._insert_sqlite(
                        slug, recipient_name, occasion, custom_reason, serialized_data
                    )
                self._cache_put(created)
                return created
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
        def _exec(conn: Any) -> PortraitResponse:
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

        return self._with_pg_conn(_exec)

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
        cached = self._cache_get(slug)
        if cached is not None and not increment_view:
            return cached

        self.init_db()

        if cached is not None and increment_view:
            if self.database_url:
                def _bump_pg(conn: Any) -> Optional[int]:
                    with conn.cursor() as cur:
                        cur.execute(
                            "UPDATE portraits SET view_count = view_count + 1 WHERE slug = %s RETURNING view_count",
                            (slug,),
                        )
                        row = cur.fetchone()
                        return int(row["view_count"]) if row else None

                new_count = self._with_pg_conn(_bump_pg)
            else:
                with sqlite3.connect(self.sqlite_path) as conn:
                    cur = conn.execute(
                        "UPDATE portraits SET view_count = view_count + 1 WHERE slug = ? RETURNING view_count",
                        (slug,),
                    )
                    row = cur.fetchone()
                    conn.commit()
                    new_count = int(row[0]) if row else None

            if new_count is not None:
                updated = cached.model_copy(update={"viewCount": new_count})
                self._cache_put(updated)
                return updated

        if self.database_url:
            def _fetch_pg(conn: Any) -> Optional[PortraitResponse]:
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

            record = self._with_pg_conn(_fetch_pg)
            if record is not None:
                self._cache_put(record)
            return record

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
            record = PortraitResponse(
                slug=row["slug"],
                recipientName=row["recipient_name"],
                occasion=row["occasion"],
                customReason=row["custom_reason"],
                createdAt=row["created_at"],
                viewCount=int(row["view_count"]),
                portraitData=json.loads(row["portrait_data"]),
            )
            self._cache_put(record)
            return record
