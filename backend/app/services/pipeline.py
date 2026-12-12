"""The intake pipeline: report in, incident out.

    redact -> extract -> locate -> detect -> open or join an incident -> routing advice

The live API, the seed and the Simulia replay all call the same functions. `now`
is always passed in, so the replay can run the real pipeline on a simulated clock.
"""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timedelta

from sqlmodel import Session, select

from app.core.geo import (
    blocks_adjacent,
    district_at,
    district_point,
    find_block,
    normalise_district,
)
from app.core.timeutil import ist_date, to_ist
from app.ml.features import build_feature_text
from app.ml.registry import suggest_cause
from app.models.schemas import ExtractedFields, HostelReportIn, SignalIn, SignalResult
from app.models.tables import Hostel, HostelReport, Incident, Signal
from app.services import incidents, readiness
from app.services.detection import Detection, check_cluster, check_hostel, check_methanol, check_snakebite, thresholds
from app.services.extraction import rule_extract, symptom_label, syndrome_label, syndrome_of
from app.services.redact import redact


def _extract(text: str, payload: SignalIn, session: Session | None, signal_uid: str, now: datetime) -> tuple[ExtractedFields, str]:
    """LLM through the gateway when a key is configured, rules otherwise or on failure."""
    from app.services import llm

    if session is not None and llm.enabled():
        fields = llm.extract_report(session, text, payload=payload, signal_uid=signal_uid, now=now)
        if fields is not None:
            return fields, "llm"
    fields = rule_extract(
        text,
        source=payload.source,
        hazard_hint=payload.hazard_hint,
        count=payload.count,
        district=payload.district,
        block=payload.block,
    )
    return fields, "rules"


def _locate(fields: ExtractedFields, payload: SignalIn) -> tuple[str | None, str | None, float | None, float | None]:
    district = normalise_district(payload.district) or normalise_district(fields.district)
    block_place = find_block(payload.block or fields.block, None)
    # A block name the gazetteer does not know is free text: mask it like any other.
    block = block_place.name if block_place else (redact(payload.block or fields.block or "").text[:60] or None)
    if block_place and district is None:
        district = block_place.district
    lat, lon = payload.lat, payload.lon
    if lat is not None and lon is not None:
        district = district_at(lat, lon) or district
    elif block_place is not None:
        lat, lon = block_place.lat, block_place.lon
    elif district is not None:
        lat, lon = district_point(district)
    return district, block, lat, lon


def _area(block: str | None, district: str | None) -> str:
    if block and district:
        return f"{block} block, {district}"
    return block or district or "place not stated"


def _find_methanol_incident(session: Session, signal: Signal) -> Incident | None:
    window = timedelta(hours=thresholds()["methanol"]["join_window_hours"])
    candidates = session.exec(
        select(Incident).where(Incident.hazard == "methanol", Incident.status == "open").order_by(Incident.opened_at.desc())  # type: ignore[attr-defined]
    ).all()
    for incident in candidates:
        attached = session.exec(select(Signal).where(Signal.incident_id == incident.id)).all()
        for other in attached:
            if abs(signal.received_at - other.received_at) > window:
                continue
            if signal.block and other.block:
                if blocks_adjacent(signal.block, other.block):
                    return incident
            elif signal.district and signal.district == other.district:
                return incident  # a block is missing on one side: fall back to the district
    return None


def _cluster_candidates(session: Session, signal: Signal, now: datetime) -> list[Signal]:
    window = timedelta(hours=thresholds()["general_cluster"]["window_hours"])
    query = select(Signal).where(
        Signal.syndrome == signal.syndrome,
        Signal.district == signal.district,
        Signal.received_at >= now - window,
        Signal.channel != "hostel_form",
    )
    rows = session.exec(query).all()
    if signal.block:
        rows = [r for r in rows if r.block == signal.block]
    return rows


def _model_cause(signals: list[Signal], now: datetime) -> dict | None:
    symptoms: list[str] = []
    settings: Counter[str] = Counter()
    exposures: Counter[str] = Counter()
    ages: Counter[str] = Counter()
    for s in signals:
        extracted = s.extracted or {}
        for symptom in extracted.get("symptoms", []):
            if symptom not in symptoms:
                symptoms.append(symptom)
        if extracted.get("setting") and extracted["setting"] != "unknown":
            settings[extracted["setting"]] += 1
        if extracted.get("exposure") and extracted["exposure"] != "none_known":
            exposures[extracted["exposure"]] += 1
        if extracted.get("age_group"):
            ages[extracted["age_group"]] += 1
    text = build_feature_text(
        symptoms,
        settings.most_common(1)[0][0] if settings else "unknown",
        exposures.most_common(1)[0][0] if exposures else "none_known",
        ages.most_common(1)[0][0] if ages else None,
        to_ist(now).month,
    )
    return suggest_cause(text)


def ingest_signal(
    session: Session,
    payload: SignalIn,
    *,
    now: datetime,
    submitted_by: str = "operator",
    store: bool = True,
    use_llm: bool = True,
) -> SignalResult:
    """Run one report through the pipeline. With store=False nothing is written (dry run)."""
    redaction = redact(payload.text)
    signal_uid = incidents.new_id("SIG") if store else "preview"
    fields, mode = _extract(redaction.text, payload, session if (store and use_llm) else None, signal_uid, now)
    district, block, lat, lon = _locate(fields, payload)
    fields = fields.model_copy(update={"district": district, "block": block})
    syndrome = syndrome_of(fields.symptoms)

    detection: Detection | None = check_snakebite(fields, redaction.text, payload.hazard_hint) or check_methanol(fields)
    stocked = readiness.load_stock(session)

    signal = Signal(
        public_id=signal_uid,
        source=fields.reporter_type if payload.source == "unknown" else payload.source,
        channel=payload.channel,
        received_at=now,
        raw_text=redaction.text,
        extracted=fields.model_dump(),
        extraction_mode=mode,
        redactions=redaction.items,
        hazard_hint=payload.hazard_hint,
        district=district,
        block=block,
        lat=lat,
        lon=lon,
        number_ill=fields.number_ill,
        deaths=fields.deaths,
        syndrome=syndrome,
        submitted_by=submitted_by,
        is_simulated=True,  # this prototype only takes test reports
    )

    incident: Incident | None = None
    created = False
    if store:
        session.add(signal)
        session.flush()
        actor = f"{incidents.SOURCE_LABELS.get(signal.source, signal.source)} report"
        if detection is not None and detection.hazard == "snakebite":
            incident = incidents.open_incident(
                session,
                detection=detection,
                title=f"Snakebite, {_area(block, district)}",
                now=now,
                first_signal_at=now,
                first_actor=actor,
                district=district,
                block=block,
                place=fields.place_text,
                lat=lat,
                lon=lon,
                likely_cause=None,
            )
            created = True
            incidents.attach_signal(session, incident, signal, now, announce=False)
        elif detection is not None and detection.hazard == "methanol":
            incident = _find_methanol_incident(session, signal)
            if incident is None:
                incident = incidents.open_incident(
                    session,
                    detection=detection,
                    title=f"Suspected methanol poisoning, {_area(block, district)}",
                    now=now,
                    first_signal_at=now,
                    first_actor=actor,
                    district=district,
                    block=block,
                    place=fields.place_text,
                    lat=lat,
                    lon=lon,
                    likely_cause=None,
                )
                created = True
                incidents.attach_signal(session, incident, signal, now, announce=False)
            else:
                incidents.attach_signal(session, incident, signal, now)
        elif syndrome and district:
            incident, created, detection = _cluster_step(session, signal, now, actor)
        session.flush()
    elif detection is None and syndrome and district:
        # Dry run: say whether this report would tip a community cluster over the line.
        people = sum(s.number_ill or 1 for s in _cluster_candidates(session, signal, now)) + (signal.number_ill or 1)
        detection = check_cluster(people, 1, syndrome, _area(block, district))

    routing = readiness.routing_for(stocked, detection.hazard, lat, lon) if detection else None
    return SignalResult(
        signal_id=signal_uid,
        received_at=now,
        extraction_mode=mode,  # type: ignore[arg-type]
        extracted=fields,
        redactions=redaction.items,
        district=district,
        block=block,
        syndrome=syndrome,
        flagged=detection is not None,
        rule=detection.flag if detection else None,
        incident_id=incident.public_id if incident else None,
        incident_created=created,
        incident_title=incident.title if incident else None,
        severity=(incident.severity if incident else detection.severity) if (incident or detection) else None,
        routing=routing,
        is_simulated=True,
        stored=store,
    )


def _cluster_step(session: Session, signal: Signal, now: datetime, actor: str) -> tuple[Incident | None, bool, Detection | None]:
    """Join an open community cluster, or open one when the threshold is met."""
    open_clusters = session.exec(
        select(Incident).where(Incident.hazard == "cluster", Incident.status == "open", Incident.district == signal.district)
    ).all()
    for incident in open_clusters:
        same_block = (incident.block or None) == (signal.block or None)
        if incident.flag.get("syndrome") == signal.syndrome and same_block:
            incidents.attach_signal(session, incident, signal, now)
            return incident, False, Detection("cluster", "general_cluster", incident.severity, incident.flag)

    candidates = [s for s in _cluster_candidates(session, signal, now) if s.incident_id is None]
    people = sum(s.number_ill or 1 for s in candidates)
    detection = check_cluster(people, len(candidates), signal.syndrome or "", _area(signal.block, signal.district))
    if detection is None:
        return None, False, None
    flag = dict(detection.flag)
    flag["syndrome"] = signal.syndrome
    detection = Detection(detection.hazard, detection.rule_id, detection.severity, flag)
    first = min(candidates, key=lambda s: s.received_at)
    incident = incidents.open_incident(
        session,
        detection=detection,
        title=f"{syndrome_label(signal.syndrome)} cluster, {_area(signal.block, signal.district)}",
        now=now,
        first_signal_at=first.received_at,
        first_actor=f"{incidents.SOURCE_LABELS.get(first.source, first.source)} report",
        district=signal.district,
        block=signal.block,
        place=None,
        lat=signal.lat,
        lon=signal.lon,
        likely_cause=_model_cause(candidates, now),
    )
    for candidate in sorted(candidates, key=lambda s: s.received_at):
        incidents.attach_signal(session, incident, candidate, now, announce=False)
    return incident, True, detection


def ingest_hostel_report(
    session: Session,
    hostel: Hostel,
    payload: HostelReportIn,
    *,
    now: datetime,
    submitted_by: str = "operator",
) -> dict:
    """Store one day's hostel count, apply the hostel rule, and open or join an incident."""
    day: date = payload.report_date or ist_date(now)
    report = session.exec(
        select(HostelReport).where(HostelReport.hostel_id == hostel.id, HostelReport.report_date == day)
    ).first()
    if report is None:
        report = HostelReport(hostel_id=hostel.id, report_date=day, present=payload.present, sick=payload.sick)
    report.present, report.sick = payload.present, payload.sick
    report.symptoms, report.note = payload.symptoms, redact(payload.note).text
    report.received_at = now

    rule = thresholds()["hostel_cluster"]
    earlier = session.exec(
        select(HostelReport)
        .where(
            HostelReport.hostel_id == hostel.id,
            HostelReport.report_date < day,
            HostelReport.report_date >= day - timedelta(days=rule["baseline_days"]),
        )
        .order_by(HostelReport.report_date)
    ).all()
    detection = check_hostel(payload.sick, payload.present, [r.sick for r in earlier])
    report.flagged = detection is not None
    report.flag_reason = "; ".join(detection.flag["matched"]) if detection else ""

    labels = ", ".join(symptom_label(s).lower() for s in payload.symptoms) or "not stated"
    text = f"Hostel daily report for {day.isoformat()}: {payload.sick} of {payload.present} residents present are sick. Symptoms: {labels}."
    fields = ExtractedFields(
        reporter_type="hostel_warden",
        place_text=hostel.name,
        district=hostel.district,
        block=hostel.block,
        number_ill=payload.sick,
        deaths=None,
        symptoms=payload.symptoms,
        exposure="none_known",
        setting="hostel",
        age_group="children",
    )
    signal = Signal(
        public_id=incidents.new_id("SIG"),
        source="hostel_warden",
        channel="hostel_form",
        received_at=now,
        raw_text=text,
        extracted=fields.model_dump(),
        extraction_mode="rules",
        district=hostel.district,
        block=hostel.block,
        lat=hostel.lat,
        lon=hostel.lon,
        number_ill=payload.sick,
        syndrome=syndrome_of(fields.symptoms),
        submitted_by=submitted_by,
        is_simulated=True,
    )
    session.add(signal)
    session.flush()
    report.signal_id = signal.id
    session.add(report)

    incident = session.exec(
        select(Incident).where(Incident.hazard == "hostel_outbreak", Incident.status == "open", Incident.hostel_id == hostel.id)
    ).first()
    created = False
    if incident is not None:
        incidents.attach_signal(session, incident, signal, now)
        if detection is not None:
            incident.flag = detection.flag
            session.add(incident)
    elif detection is not None:
        cause = suggest_cause(
            build_feature_text(fields.symptoms, "hostel", "none_known", "children", to_ist(now).month)
        )
        incident = incidents.open_incident(
            session,
            detection=detection,
            title=f"Hostel cluster, {hostel.name}",
            now=now,
            first_signal_at=now,
            first_actor="Hostel warden report",
            district=hostel.district,
            block=hostel.block,
            place=hostel.name,
            lat=hostel.lat,
            lon=hostel.lon,
            likely_cause=cause,
            hostel_id=hostel.id,
        )
        created = True
        incidents.attach_signal(session, incident, signal, now, announce=False)
    session.flush()
    return {
        "hostel": hostel.key,
        "report_date": day.isoformat(),
        "sick": payload.sick,
        "present": payload.present,
        "flagged": detection is not None,
        "rule": detection.flag if detection else None,
        "incident_id": incident.public_id if incident else None,
        "incident_created": created,
        "is_simulated": True,
    }
