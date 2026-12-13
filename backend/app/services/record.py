"""The timed record of an incident as one plain document.

After an event like Simulia there is an inquiry, and the first question is who knew
what, and when. This turns the incident's clock, tasks and reports into a Markdown
file that can be read, printed or attached. It is built from stored rows only.
"""

from __future__ import annotations

from datetime import datetime

from app.core.timeutil import format_ist, humanise_minutes


def _ist(iso: str | None) -> str:
    if not iso:
        return "not yet"
    return format_ist(datetime.fromisoformat(iso.replace("Z", "+00:00")))


def _cell(text: object) -> str:
    """Markdown table cells: no pipes or line breaks."""
    return str(text if text is not None else "").replace("|", "/").replace("\n", " ").strip()


def incident_record(detail: dict) -> str:
    """Markdown for one incident, from the same payload the incident page shows."""
    simulated = "Simulated incident. " if detail.get("is_simulated") else ""
    lines = [
        f"# Timed record: {detail['title']}",
        "",
        f"**{simulated}Produced by Afterbell, a prototype. Not an official record.**",
        "",
        "| | |",
        "|---|---|",
        f"| Incident | {_cell(detail['id'])} |",
        f"| Hazard | {_cell(detail['hazard_label'])} |",
        f"| Severity | {_cell(detail['severity_label'])} |",
        f"| Place | {_cell(', '.join(p for p in (detail.get('block'), detail.get('district')) if p) or 'Not stated')} |",
        f"| Status | {_cell(detail['status'].capitalize())} |",
        f"| First signal | {_ist(detail['first_signal_at'])} |",
        f"| Incident opened | {_ist(detail['opened_at'])} |",
        f"| Closed | {_ist(detail.get('closed_at'))} |",
        f"| People ill, deaths | {detail['total_ill']} ill, {detail['total_deaths']} dead |",
        f"| Likely cause | {_cell(detail['likely_cause'].get('label', 'Not suggested'))} ({_cell(detail['likely_cause'].get('source', 'none'))}) |",
        f"| Confirmed cause | {_cell(detail.get('confirmed_cause') or 'Not confirmed')} |",
        "",
        "## Why it was flagged",
        "",
        f"{detail['flag']['label']} ({detail['flag']['basis'].lower()}). Rule: {detail['flag']['rule_text']}",
        "",
    ]
    lines += [f"- {item}" for item in detail["flag"].get("matched", [])]

    lines += ["", "## The clock", "", "| Stage | Time (IST) | After first signal | By |", "|---|---|---|---|"]
    for stage in detail["clock"]:
        if stage["at"]:
            after = "start" if not stage["minutes_from_first_signal"] else humanise_minutes(stage["minutes_from_first_signal"])
            lines.append(f"| {_cell(stage['label'])} | {_ist(stage['at'])} | {after} | {_cell(stage['actor'])} |")
        else:
            lines.append(f"| {_cell(stage['label'])} | not yet | | |")

    lines += ["", "## Tasks", "", "| Task | Owner | Due (IST) | Status |", "|---|---|---|---|"]
    for task in detail["tasks"]:
        status = f"Done {_ist(task['done_at'])} by {task['done_by']}" if task["status"] == "done" else ("Overdue" if task["overdue"] else "Open")
        lines.append(f"| {_cell(task['title'])} | {_cell(task['owner_role'])} | {_ist(task['due_at'])} | {_cell(status)} |")

    panel = detail["readiness"]
    lines += ["", "## Readiness at the time this record was made", "", f"{panel['label']}: {panel['score']} of 100, {panel['band'].lower()}. Stock figures are simulated.", ""]
    if panel.get("gap_text"):
        lines += [f"**{panel['gap_text']}**", ""]
    lines += ["| Item | Within reach | In Odisha | Nearest stocked site |", "|---|---|---|---|"]
    for item in panel["items"]:
        near = item["nearest"]
        where = f"{near['facility']}, {near['distance_km']:.0f} km" if near and near.get("distance_km") is not None else (near["facility"] if near else "None in the state")
        lines.append(f"| {_cell(item['label'])} | {item['units_in_reach']} | {item['units_statewide']} | {_cell(where)} |")

    lines += ["", "## Reports received", ""]
    for signal in detail["signals"]:
        lines += [f"**{_ist(signal['received_at'])}, {_cell(signal['source_label'])}** (read by {'LLM' if signal['extraction_mode'] == 'llm' else 'rules'})", "", f"> {_cell(signal['text'])}", ""]

    if detail["recall"]["applies"]:
        counts = detail["recall"]["by_status"]
        lines += [
            "## Recall list",
            "",
            f"{detail['recall']['total']} people listed (synthetic entries): {counts.get('contacted', 0)} contacted, "
            f"{counts.get('at_hospital', 0)} at hospital, {counts.get('unreachable', 0)} unreachable, {counts.get('not_contacted', 0)} not yet contacted.",
            "",
        ]

    if detail["alerts"]:
        lines += ["## Public alert drafts", ""]
        for alert in detail["alerts"]:
            status = f"approved {_ist(alert['approved_at'])}" if alert["status"] == "approved" else "draft, not approved"
            lines.append(f"- Drafted {_ist(alert['created_at'])}; {status}. Exercise only, never sent.")
        lines.append("")

    lines += ["## Full timed record", "", "| Time (IST) | Entry | By |", "|---|---|---|"]
    for event in detail["timeline"]:
        entry = event["note"] if event["stage"] == "note" else f"{event['label']}. {event['note']}"
        lines.append(f"| {_ist(event['at'])} | {_cell(entry)} | {_cell(event['actor'])} |")
    lines.append("")
    return "\n".join(lines)
