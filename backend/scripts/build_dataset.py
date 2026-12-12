"""Build the cause-model dataset from the parsed national outbreak reports.

    python backend/scripts/build_dataset.py

Reads  backend/app/data/ncdc/outbreaks.jsonl  (made by ingest_ncdc.py)
Writes backend/app/data/ncdc/train.jsonl, test.jsonl, label_map.json, split.json
       and adaption_train.jsonl / adaption_test.jsonl (prompt and completion pairs).

Leakage control is in app/ml/dataset.py: lab-result sentences and disease names are
removed, and the model input is a structured feature text, never the narrative.

The split is by time: the most recent weeks (about a fifth of the rows) are held out
for testing. Outbreak ids are unique, so no outbreak is in both files.
"""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import DATA_DIR  # noqa: E402
from app.ml.dataset import example_from_row  # noqa: E402
from app.ml.labels import cause_groups, group_label, group_order  # noqa: E402

NCDC = DATA_DIR / "ncdc"
TEST_SHARE = 0.2

ADAPTION_PROMPT = (
    "You are helping a district health officer in India. From the facts known before any lab result, "
    "name the most likely cause group of this outbreak. Answer with exactly one of: {keys}.\n\n"
    "Facts: {text}\n\nCause group:"
)


def write_jsonl(path: Path, rows: list[dict]) -> None:
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def main() -> int:
    source = NCDC / "outbreaks.jsonl"
    if not source.exists():
        print("outbreaks.jsonl not found. Run ingest_ncdc.py first.", file=sys.stderr)
        return 1
    rows = [json.loads(line) for line in source.read_text(encoding="utf-8").splitlines() if line.strip()]
    examples = [e for e in (example_from_row(r) for r in rows) if e is not None]
    examples.sort(key=lambda e: (e["year"], e["week"], e["id"]))
    skipped = len(rows) - len(examples)

    # Walk back from the newest week until the held-out set holds about a fifth of the rows.
    weeks = sorted({(e["year"], e["week"]) for e in examples})
    per_week = Counter((e["year"], e["week"]) for e in examples)
    target = TEST_SHARE * len(examples)
    held, cutoff = 0, weeks[-1]
    for week in reversed(weeks):
        held += per_week[week]
        cutoff = week
        if held >= target:
            break
    train = [e for e in examples if (e["year"], e["week"]) < cutoff]
    test = [e for e in examples if (e["year"], e["week"]) >= cutoff]
    assert not ({e["id"] for e in train} & {e["id"] for e in test}), "an outbreak id is in both sets"

    keep = ("id", "text", "label", "year", "week")
    write_jsonl(NCDC / "train.jsonl", [{k: e[k] for k in keep} for e in train])
    write_jsonl(NCDC / "test.jsonl", [{k: e[k] for k in keep} for e in test])

    order = group_order()
    label_map = {key: group_label(key) for key in order}
    (NCDC / "label_map.json").write_text(json.dumps(label_map, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")

    last_train = max((e["year"], e["week"]) for e in train)
    split = {
        "method": "By time: the most recent weeks are held out. Outbreak ids are unique, so none is in both sets.",
        "train_until": f"week {last_train[1]} of {last_train[0]}",
        "test_from": f"week {cutoff[1]} of {cutoff[0]}",
        "test_until": f"week {weeks[-1][1]} of {weeks[-1][0]}",
        "n_train": len(train),
        "n_test": len(test),
        "rows_without_a_date": skipped,
        "rows_with_symptoms_share": round(sum(1 for e in examples if e["has_symptoms"]) / len(examples), 3),
        "class_counts": {"train": dict(Counter(e["label"] for e in train)), "test": dict(Counter(e["label"] for e in test))},
        "source": "NCDC weekly outbreak reports, all of India",
    }
    (NCDC / "split.json").write_text(json.dumps(split, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")

    keys = ", ".join(order)
    for name, part in (("adaption_train.jsonl", train), ("adaption_test.jsonl", test)):
        write_jsonl(NCDC / name, [{"prompt": ADAPTION_PROMPT.format(keys=keys, text=e["text"]), "completion": e["label"]} for e in part])

    print(f"examples {len(examples)} (skipped {skipped} without a date); train {len(train)}, test {len(test)}")
    print(f"train until {split['train_until']}; test from {split['test_from']} to {split['test_until']}")
    print(f"rows with at least one symptom: {split['rows_with_symptoms_share']:.0%}")
    print("class counts (all):", dict(Counter(e["label"] for e in examples).most_common()))
    unknown = Counter(r.get("disease", "") for r in rows if example_from_row(r) and example_from_row(r)["label"] == "other_unknown_fever")
    print("top diseases left in 'other':", unknown.most_common(15))
    _ = cause_groups()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
