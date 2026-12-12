"""Baseline cause model: TF-IDF plus logistic regression (scikit-learn).

It trains in about a second from data/ncdc/train.jsonl when the app starts, so there
is no pickled model to go stale, and it is scored on data/ncdc/test.jsonl, which holds
the most recent weeks and no outbreak id that appears in training. The numbers shown
in the UI are the ones computed here.
"""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from app.core.config import DATA_DIR
from app.ml.labels import group_label, group_order

TRAIN_FILE = DATA_DIR / "ncdc" / "train.jsonl"
TEST_FILE = DATA_DIR / "ncdc" / "test.jsonl"
SPLIT_FILE = DATA_DIR / "ncdc" / "split.json"


def read_jsonl(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


@dataclass
class BaselineModel:
    pipeline: object
    labels: list[str]
    _metrics: dict = field(default_factory=dict)
    name: str = "baseline"

    def predict(self, feature_text: str, top: int = 3) -> list[dict]:
        probabilities = self.pipeline.predict_proba([feature_text])[0]  # type: ignore[attr-defined]
        ranked = sorted(zip(self.pipeline.classes_, probabilities), key=lambda pair: pair[1], reverse=True)  # type: ignore[attr-defined]
        return [{"group": str(group), "label": group_label(str(group)), "probability": round(float(p), 4)} for group, p in ranked[:top]]

    def predict_labels(self, texts: list[str]) -> list[str]:
        return [str(label) for label in self.pipeline.predict(texts)]  # type: ignore[attr-defined]

    def metrics(self) -> dict:
        return self._metrics


def evaluate(truth: list[str], predicted: list[str]) -> dict:
    """Accuracy, macro-F1, per-class scores and the confusion matrix, with the sample size."""
    from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_recall_fscore_support

    present = sorted(set(truth) | set(predicted), key=lambda k: (group_order().index(k) if k in group_order() else 99, k))
    precision, recall, f1, support = precision_recall_fscore_support(truth, predicted, labels=present, zero_division=0)
    matrix = confusion_matrix(truth, predicted, labels=present)
    majority_label, majority_count = Counter(truth).most_common(1)[0]
    return {
        "n_test": len(truth),
        "accuracy": round(float(accuracy_score(truth, predicted)), 4),
        "macro_f1": round(float(f1_score(truth, predicted, labels=sorted(set(truth)), average="macro", zero_division=0)), 4),
        "majority_class": {"group": majority_label, "label": group_label(majority_label), "accuracy": round(majority_count / len(truth), 4)},
        "labels": [{"group": key, "label": group_label(key)} for key in present],
        "confusion": [[int(v) for v in row] for row in matrix],
        "per_class": [
            {
                "group": key,
                "label": group_label(key),
                "precision": round(float(precision[i]), 3),
                "recall": round(float(recall[i]), 3),
                "f1": round(float(f1[i]), 3),
                "support": int(support[i]),
            }
            for i, key in enumerate(present)
        ],
    }


def train(train_rows: list[dict]):
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import Pipeline

    pipeline = Pipeline(
        [
            ("tfidf", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, min_df=1, token_pattern=r"(?u)\b[\w-]+\b")),
            ("clf", LogisticRegression(max_iter=2000, C=4.0, class_weight="balanced", random_state=0)),
        ]
    )
    pipeline.fit([row["text"] for row in train_rows], [row["label"] for row in train_rows])
    return pipeline


def load() -> BaselineModel:
    """Train on the committed training file and score on the held-out file."""
    train_rows = read_jsonl(TRAIN_FILE)
    test_rows = read_jsonl(TEST_FILE)
    pipeline = train(train_rows)
    model = BaselineModel(pipeline=pipeline, labels=[str(c) for c in pipeline.classes_])
    truth = [row["label"] for row in test_rows]
    metrics = evaluate(truth, model.predict_labels([row["text"] for row in test_rows]))
    split = json.loads(SPLIT_FILE.read_text(encoding="utf-8")) if SPLIT_FILE.exists() else {}
    metrics.update(
        {
            "backend": "baseline",
            "model": "TF-IDF (1 to 2 word terms) plus logistic regression, scikit-learn",
            "n_train": len(train_rows),
            "split": split,
            "input": "Structured feature text only: symptoms, setting, exposure, age group, month. Lab-result sentences and disease names are removed first.",
            "trained": "At app start, from the committed training file.",
        }
    )
    model._metrics = metrics
    return model
