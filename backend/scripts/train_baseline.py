"""Train the baseline cause model and export it as plain numbers.

    python backend/scripts/train_baseline.py        (needs scikit-learn: requirements-dev.txt)

Reads  backend/app/data/ncdc/train.jsonl and test.jsonl  (made by build_dataset.py)
Writes backend/app/data/ncdc/baseline_model.json   vocabulary, idf, weights
       backend/app/data/ncdc/baseline_metrics.json results on the held-out test weeks

How the settings are chosen: the last fifth of the training weeks is set aside as a
validation slice. Every setting in GRID is trained on the rest and scored on that slice;
the one with the highest macro-F1 wins. The model is then retrained on all training
weeks and scored once on the test weeks. The test weeks play no part in the choice.

The app does not need scikit-learn at runtime: app/ml/baseline.py applies the exported
numbers in plain Python and recomputes the test results itself at startup.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sklearn.feature_extraction.text import TfidfVectorizer  # noqa: E402
from sklearn.linear_model import LogisticRegression  # noqa: E402
from sklearn.metrics import accuracy_score, f1_score  # noqa: E402
from sklearn.pipeline import Pipeline  # noqa: E402

from app.core.config import DATA_DIR  # noqa: E402
from app.ml.baseline import TOKEN_PATTERN, evaluate, read_jsonl  # noqa: E402

NCDC = DATA_DIR / "ncdc"
GRID = [(weights, c) for weights in (None, "balanced") for c in (0.5, 1.0, 2.0, 4.0)]
VALIDATION_SHARE = 0.2


def make(weights, c: float) -> Pipeline:
    return Pipeline(
        [
            ("tfidf", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, token_pattern=TOKEN_PATTERN)),
            ("clf", LogisticRegression(max_iter=300, C=c, class_weight=weights, random_state=0)),
        ]
    )


def main() -> int:
    train = read_jsonl(NCDC / "train.jsonl")
    test = read_jsonl(NCDC / "test.jsonl")
    weeks = sorted({(r["year"], r["week"]) for r in train})
    cut = weeks[int(len(weeks) * (1 - VALIDATION_SHARE))]
    fit = [r for r in train if (r["year"], r["week"]) < cut]
    val = [r for r in train if (r["year"], r["week"]) >= cut]

    trials = []
    for weights, c in GRID:
        model = make(weights, c).fit([r["text"] for r in fit], [r["label"] for r in fit])
        predicted = model.predict([r["text"] for r in val])
        truth = [r["label"] for r in val]
        trials.append(
            {
                "class_weight": weights or "none",
                "C": c,
                "validation_accuracy": round(float(accuracy_score(truth, predicted)), 4),
                "validation_macro_f1": round(float(f1_score(truth, predicted, average="macro", zero_division=0)), 4),
            }
        )
    best = max(trials, key=lambda t: (t["validation_macro_f1"], t["validation_accuracy"]))
    weights = None if best["class_weight"] == "none" else best["class_weight"]

    final = make(weights, best["C"]).fit([r["text"] for r in train], [r["label"] for r in train])
    tfidf, clf = final.named_steps["tfidf"], final.named_steps["clf"]
    predicted = [str(p) for p in final.predict([r["text"] for r in test])]
    metrics = evaluate([r["label"] for r in test], predicted)

    vocabulary = sorted(tfidf.vocabulary_, key=tfidf.vocabulary_.get)
    exported = {
        "kind": "tfidf-logistic-regression",
        "ngram_range": [1, 2],
        "sublinear_tf": True,
        "token_pattern": TOKEN_PATTERN,
        "classes": [str(c) for c in clf.classes_],
        "vocabulary": vocabulary,
        "idf": [round(float(v), 6) for v in tfidf.idf_],
        "coef": [[round(float(v), 6) for v in row] for row in clf.coef_],
        "intercept": [round(float(v), 6) for v in clf.intercept_],
    }
    (NCDC / "baseline_model.json").write_text(json.dumps(exported, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")

    metrics.update(
        {
            "model": "TF-IDF (one- and two-word terms) plus logistic regression, trained with scikit-learn",
            "n_train": len(train),
            "chosen": {"class_weight": best["class_weight"], "C": best["C"]},
            "selection": {
                "method": "Highest macro-F1 on a validation slice: the last fifth of the training weeks. The test weeks were not used.",
                "n_fit": len(fit),
                "n_validation": len(val),
                "trials": trials,
            },
        }
    )
    (NCDC / "baseline_metrics.json").write_text(json.dumps(metrics, indent=2) + "\n", encoding="utf-8", newline="\n")

    print("chosen:", best)
    print(f"test: n={metrics['n_test']} accuracy={metrics['accuracy']} macro_f1={metrics['macro_f1']} majority={metrics['majority_class']}")
    print(f"vocabulary {len(vocabulary)} terms, {len(exported['classes'])} classes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
