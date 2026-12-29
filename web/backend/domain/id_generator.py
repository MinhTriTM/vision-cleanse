"""Meaningful, collision-resistant ID generator for VisionCleanse.

Format:
    <PREFIX>-<TAG>-<YYYYMMDD>-<RAND6>
Example:
    DS-YL-20261229-K2P9D4  (YOLO dataset created on 2026-12-29)

Alphabet excludes ambiguous characters (0, O, 1, I, L).
"""

from __future__ import annotations

import re
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone

SAFE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
RAND_LENGTH = 6

ID_PATTERN = re.compile(r"^(?P<prefix>[A-Z]{2,3})-(?P<tag>[A-Z]{2})-(?P<date>\d{8})-(?P<rand>[2-9A-HJ-NP-Z]{6})$")

VALID_TAGS: dict[str, set[str]] = {
    "USR": {"US", "MD", "AD"},
    "DS": {"YL", "CC", "CL", "CS"},
    "PST": {"DS", "SC", "PR", "QS", "GD"},
    "CMT": {"GN", "RP"},
    "SCN": {"DR", "AP"},
    "QRN": {"EX", "NR"},
    "PIN": {"DS", "PR"},
    "SOC": {"GH", "OR", "LI", "FB", "WB"},
    "AUD": {"AU", "RB", "QR", "SY", "SE"},
}


@dataclass(frozen=True)
class ParsedId:
    prefix: str
    tag: str
    date_str: str
    rand: str


def generate_id(prefix: str, tag: str, *, now: datetime | None = None) -> str:
    """Generate a meaningful ID using CSPRNG randomness."""
    p = prefix.strip().upper()
    t = tag.strip().upper()
    if p not in VALID_TAGS:
        raise ValueError(f"Unsupported ID prefix: {p!r}")
    if t not in VALID_TAGS[p]:
        raise ValueError(f"Unsupported tag {t!r} for prefix {p!r} (allowed: {sorted(VALID_TAGS[p])})")
    dt = now if now is not None else datetime.now(timezone.utc)
    date_str = dt.strftime("%Y%m%d")
    rand_part = "".join(secrets.choice(SAFE_ALPHABET) for _ in range(RAND_LENGTH))
    return f"{p}-{t}-{date_str}-{rand_part}"


def parse_id(value: str) -> ParsedId | None:
    """Parse an ID into its components, or return None if invalid."""
    m = ID_PATTERN.match(value.strip())
    if not m:
        return None
    prefix, tag, date_str = m.group("prefix"), m.group("tag"), m.group("date")
    if prefix not in VALID_TAGS or tag not in VALID_TAGS[prefix]:
        return None
    try:
        datetime.strptime(date_str, "%Y%m%d")
    except ValueError:
        return None
    return ParsedId(
        prefix=prefix,
        tag=tag,
        date_str=date_str,
        rand=m.group("rand"),
    )


def is_valid_id(value: str, expected_prefix: str | None = None) -> bool:
    """Return True when value matches the VisionCleanse ID standard."""
    parsed = parse_id(value)
    if parsed is None:
        return False
    if expected_prefix is not None and parsed.prefix != expected_prefix.strip().upper():
        return False
    return True
