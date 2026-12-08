from __future__ import annotations

import re
import secrets
import unicodedata
from typing import Any, Dict, Optional
from pydantic import BaseModel

MAX_NAME_LENGTH = 50
MAX_CUSTOM_WORDS = 20

ALLOWED_OCCASIONS = {
    "Birthday",
    "Proposal",
    "Gift",
    "Anniversary",
    "Love Note",
    "Thank You",
    "Just For You",
    "Custom",
}

SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"


def count_words(text: str) -> int:
    trimmed = text.strip()
    return len(trimmed.split()) if trimmed else 0


def slugify_name(name: str) -> str:
    normalized = unicodedata.normalize("NFKD", name)
    ascii_only = "".join(ch for ch in normalized if not unicodedata.combining(ch))
    cleaned = re.sub(r"[^a-z0-9]+", "-", ascii_only.lower().strip())
    cleaned = cleaned.strip("-")[:40]
    return cleaned or "portrait"


def generate_unique_slug(recipient_name: str) -> str:
    prefix = slugify_name(recipient_name)
    suffix = "".join(secrets.choice(SLUG_ALPHABET) for _ in range(6))
    return f"{prefix}-{suffix}"


def validate_portrait_metadata(
    recipient_name: str,
    occasion: str,
    custom_reason: Optional[str],
) -> tuple[str, str, Optional[str]]:
    clean_name = recipient_name.strip()
    if not clean_name:
        raise ValueError("Recipient name is required.")
    if len(clean_name) > MAX_NAME_LENGTH:
        raise ValueError(f"Recipient name must be {MAX_NAME_LENGTH} characters or fewer.")

    clean_occasion = occasion.strip()
    if not clean_occasion:
        raise ValueError("Occasion is required.")
    if clean_occasion not in ALLOWED_OCCASIONS and len(clean_occasion) > 64:
        raise ValueError("Occasion must be 64 characters or fewer.")

    clean_custom: Optional[str] = custom_reason.strip() if custom_reason else None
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


class HealthResponse(BaseModel):
    status: str
    storage: str
    vision: str
    pillow: bool
    numpy: bool


class PortraitResponse(BaseModel):
    slug: str
    recipientName: str
    occasion: str
    customReason: Optional[str] = None
    createdAt: str
    viewCount: int = 0
    portraitData: Dict[str, Any]
