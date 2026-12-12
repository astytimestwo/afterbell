"""Request and response shapes for the API. Every input is validated here."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.timeutil import UTCDateTime

ReporterType = Literal["health_worker", "hostel_warden", "hospital", "ambulance", "partner_app", "citizen", "unknown"]
Exposure = Literal["liquor", "shared_meal", "water_source", "animal_bite", "none_known"]
Setting = Literal["hostel", "village", "feast", "worksite", "school", "unknown"]
HazardHint = Literal["methanol", "snakebite", "outbreak", "unknown"]

EXPOSURE_LABELS: dict[str, str] = {
    "liquor": "Liquor",
    "shared_meal": "Shared meal",
    "water_source": "Water source",
    "animal_bite": "Animal bite",
    "none_known": "None known",
}
SETTING_LABELS: dict[str, str] = {
    "hostel": "Hostel",
    "village": "Village",
    "feast": "Feast",
    "worksite": "Worksite",
    "school": "School",
    "unknown": "Not stated",
}


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ExtractedFields(BaseModel):
    """What the report reader pulls out of a free-text report."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)

    reporter_type: ReporterType = "unknown"
    place_text: str | None = Field(default=None, max_length=200)
    district: str | None = Field(default=None, max_length=60)
    block: str | None = Field(default=None, max_length=60)
    number_ill: int | None = Field(default=None, ge=0, le=100000)
    deaths: int | None = Field(default=None, ge=0, le=100000)
    symptoms: list[str] = Field(default_factory=list, max_length=30)
    exposure: Exposure = "none_known"
    onset_text: str | None = Field(default=None, max_length=120)
    setting: Setting = "unknown"
    age_group: str | None = Field(default=None, max_length=40)

    @field_validator("symptoms")
    @classmethod
    def _clean_symptoms(cls, value: list[str]) -> list[str]:
        seen: list[str] = []
        for item in value:
            key = str(item).strip().lower().replace(" ", "_")[:40]
            if key and key not in seen:
                seen.append(key)
        return seen


class SignalIn(StrictModel):
    """A report sent to the hub by an operator or a partner app."""

    text: str = Field(min_length=3, max_length=4000, description="The report in free text, any language.")
    source: ReporterType = Field(default="unknown", description="Who is reporting.")
    channel: Literal["text", "voice", "api"] = "text"
    hazard_hint: HazardHint | None = Field(default=None, description="What the sending app believes this is.")
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    count: int | None = Field(default=None, ge=0, le=100000, description="People affected, if the app already knows.")
    district: str | None = Field(default=None, max_length=60)
    block: str | None = Field(default=None, max_length=60)


class FacilityRoute(BaseModel):
    facility: str
    kind: str
    district: str
    lat: float
    lon: float
    distance_km: float | None
    item: str
    item_label: str
    units: int
    also: dict[str, int] = Field(default_factory=dict, description="Other relevant stock at the same facility.")
    is_simulated: bool = Field(default=True, description="Stock figures are simulated in this prototype.")
    location_source: str = "osm"


class RoutingAdvice(BaseModel):
    summary: str
    facilities: list[FacilityRoute] = Field(default_factory=list)
    gap: bool = False
    is_simulated: bool = True


class SignalResult(BaseModel):
    signal_id: str
    received_at: UTCDateTime
    extraction_mode: Literal["rules", "llm"]
    extracted: ExtractedFields
    redactions: list[dict]
    district: str | None
    block: str | None
    syndrome: str | None
    flagged: bool
    rule: dict | None = Field(default=None, description="The detection rule that fired, with its numbers.")
    incident_id: str | None = Field(default=None, description="The incident this signal opened or joined.")
    incident_created: bool = False
    incident_title: str | None = None
    severity: str | None = None
    routing: RoutingAdvice | None = None
    is_simulated: bool = True
    stored: bool = True


class NearestResponse(BaseModel):
    item: str
    item_label: str
    lat: float
    lon: float
    facilities: list[FacilityRoute]
    note: str
    is_simulated: bool = True


class LoginIn(StrictModel):
    passcode: str = Field(min_length=1, max_length=200)


class TaskUpdateIn(StrictModel):
    done: bool = True


ConfirmedCause = Literal[
    "toxic_exposure",
    "food_poisoning",
    "diarrhoeal_waterborne",
    "viral_hepatitis",
    "typhoid",
    "mosquito_borne",
    "scrub_typhus_lepto",
    "rash_illness",
    "encephalitis",
    "snakebite",
    "other_unknown_fever",
]


class CloseIncidentIn(StrictModel):
    confirmed_cause: ConfirmedCause  # a fixed list, never free text
    note: str = Field(default="", max_length=500)


class RecallAddIn(StrictModel):
    count: int = Field(default=5, ge=1, le=25)
    village: str = Field(default="", max_length=80)


class RecallUpdateIn(StrictModel):
    contact_status: Literal["not_contacted", "contacted", "at_hospital", "unreachable"]
    feeling: Literal["well", "unwell", "unknown"] | None = None


class HostelReportIn(StrictModel):
    """Daily hostel count. Counts and symptoms only: never children's names."""

    report_date: date | None = None
    present: int = Field(ge=0, le=5000)
    sick: int = Field(ge=0, le=5000)
    symptoms: list[str] = Field(default_factory=list, max_length=20)
    note: str = Field(default="", max_length=500)

    @field_validator("symptoms")
    @classmethod
    def _limit(cls, value: list[str]) -> list[str]:
        return [str(v).strip().lower()[:40] for v in value if str(v).strip()]


class AlertDraftIn(StrictModel):
    template_id: str | None = Field(default=None, max_length=40)


class EventNoteIn(StrictModel):
    note: str = Field(min_length=2, max_length=500)
