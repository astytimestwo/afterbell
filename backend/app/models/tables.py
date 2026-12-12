"""Database tables. Times are naive UTC. Anything a viewer could mistake for fact
carries `is_simulated`."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from pydantic import NaiveDatetime
from sqlalchemy import JSON, Column, Text, UniqueConstraint
from sqlmodel import Field, SQLModel

from app.core.timeutil import utcnow

# Clock stages, in the order they are shown.
STAGES: tuple[str, ...] = (
    "first_signal",
    "incident_opened",
    "cause_suspected",
    "officials_notified",
    "antidote_requested",
    "antidote_dispatched",
    "first_patient_treated",
    "alert_drafted",
    "alert_approved",
    "closed",
)

STAGE_LABELS: dict[str, str] = {
    "first_signal": "First signal",
    "incident_opened": "Incident opened",
    "cause_suspected": "Cause suspected",
    "officials_notified": "Officials notified",
    "antidote_requested": "Antidote requested",
    "antidote_dispatched": "Antidote dispatched",
    "first_patient_treated": "First patient treated",
    "alert_drafted": "Alert drafted",
    "alert_approved": "Alert approved",
    "closed": "Closed",
}

STOCK_ITEMS: dict[str, str] = {
    "fomepizole": "Fomepizole (antidote)",
    "medical_ethanol": "Medical ethanol",
    "dialysis_slots": "Dialysis slots",
    "anti_venom": "Anti-venom",
    "ventilator_beds": "Ventilator beds",
    "icu_beds": "ICU beds",
}


class Signal(SQLModel, table=True):
    """One incoming report."""

    __tablename__ = "signals"

    id: int | None = Field(default=None, primary_key=True)
    public_id: str = Field(index=True, unique=True)
    source: str  # health_worker, hostel_warden, hospital, ambulance, partner_app, citizen, unknown
    channel: str = "text"  # text, voice, hostel_form, api
    received_at: NaiveDatetime = Field(default_factory=utcnow, index=True)
    raw_text: str = Field(sa_column=Column(Text, nullable=False))  # stored after local redaction
    extracted: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    extraction_mode: str = "rules"  # rules or llm
    redactions: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    hazard_hint: str | None = None
    district: str | None = Field(default=None, index=True)
    block: str | None = None
    lat: float | None = None
    lon: float | None = None
    number_ill: int | None = None
    deaths: int | None = None
    syndrome: str | None = None
    incident_id: int | None = Field(default=None, foreign_key="incidents.id", index=True)
    submitted_by: str = "operator"
    is_simulated: bool = True


class Incident(SQLModel, table=True):
    __tablename__ = "incidents"

    id: int | None = Field(default=None, primary_key=True)
    public_id: str = Field(index=True, unique=True)
    hazard: str = Field(index=True)  # methanol, hostel_outbreak, cluster, snakebite
    title: str
    status: str = Field(default="open", index=True)  # open or closed
    severity: str = "moderate"  # critical, high, moderate, low
    district: str | None = Field(default=None, index=True)
    block: str | None = None
    place: str | None = None
    lat: float | None = None
    lon: float | None = None
    first_signal_at: NaiveDatetime
    opened_at: NaiveDatetime = Field(default_factory=utcnow)
    closed_at: NaiveDatetime | None = None
    playbook_id: str
    flag: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    likely_cause: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    confirmed_cause: str | None = None
    total_ill: int = 0
    total_deaths: int = 0
    hostel_id: int | None = Field(default=None, foreign_key="hostels.id")
    is_simulated: bool = True


class IncidentEvent(SQLModel, table=True):
    """The incident clock: one row per step, with who and when."""

    __tablename__ = "incident_events"

    id: int | None = Field(default=None, primary_key=True)
    incident_id: int = Field(foreign_key="incidents.id", index=True)
    stage: str  # one of STAGES, or "note"
    at: NaiveDatetime = Field(default_factory=utcnow)
    actor: str = "system"
    note: str = ""
    is_simulated: bool = True


class Task(SQLModel, table=True):
    __tablename__ = "tasks"

    id: int | None = Field(default=None, primary_key=True)
    incident_id: int = Field(foreign_key="incidents.id", index=True)
    key: str
    title: str
    detail: str = ""
    owner_role: str = ""
    due_at: NaiveDatetime
    status: str = "todo"  # todo or done
    done_at: NaiveDatetime | None = None
    done_by: str | None = None
    stage: str | None = None  # clock stage logged when the task is completed
    sort: int = 0


class Facility(SQLModel, table=True):
    """A hospital. Name and location are real (OpenStreetMap); stock is simulated."""

    __tablename__ = "facilities"

    id: int | None = Field(default=None, primary_key=True)
    key: str = Field(index=True, unique=True)
    name: str
    kind: str
    district: str = Field(index=True)
    lat: float
    lon: float
    location_source: str = "osm"
    osm_ref: str | None = None


class Stock(SQLModel, table=True):
    __tablename__ = "stock"
    __table_args__ = (UniqueConstraint("facility_id", "item", name="uq_stock_facility_item"),)

    id: int | None = Field(default=None, primary_key=True)
    facility_id: int = Field(foreign_key="facilities.id", index=True)
    item: str = Field(index=True)
    quantity: int = 0
    updated_at: NaiveDatetime = Field(default_factory=utcnow)
    is_simulated: bool = True


class ExposedPerson(SQLModel, table=True):
    """Synthetic recall list entry. Never a real person."""

    __tablename__ = "exposed_persons"

    id: int | None = Field(default=None, primary_key=True)
    incident_id: int = Field(foreign_key="incidents.id", index=True)
    label: str  # obviously fake, for example "Test Person 07"
    phone: str  # obviously fake, for example "00000-00007"
    village: str = ""
    contact_status: str = "not_contacted"  # not_contacted, contacted, at_hospital, unreachable
    feeling: str = "unknown"  # well, unwell, unknown
    added_at: NaiveDatetime = Field(default_factory=utcnow)
    updated_at: NaiveDatetime | None = None
    is_simulated: bool = True


class OfficialAlert(SQLModel, table=True):
    """A cached item from the national alert feed (real)."""

    __tablename__ = "official_alerts"

    id: int | None = Field(default=None, primary_key=True)
    identifier: str = Field(index=True, unique=True)
    title: str = Field(sa_column=Column(Text, nullable=False))
    link: str
    published_at: NaiveDatetime = Field(index=True)
    fetched_at: NaiveDatetime = Field(default_factory=utcnow)
    sender: str | None = None
    event: str | None = None
    severity: str | None = None
    urgency: str | None = None
    area_desc: str | None = Field(default=None, sa_column=Column(Text))
    headline_en: str | None = Field(default=None, sa_column=Column(Text))
    expires_at: NaiveDatetime | None = None
    status: str | None = None
    is_odisha: bool = Field(default=False, index=True)
    districts: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    detail_fetched: bool = False
    category: str | None = None  # CAP category of the English info block (Met, Health ...)
    etag: str | None = None  # sent back as If-None-Match, as SACHET's integration guide asks
    in_odisha_feed: bool = False  # seen on the Odisha feed page
    in_india_feed: bool = Field(default=False, index=True)  # seen on the all-India feed page


class OutbreakHistory(SQLModel, table=True):
    """A row parsed from the national weekly outbreak reports (real)."""

    __tablename__ = "outbreak_history"

    id: int | None = Field(default=None, primary_key=True)
    outbreak_id: str = Field(index=True, unique=True)
    state: str
    district: str = Field(index=True)  # normalised
    district_as_reported: str
    disease: str
    cause_group: str = Field(index=True)
    cases: int | None = None
    deaths: int | None = None
    start_date: date | None = None
    report_date: date | None = None
    status: str | None = None
    narrative: str = Field(default="", sa_column=Column(Text, nullable=False))
    year: int = Field(index=True)
    week: int
    month: int | None = Field(default=None, index=True)
    source_url: str = ""


class AlertOut(SQLModel, table=True):
    """A drafted public alert. Drafted and previewed only, never sent."""

    __tablename__ = "alerts_out"

    id: int | None = Field(default=None, primary_key=True)
    public_id: str = Field(index=True, unique=True)
    incident_id: int = Field(foreign_key="incidents.id", index=True)
    template_id: str
    status: str = "draft"  # draft or approved
    texts: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    cap_xml: str = Field(default="", sa_column=Column(Text, nullable=False))
    created_at: NaiveDatetime = Field(default_factory=utcnow)
    created_by: str = "operator"
    approved_at: NaiveDatetime | None = None
    is_simulated: bool = True


class AiAudit(SQLModel, table=True):
    """Every AI call, with what the gateway reported about it."""

    __tablename__ = "ai_audit"

    id: int | None = Field(default=None, primary_key=True)
    at: NaiveDatetime = Field(default_factory=utcnow, index=True)
    purpose: str  # extraction, alert_translation, briefing ...
    backend: str  # prune, rules, baseline, adaption, gnani
    model_requested: str | None = None
    model_answered: str | None = None
    input_hash: str = ""
    local_redactions: list[dict[str, Any]] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    cache_hit: bool | None = None
    gateway_fields_masked: list[str] | None = Field(default=None, sa_column=Column(JSON))
    receipt_signature: str | None = None
    receipt_signing_key_id: str | None = None
    gateway_metadata: dict[str, Any] | None = Field(default=None, sa_column=Column(JSON))
    ok: bool = True
    error: str | None = None
    latency_ms: int | None = None
    signal_public_id: str | None = None
    is_simulated: bool = False


class Hostel(SQLModel, table=True):
    __tablename__ = "hostels"

    id: int | None = Field(default=None, primary_key=True)
    key: str = Field(index=True, unique=True)
    name: str
    district: str
    block: str | None = None
    lat: float | None = None
    lon: float | None = None
    residents: int = 0
    is_simulated: bool = True


class HostelReport(SQLModel, table=True):
    """Daily count from a hostel. Counts and symptoms only, never names."""

    __tablename__ = "hostel_reports"
    __table_args__ = (UniqueConstraint("hostel_id", "report_date", name="uq_hostel_day"),)

    id: int | None = Field(default=None, primary_key=True)
    hostel_id: int = Field(foreign_key="hostels.id", index=True)
    report_date: date = Field(index=True)
    present: int
    sick: int
    symptoms: list[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    note: str = ""
    received_at: NaiveDatetime = Field(default_factory=utcnow)
    flagged: bool = False
    flag_reason: str = ""
    signal_id: int | None = Field(default=None, foreign_key="signals.id")
    is_simulated: bool = True


class Meta(SQLModel, table=True):
    """Small key-value store (seed markers, feed status)."""

    __tablename__ = "meta"

    key: str = Field(primary_key=True)
    value: dict[str, Any] = Field(default_factory=dict, sa_column=Column(JSON, nullable=False))
    updated_at: NaiveDatetime = Field(default_factory=utcnow)
