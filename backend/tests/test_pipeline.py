from conftest import API_KEY


def _post(client, sample):
    body = {k: sample[k] for k in ("text", "source", "channel", "hazard_hint") if k in sample}
    response = client.post("/api/v1/signals", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_three_simulia_reports_open_one_critical_incident(operator, samples):
    first = _post(operator, samples["simulia-1"])
    assert first["flagged"] and first["incident_created"]
    assert first["severity"] == "critical"
    assert first["rule"]["rule_id"] == "methanol"
    assert first["is_simulated"] is True

    second = _post(operator, samples["simulia-2"])
    third = _post(operator, samples["simulia-3"])
    assert second["incident_id"] == first["incident_id"] and not second["incident_created"]
    assert third["incident_id"] == first["incident_id"] and not third["incident_created"]

    listed = operator.get("/api/v1/incidents?status=open").json()["incidents"]
    methanol = [i for i in listed if i["hazard"] == "methanol"]
    assert len(methanol) == 1

    detail = operator.get(f"/api/v1/incidents/{first['incident_id']}").json()
    assert detail["severity"] == "critical"
    assert detail["playbook"]["id"] == "methanol"
    assert detail["total_ill"] == 12
    assert detail["total_deaths"] == 1
    assert len(detail["signals"]) == 3
    assert detail["likely_cause"]["source"] == "rule"

    reached = {c["stage"] for c in detail["clock"] if c["at"]}
    assert {"first_signal", "incident_opened", "cause_suspected"} <= reached

    # The antidote gap: no fomepizole anywhere in the state (simulated stock, real fact).
    panel = detail["readiness"]
    assert panel["hazard"] == "methanol" and panel["gap"] is True
    antidote = next(i for i in panel["items"] if i["item"] == "fomepizole")
    assert antidote["units_statewide"] == 0 and antidote["is_simulated"] is True
    request_task = next(t for t in detail["tasks"] if t["key"] == "request_antidote")
    assert "outside Odisha" in request_task["title"]


def test_task_completion_moves_the_clock(operator, samples):
    result = _post(operator, samples["simulia-1"])
    detail = operator.get(f"/api/v1/incidents/{result['incident_id']}").json()
    notify = next(t for t in detail["tasks"] if t["key"] == "notify_officials")
    updated = operator.post(f"/api/v1/incidents/{result['incident_id']}/tasks/{notify['id']}", json={"done": True}).json()
    stage = next(c for c in updated["clock"] if c["stage"] == "officials_notified")
    assert stage["at"] is not None
    assert next(t for t in updated["tasks"] if t["id"] == notify["id"])["status"] == "done"


def test_recall_list_is_synthetic(operator, samples):
    result = _post(operator, samples["simulia-1"])
    detail = operator.post(f"/api/v1/incidents/{result['incident_id']}/recall", json={"count": 4, "village": "Simulia"}).json()
    people = detail["recall"]["people"]
    assert len(people) == 4
    assert all(p["label"].startswith("Test Person") and p["phone"].startswith("00000-") and p["is_simulated"] for p in people)


def test_snakebite_from_partner_app_gets_routing(client, samples):
    sample = samples["snakebite"]
    response = client.post(
        "/api/v1/signals",
        json={"text": sample["text"], "hazard_hint": "snakebite", "lat": 21.55, "lon": 86.9, "count": 1},
        headers={"X-API-Key": API_KEY},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["incident_created"] and body["rule"]["rule_id"] == "snakebite"
    assert body["district"] == "Balasore"
    routing = body["routing"]
    assert routing["facilities"], routing
    first = routing["facilities"][0]
    assert first["item"] == "anti_venom" and first["units"] > 0 and first["also"]["ventilator_beds"] > 0
    assert first["is_simulated"] is True


def test_community_cluster_needs_five_people(operator):
    def report(count):
        return operator.post(
            "/api/v1/signals",
            json={"text": f"{count} people have loose motion and vomiting in Puri district since this morning.", "source": "health_worker"},
        ).json()

    first = report(2)
    assert not first["flagged"] and first["incident_id"] is None
    second = report(4)
    assert second["flagged"] and second["incident_created"]
    assert second["rule"]["rule_id"] == "general_cluster"
    detail = operator.get(f"/api/v1/incidents/{second['incident_id']}").json()
    assert detail["hazard"] == "cluster" and len(detail["signals"]) == 2 and detail["total_ill"] == 6


def test_seeded_hostel_is_flagged(client):
    hostel = client.get("/api/v1/hostels/sonepur-demo-hostel").json()
    assert [r["sick"] for r in hostel["reports"]] == [1, 0, 2, 1, 6, 9]
    assert [r["flagged"] for r in hostel["reports"]] == [False, False, False, False, True, True]
    assert hostel["incident_id"]
    detail = client.get(f"/api/v1/incidents/{hostel['incident_id']}").json()
    assert detail["hazard"] == "hostel_outbreak" and detail["district"] == "Subarnapur"
    assert detail["is_simulated"] is True and detail["total_ill"] == 9
    assert detail["flag"]["rule_id"] == "hostel_cluster"


def test_district_summary_carries_statewide_key_stock(client):
    summary = client.get("/api/v1/districts/summary").json()
    assert len(summary["districts"]) == 30
    antidote = summary["key_stock"]["methanol"]
    # The simulated stock mirrors the reported fact: no fomepizole anywhere in the state.
    assert antidote["item"] == "fomepizole" and antidote["units_statewide"] == 0 and antidote["is_simulated"] is True
    assert summary["key_stock"]["snakebite"]["units_statewide"] > 0


def test_preview_stores_nothing(client, samples):
    def incident_ids():
        return [i["id"] for i in client.get("/api/v1/incidents").json()["incidents"]]

    before = incident_ids()
    body = client.post("/api/v1/signals/preview", json={"text": samples["simulia-1"]["text"]}).json()
    assert body["stored"] is False and body["flagged"] and body["rule"]["rule_id"] == "methanol"
    assert body["routing"]["gap"] is True
    assert incident_ids() == before


def test_partner_example_page_is_served(client):
    page = client.get("/partner-app/")
    assert page.status_code == 200 and "Snakebite report" in page.text
    assert client.get("/partner-app/app.js").status_code == 200
    # The page has no inline script, so the strict content policy applies to it too.
    assert "<script>" not in page.text
    assert "script-src 'self'" in page.headers["content-security-policy"]


def test_timed_record_export(operator, samples):
    result = _post(operator, samples["simulia-1"])
    response = operator.get(f"/api/v1/incidents/{result['incident_id']}/record.md")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/markdown")
    assert "attachment" in response.headers["content-disposition"]
    text = response.text
    assert text.startswith("# Timed record: Suspected methanol poisoning")
    assert "Not an official record" in text and "Simulated incident" in text
    assert "| First signal |" in text and "## The clock" in text and "## Tasks" in text
    assert "Request antidote from outside Odisha" in text
    assert "No facility in Odisha shows fomepizole" in text
    assert operator.get("/api/v1/incidents/INC-missing/record.md").status_code == 404


def test_a_fresh_server_shows_the_shipped_copy_of_the_official_feed_as_cached(client):
    # The feed poller is off in tests, as it would be on a host that cannot reach the feed.
    body = client.get("/api/v1/official-alerts").json()
    assert body["state"] == "cached" and body["is_real"] is True
    assert "shipped with the app" in body["label"]
    assert len(body["odisha"]) >= 5
    assert all(a["link"].startswith("https://sachet.ndma.gov.in/") for a in body["odisha"])
    assert client.get("/api/v1/meta").json()["modes"]["official_feed"]["state"] == "cached"


def test_confirmed_outcomes_are_queued_and_exported(operator, client, samples):
    before = client.get("/api/v1/learning-loop").json()["queued"]
    result = _post(operator, samples["simulia-1"])
    closed = operator.post(f"/api/v1/incidents/{result['incident_id']}/close", json={"confirmed_cause": "toxic_exposure"})
    assert closed.status_code == 200 and closed.json()["confirmed_cause"] == "toxic_exposure"
    loop = client.get("/api/v1/learning-loop").json()
    assert loop["queued"] == before + 1 and "queued for the next training run" in loop["label"]
    exported = operator.get("/api/v1/learning-loop/export")
    assert exported.status_code == 200 and '"label": "toxic_exposure"' in exported.text.splitlines()[-1]
    assert "symptoms: " in exported.text.splitlines()[-1]


def test_learning_loop_export_needs_operator(client):
    assert client.get("/api/v1/learning-loop/export").status_code == 401


def test_reference_figures_are_served_and_add_up(client):
    ref = client.get("/api/v1/reference").json()
    assert sum(ref["population"]["by_district"].values()) == ref["population"]["state_total"] == 41974218
    assert len(ref["population"]["by_district"]) == 30
    assert sum(y["odisha_liquor_deaths"] for y in ref["ncrb"]["years"]) == 47
    assert sum(r["fy2023_24"] for r in ref["snakebite_by_district"]["by_district"].values()) == 1150
    summary = client.get("/api/v1/districts/summary").json()
    assert all(d["population"] for d in summary["districts"])


def test_reporting_speed_is_served_and_matches_the_about_text(client):
    speed = client.get("/api/v1/reference").json()["reporting_speed"]
    odisha, india = speed["odisha"], speed["india"]
    assert odisha["outbreaks"] == 521 and odisha["same_day"] <= odisha["within_1_day"] <= odisha["within_2_days"] <= odisha["with_both_dates"]
    assert client.get("/api/v1/districts/summary").json()["reporting_speed"]["same_day"] == odisha["same_day"]
    assert client.get("/api/v1/history").json()["reporting_speed"]["india"] == india
    # The sentence on the About page quotes these counts; it must not drift from the data.
    fact = next(f for f in client.get("/api/v1/sources").json()["facts"] if f["id"] == "reporting-speed")
    for n in (odisha["same_day"], odisha["with_both_dates"], odisha["within_2_days"], india["same_day"], india["with_both_dates"], india["within_2_days"]):
        assert f"{n:,}" in fact["text"]


def test_readiness_panels_carry_sourced_facts(client):
    board = client.get("/api/v1/readiness").json()
    balasore = next(r for r in board["districts"] if r["district"] == "Balasore")
    methanol_facts = balasore["hazards"]["methanol"]["real_facts"]
    assert any("Essential Medicines" in f["text"] for f in methanol_facts)
    assert all(f["sources"] and f["sources"][0]["url"].startswith("https://") for f in methanol_facts)
    snake = balasore["hazards"]["snakebite"]["real_facts"]
    assert snake and snake[0]["secondary"] is True and "99" in snake[0]["text"]


def test_hostel_page_carries_the_real_district_count(client):
    hostel = client.get("/api/v1/hostels/sonepur-demo-hostel").json()
    assert hostel["district_hostels"]["hostels"] == 28 and hostel["district_hostels"]["is_simulated"] is False
