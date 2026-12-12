from app.services.extraction import rule_extract, syndrome_of
from app.services.redact import redact


def test_simulia_health_worker(samples):
    fields = rule_extract(samples["simulia-1"]["text"], source="health_worker")
    assert fields.exposure == "liquor"
    assert {"vomiting", "visual_disturbance", "unconsciousness"} <= set(fields.symptoms)
    assert fields.number_ill == 4
    assert fields.deaths is None
    assert fields.district == "Balasore"
    assert fields.onset_text == "last night"


def test_simulia_ambulance(samples):
    fields = rule_extract(samples["simulia-2"]["text"])
    assert fields.exposure == "liquor"
    assert fields.number_ill == 2
    assert "visual_disturbance" in fields.symptoms
    assert fields.reporter_type == "ambulance"


def test_simulia_health_centre(samples):
    fields = rule_extract(samples["simulia-3"]["text"])
    assert fields.number_ill == 6
    assert fields.deaths == 1
    assert {"breathlessness", "visual_disturbance"} <= set(fields.symptoms)


def test_hindi_transliteration(samples):
    fields = rule_extract(samples["hindi"]["text"])
    assert fields.exposure == "liquor"
    assert fields.number_ill == 3
    assert {"vomiting", "visual_disturbance", "unconsciousness"} <= set(fields.symptoms)
    assert fields.district == "Balasore"


def test_odia_script(samples):
    fields = rule_extract(samples["odia"]["text"])
    assert fields.number_ill == 8
    assert {"fever", "vomiting", "jaundice"} <= set(fields.symptoms)
    assert fields.setting == "hostel"
    assert fields.district == "Subarnapur"
    assert syndrome_of(fields.symptoms) == "jaundice"


def test_feast_report(samples):
    fields = rule_extract(samples["village-feast"]["text"])
    assert fields.number_ill == 7
    assert fields.exposure == "shared_meal"
    assert fields.setting == "feast"
    assert syndrome_of(fields.symptoms) == "acute_gastro"


def test_deaths_are_not_counted_as_ill():
    fields = rule_extract("Seven people have died after drinking liquor in Balasore; 20 more are in hospital.")
    assert fields.deaths == 7
    assert fields.number_ill == 20


def test_no_numbers_no_counts():
    fields = rule_extract("Some people in Puri have fever.")
    assert fields.number_ill is None
    assert fields.deaths is None
    assert fields.district == "Puri"


def test_district_aliases():
    assert rule_extract("Cases reported from Sonepur.").district == "Subarnapur"
    assert rule_extract("Cases reported from Kendujhar district.").district == "Keonjhar"
    assert rule_extract("Cases reported from Baleshwar.").district == "Balasore"


def test_redaction_masks_phones_and_cued_names():
    result = redact("Patient name is Ramesh Das, call 9876543210 or +91 98765 43210. Dr Sahoo saw him in Simulia.")
    assert "9876543210" not in result.text
    assert "98765 43210" not in result.text
    assert "Ramesh" not in result.text
    assert "Sahoo" not in result.text
    assert "Simulia" in result.text
    kinds = {item["kind"]: item["count"] for item in result.items}
    assert kinds["phone"] == 2
    assert kinds["name"] == 2


def test_redaction_catches_grouped_and_indic_digit_numbers():
    result = redact("Call 987-654-3210 or 98765 43210, Hindi ९८७६५४३२१०, Odia ୯୮୭୬୫୪୩୨୧୦. Counts were 1, 0, 2, 1, 6, 9 and 12 of 115 present.")
    for number in ("987-654-3210", "98765 43210", "९८७६५४३२१०", "୯୮୭୬୫୪୩୨୧୦"):
        assert number not in result.text
    assert {item["kind"]: item["count"] for item in result.items}["phone"] == 4
    assert "1, 0, 2, 1, 6, 9 and 12 of 115 present" in result.text  # ordinary counts are left alone


def test_unknown_block_names_are_masked_like_other_free_text(operator):
    body = operator.post(
        "/api/v1/signals",
        json={"text": "Two people have fever.", "district": "Puri", "block": "Mr Ramesh Das 9876543210"},
    ).json()
    assert "9876543210" not in (body["block"] or "") and "Ramesh" not in (body["block"] or "")
