import socket

import pytest


def test_replay_runs_start_to_finish(client):
    def incident_ids():
        return [i["id"] for i in client.get("/api/v1/incidents").json()["incidents"]]

    before = incident_ids()
    body = client.get("/api/v1/replay/simulia").json()

    assert "does not claim" in body["claim"]
    assert all(event["sources"] and all(s["url"].startswith("https://") for s in event["sources"]) for event in body["real_track"])
    assert all(event["is_simulated"] is False for event in body["real_track"])

    frames = body["frames"]
    assert [f["kind"] for f in frames][:1] == ["signal"]
    assert all(f["is_simulated"] for f in frames)

    first = frames[0]["incident"]
    assert first["hazard"] == "methanol" and first["severity"] == "critical"
    assert first["playbook"]["id"] == "methanol"
    assert first["readiness"]["gap"] is True
    assert next(i for i in first["readiness"]["items"] if i["item"] == "fomepizole")["units_statewide"] == 0
    assert "outside Odisha" in next(t for t in first["tasks"] if t["key"] == "request_antidote")["title"]
    assert first["first_signal_at"] == "2026-12-03T00:40:00Z"  # 06:10 IST

    last = frames[-1]["incident"]
    assert last["id"] == first["id"], "all three reports must join one incident"
    assert len(last["signals"]) == 3 and last["total_ill"] == 12 and last["total_deaths"] == 1
    assert all(s["extraction_mode"] == "rules" for s in last["signals"])
    assert last["recall"]["total"] == 20
    assert last["recall"]["by_status"] == {"contacted": 9, "at_hospital": 4, "not_contacted": 7}
    reached = {c["stage"] for c in last["clock"] if c["at"]}
    assert {"first_signal", "incident_opened", "cause_suspected", "officials_notified"} <= reached
    # The replay must not claim the antidote was requested, sent or given any sooner.
    assert not ({"antidote_requested", "antidote_dispatched", "first_patient_treated"} & reached)

    milestones = body["milestones"]
    assert milestones["gap_visible_at"] == frames[0]["at"]
    assert milestones["real_antidote_arrival"]["sources"][0]["label"] == "OTV"

    # The live database is untouched.
    assert incident_ids() == before


def test_replay_needs_no_network(client, monkeypatch):
    from app.services import replay

    def no_network(*_args, **_kwargs):
        raise AssertionError("the replay tried to open a network connection")

    replay.reset()
    monkeypatch.setattr(socket, "create_connection", no_network)
    monkeypatch.setattr(socket.socket, "connect", no_network)
    body = replay.get_replay("simulia")
    assert len(body["frames"]) >= 8
    replay.reset()


def test_replay_drafts_the_alert_when_the_composer_is_present(client):
    pytest.importorskip("app.services.alerts")
    body = client.get("/api/v1/replay/simulia").json()
    last = body["frames"][-1]["incident"]
    assert last["alerts"], "the alert should be drafted on the simulated track"
    alert_id = last["alerts"][0]["id"]
    assert "<cap:status>Exercise</cap:status>" in body["cap_by_alert"][alert_id]
    assert any(c["stage"] == "alert_drafted" and c["at"] for c in last["clock"])
