"""Time helpers. Everything is stored as naive UTC and shown in IST.

India has one time zone with no daylight saving, so a fixed offset is exact
and avoids needing the tz database on Windows.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Annotated

from pydantic import AfterValidator, PlainSerializer

IST = timezone(timedelta(hours=5, minutes=30), name="IST")


def utcnow() -> datetime:
    """Current time as naive UTC, to the second."""
    return datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)


def to_naive_utc(value: datetime) -> datetime:
    """Aware values are converted to UTC; naive values are taken as UTC already."""
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def to_ist(value: datetime) -> datetime:
    return to_naive_utc(value).replace(tzinfo=timezone.utc).astimezone(IST)


def from_ist(year: int, month: int, day: int, hour: int = 0, minute: int = 0) -> datetime:
    """Build a naive UTC datetime from an IST wall-clock time."""
    return datetime(year, month, day, hour, minute, tzinfo=IST).astimezone(timezone.utc).replace(tzinfo=None)


def ist_date(value: datetime) -> date:
    return to_ist(value).date()


def iso_z(value: datetime) -> str:
    return to_naive_utc(value).isoformat(timespec="seconds") + "Z"


def format_ist(value: datetime, with_date: bool = True) -> str:
    local = to_ist(value)
    return local.strftime("%d %b %Y, %H:%M IST") if with_date else local.strftime("%H:%M IST")


def humanise_minutes(minutes: float) -> str:
    minutes = int(round(minutes))
    if minutes < 60:
        return f"{minutes} min"
    hours, rem = divmod(minutes, 60)
    if hours < 48:
        return f"{hours} h {rem:02d} min"
    days, hours = divmod(hours, 24)
    return f"{days} d {hours} h"


# Use in API schemas: accepts aware or naive input, always emits `...Z`.
UTCDateTime = Annotated[datetime, AfterValidator(to_naive_utc), PlainSerializer(iso_z, return_type=str)]
