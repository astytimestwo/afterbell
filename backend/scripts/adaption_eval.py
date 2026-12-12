"""Score an Adaption-trained model on the same held-out outbreaks as the baseline.

Adaption returns a LoRA adapter to download and hosts no inference for it, so the
adapter is run elsewhere (see docs/ADAPTION.md) over backend/app/data/ncdc/adaption_test.jsonl.
Save one answer per line, in the same order, as JSON: {"prediction": "<model output>"}.
Then:

    python backend/scripts/adaption_eval.py predictions.jsonl --model "Qwen3.5-0.8B, LoRA trained on Adaption"

This writes backend/app/data/ncdc/adaption_metrics.json. The History screen then shows
the Adaption result beside the baseline, computed on the same rows with the same code.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import DATA_DIR  # noqa: E402
from app.ml.baseline import evaluate, read_jsonl  # noqa: E402
from app.ml.labels import OTHER, group_order  # noqa: E402

NCDC = DATA_DIR / "ncdc"


def to_label(output: str, keys: list[str]) -> tuple[str, bool]:
    """Map free model output to a cause-group key. Returns the key and whether it was recognised."""
    text = re.sub(r"[^a-z_]+", " ", (output or "").lower()).strip()
    for key in keys:
        if text == key or text.startswith(key + " ") or f" {key} " in f" {text} ":
            return key, True
    spaced = text.replace("_", " ")
    for key in keys:
        if key.replace("_", " ") in spaced:
            return key, True
    return OTHER, False


def score(predictions: list[str], model_name: str) -> dict:
    test = read_jsonl(NCDC / "test.jsonl")
    if len(predictions) != len(test):
        raise SystemExit(f"Expected {len(test)} predictions (one per row of adaption_test.jsonl), got {len(predictions)}.")
    keys = group_order()
    mapped = [to_label(p, keys) for p in predictions]
    metrics = evaluate([row["label"] for row in test], [label for label, _ok in mapped])
    metrics.update(
        {
            "backend": "adaption",
            "model": model_name,
            "unrecognised_outputs": sum(1 for _label, ok in mapped if not ok),
            "note": "Scored on the same held-out outbreaks as the baseline, with the same code. Outputs that named no cause group count as 'other or unknown fever'.",
        }
    )
    return metrics


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("predictions", type=Path, help="JSONL, one {\"prediction\": ...} per test row, in order")
    parser.add_argument("--model", required=True, help="What was trained, for the label on the History screen")
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.predictions.read_text(encoding="utf-8").splitlines() if line.strip()]
    predictions = [str(row.get("prediction", row.get("completion", ""))) for row in rows]
    metrics = score(predictions, args.model)
    out = NCDC / "adaption_metrics.json"
    out.write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"n={metrics['n_test']} accuracy={metrics['accuracy']} macro_f1={metrics['macro_f1']} unrecognised={metrics['unrecognised_outputs']}")
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
