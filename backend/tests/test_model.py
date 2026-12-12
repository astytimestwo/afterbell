import json

import pytest

from app.core.config import DATA_DIR
from app.ml import baseline, registry
from app.ml.dataset import clean_narrative, example_from_row
from app.ml.features import build_feature_text
from app.ml.labels import cause_group_for

NCDC = DATA_DIR / "ncdc"


def test_disease_names_map_to_cause_groups():
    assert cause_group_for("Acute Diarrheal Disease") == "diarrhoeal_waterborne"
    assert cause_group_for("Suspected Food Poisoning") == "food_poisoning"
    assert cause_group_for("Food Poisioning") == "food_poisoning"
    assert cause_group_for("Hepatitis A & E") == "viral_hepatitis"
    assert cause_group_for("Japanese Encephalitis") == "encephalitis"
    assert cause_group_for("Acute Encephalitic Syndrome") == "encephalitis"
    assert cause_group_for("Dengue") == "mosquito_borne"
    assert cause_group_for("Scrub Typhus") == "scrub_typhus_lepto"
    assert cause_group_for("Fever with Rash") == "rash_illness"
    assert cause_group_for("Methanol poisoning") == "toxic_exposure"
    assert cause_group_for("Fever") == "other_unknown_fever"
    assert cause_group_for("Additional cases") == "other_unknown_fever"  # "ADD" must match as a whole word only


def test_lab_sentences_and_disease_names_are_removed():
    narrative = (
        "Cases presented with fever and yellow eyes. Most affected age group was 5-14 years. "
        "Out of 6 blood samples tested, 4 were found positive for Hepatitis A by IgM ELISA. "
        "House to house survey done. Cases of hepatitis E were treated at the district hospital."
    )
    cleaned = clean_narrative(narrative)
    assert "ELISA" not in cleaned and "samples" not in cleaned and "positive" not in cleaned
    assert "hepatitis" not in cleaned.lower()
    assert "yellow eyes" in cleaned and "5-14" in cleaned


def test_feature_text_never_holds_the_diagnosis():
    row = {
        "outbreak_id": "OD/SON/2026/35/1437",
        "state_code": "OD",
        "disease": "Hepatitis A & E",
        "start_date": "2026-08-28",
        "report_date": "2026-08-29",
        "year": 2026,
        "week": 35,
        "narrative": "Cases presented with fever and yellow eyes after drinking pond water. 5 samples tested positive for Hepatitis A.",
    }
    example = example_from_row(row)
    assert example["label"] == "viral_hepatitis"
    assert "hepatitis" not in example["text"].lower()
    assert example["text"].startswith("symptoms: fever, jaundice")
    assert "month: August" in example["text"]


def test_train_and_test_files_do_not_overlap_and_are_split_by_time():
    train = baseline.read_jsonl(NCDC / "train.jsonl")
    test = baseline.read_jsonl(NCDC / "test.jsonl")
    assert len(train) >= 1000, "Adaption needs at least 1,000 training rows"
    assert not ({r["id"] for r in train} & {r["id"] for r in test})
    assert max((r["year"], r["week"]) for r in train) < min((r["year"], r["week"]) for r in test)
    known = set(json.loads((NCDC / "label_map.json").read_text(encoding="utf-8")))
    assert {r["label"] for r in train} | {r["label"] for r in test} <= known
    # No disease name may leak into the model input.
    leaked = [r["id"] for r in train + test if any(w in r["text"].lower() for w in ("hepatitis", "dengue", "measles", "cholera", "typhoid", "malaria"))]
    assert leaked == []


def test_baseline_metrics_are_computed_on_the_held_out_file():
    model = baseline.load()
    metrics = model.metrics()
    test_rows = baseline.read_jsonl(NCDC / "test.jsonl")
    assert metrics["n_test"] == len(test_rows)
    correct = sum(1 for row in test_rows if model.predict_label(row["text"]) == row["label"])
    assert metrics["accuracy"] == pytest.approx(correct / len(test_rows), abs=1e-4)
    # The plain-Python model must reproduce what scikit-learn reported when it was trained.
    reported = metrics["training_run_reported"]
    assert metrics["accuracy"] == pytest.approx(reported["accuracy"], abs=0.002)
    assert metrics["macro_f1"] == pytest.approx(reported["macro_f1"], abs=0.002)
    assert metrics["accuracy"] > metrics["majority_class"]["accuracy"]
    assert sum(sum(row) for row in metrics["confusion"]) == len(test_rows)


def test_hostel_features_get_a_suggestion_with_probabilities():
    registry.reset()
    suggestion = registry.suggest_cause(build_feature_text(["fever", "jaundice", "vomiting"], "hostel", "none_known", "children", 12))
    assert suggestion is not None and suggestion["source"] == "model" and suggestion["backend"] == "baseline"
    assert len(suggestion["top"]) == 3
    assert abs(sum(p["probability"] for p in suggestion["top"]) - 1) < 1  # top three of nine, so below one
    assert suggestion["top"][0]["group"] == "viral_hepatitis"


def test_history_and_metrics_endpoints(client):
    history = client.get("/api/v1/history").json()
    assert history["is_real"] is True and history["total_rows_all_years"] > 400
    assert any(r["outbreak_id"] == "OD/SON/2026/35/1437" and r["district"] == "Subarnapur" for r in history["rows"])
    assert all(c["district"] in history["districts"] for c in history["heatmap"])
    metrics = client.get("/api/v1/model/metrics").json()
    assert metrics["available"] and metrics["baseline"]["n_test"] > 1000


def test_seeded_hostel_incident_carries_the_model_suggestion(client):
    hostel = client.get("/api/v1/hostels/sonepur-demo-hostel").json()
    detail = client.get(f"/api/v1/incidents/{hostel['incident_id']}").json()
    cause = detail["likely_cause"]
    assert cause["source"] == "model" and cause["group"] == "viral_hepatitis"
    assert any(c["stage"] == "cause_suspected" and c["at"] for c in detail["clock"])


def test_adaption_scoring_uses_the_same_held_out_rows():
    import importlib.util

    spec = importlib.util.spec_from_file_location("adaption_eval", DATA_DIR.parents[1] / "scripts" / "adaption_eval.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    test_rows = baseline.read_jsonl(NCDC / "test.jsonl")
    perfect = module.score([f" {row['label']}\n" for row in test_rows], "test model")
    assert perfect["n_test"] == len(test_rows) and perfect["accuracy"] == 1.0 and perfect["unrecognised_outputs"] == 0
    assert module.to_label("Cause group: viral hepatitis.", ["viral_hepatitis", "typhoid"]) == ("viral_hepatitis", True)
    assert module.to_label("no idea", ["viral_hepatitis"]) == ("other_unknown_fever", False)
    with pytest.raises(SystemExit):
        module.score(["typhoid"], "too short")
