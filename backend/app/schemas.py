from __future__ import annotations

import re
import secrets
import unicodedata
from typing import Any, Dict, Literal, Optional
from pydantic import BaseModel

MAX_NAME_LENGTH = 50
MAX_CUSTOM_WORDS = 20
MAX_SLUG_NAME_LENGTH = 16

ALLOWED_OCCASIONS = {
    "Birthday",
    "Love You",
    "Anniversary",
    "Congratulations",
    "Thank You",
    "Diwali",
    "Merry Christmas",
    "New Year",
    "Proposal",
    "Gift",
    "Love Note",
    "Just For You",
    "Custom",
}

RESERVED_SLUGS = {
    "api",
    "p",
    "icon",
    "icon.svg",
    "favicon",
    "favicon.ico",
    "logo-mark.svg",
    "robots",
    "robots.txt",
    "sitemap",
    "sitemap.xml",
    "_next",
    "next",
    "health",
}

SLUG_ALPHABET = "0123456789abcdefghjkmnpqrstuvwxyz"


def _sanitize_text(value: str) -> str:
    """Strip control characters (newlines, NUL, DEL, etc.) and trim outer whitespace."""
    cleaned = "".join(
        " " if ch in ("\r", "\n", "\t") else ch
        for ch in value
        if unicodedata.category(ch) != "Cc" or ch in ("\r", "\n", "\t")
    )
    return re.sub(r"\s+", " ", cleaned).strip()


def count_words(text: str) -> int:
    trimmed = text.strip()
    return len(trimmed.split()) if trimmed else 0


def slugify_name(name: str) -> str:
    normalized = unicodedata.normalize("NFKD", name)
    ascii_only = "".join(ch for ch in normalized if not unicodedata.combining(ch))
    cleaned = re.sub(r"[^a-z0-9]+", "-", ascii_only.lower().strip())
    cleaned = cleaned.strip("-")[:MAX_SLUG_NAME_LENGTH].strip("-")
    if not cleaned or cleaned in RESERVED_SLUGS:
        return "portrait"
    return cleaned


def generate_unique_slug(recipient_name: str, suffix_length: int = 3) -> str:
    prefix = slugify_name(recipient_name)
    length = 3 if suffix_length <= 3 else 4
    for _ in range(8):
        suffix = "".join(secrets.choice(SLUG_ALPHABET) for _ in range(length))
        candidate = f"{prefix}-{suffix}"
        if candidate not in RESERVED_SLUGS:
            return candidate
    return f"portrait-{''.join(secrets.choice(SLUG_ALPHABET) for _ in range(4))}"


def validate_portrait_metadata(
    recipient_name: str,
    occasion: str,
    custom_reason: Optional[str],
) -> tuple[str, str, Optional[str]]:
    clean_name = _sanitize_text(recipient_name)
    if not clean_name:
        raise ValueError("Recipient name is required.")
    if len(clean_name) > MAX_NAME_LENGTH:
        raise ValueError(f"Recipient name must be {MAX_NAME_LENGTH} characters or fewer.")

    clean_occasion = _sanitize_text(occasion)
    if not clean_occasion:
        raise ValueError("Occasion is required.")
    if clean_occasion not in ALLOWED_OCCASIONS and len(clean_occasion) > 64:
        raise ValueError("Occasion must be 64 characters or fewer.")

    clean_custom: Optional[str] = _sanitize_text(custom_reason) if custom_reason else None
    if clean_occasion == "Custom":
        if not clean_custom:
            raise ValueError("Custom occasion note is required when Custom is selected.")
        if count_words(clean_custom) > MAX_CUSTOM_WORDS:
            raise ValueError(f"Custom reason must be at most {MAX_CUSTOM_WORDS} words.")
    elif clean_custom:
        if count_words(clean_custom) > MAX_CUSTOM_WORDS:
            raise ValueError(f"Custom reason must be at most {MAX_CUSTOM_WORDS} words.")
    else:
        clean_custom = None

    return clean_name, clean_occasion, clean_custom


HealthPhase = Literal["starting_db", "loading_models", "ready"]


class HealthResponse(BaseModel):
    status: str
    phase: HealthPhase = "starting_db"
    dbReady: bool = False
    dbError: Optional[str] = None
    modelsReady: bool = False
    uptimeMs: int = 0
    bootMs: int = 0
    rssMb: float = 0.0
    visionMode: str = "auto"
    storage: str
    vision: str
    pillow: bool
    numpy: bool
    engineVersion: int = 4


class PortraitResponse(BaseModel):
    slug: str
    recipientName: str
    occasion: str
    customReason: Optional[str] = None
    createdAt: str
    viewCount: int = 0
    portraitData: Dict[str, Any]
