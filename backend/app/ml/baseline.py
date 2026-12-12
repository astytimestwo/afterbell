"""Baseline cause model: TF-IDF plus logistic regression.

It is trained with scikit-learn by scripts/train_baseline.py and exported as plain
numbers (vocabulary, idf, weights). This module applies those numbers in plain Python,
so the running app needs no machine-learning library, starts fast and stays small.

The results shown in the UI are recomputed here at startup on the held-out test file
(the most recent weeks, with no outbreak id that appears in training).
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from app.core.config import DATA_DIR
from app.ml.labels import group_label, group_order

NCDC = DATA_DIR / "ncdc"
TRAIN_FILE = NCDC / "train.jsonl"
TEST_FILE = NCDC / "test.jsonl"
SPLIT_FILE = NCDC / "split.json"
MODEL_FILE = NCDC / "baseline_model.json"
METRICS_FILE = NCDC / "baseline_metrics.json"
TOKEN_PATTERN = r"(?u)\b[\w-]+\b"


def read_jsonl(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def evaluate(truth: list[str], predicted: list[str]) -> dict:
    """Accuracy, macro-F1, per-class scores and the confusion matrix, with the sample size."""
    order = group_order()
    present = sorted(set(truth) | set(predicted), key=lambda k: (order.index(k) if k in order else 99, k))
    index = {key: i for i, key in enumerate(present)}
    matrix = [[0] * len(present) for _ in present]
    for t, p in zip(truth, predicted, strict=True):
        matrix[index[t]][index[p]] += 1

    per_class = []
    f1_of_true_classes = []
    for key in present:
        i = index[key]
        tp = matrix[i][i]
        support = sum(matrix[i])
        predicted_as = sum(row[i] for row in matrix)
        precision = tp / predicted_as if predicted_as else 0.0
        recall = tp / support if support else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        per_class.append(
            {"group": key, "label": group_label(key), "precision": round(precision, 3), "recall": round(recall, 3), "f1": round(f1, 3), "support": support}
        )
        if support:
            f1_of_true_classes.append(f1)

    correct = sum(matrix[i][i] for i in range(len(present)))
    majority_label, majority_count = Counter(truth).most_common(1)[0]
    return {
        "n_test": len(truth),
        "accuracy": round(correct / len(truth), 4),
        "macro_f1": round(sum(f1_of_true_classes) / len(f1_of_true_classes), 4),
        "majority_class": {"group": majority_label, "label": group_label(majority_label), "accuracy": round(majority_count / len(truth), 4)},
        "labels": [{"group": key, "label": group_label(key)} for key in present],
        "confusion": matrix,
        "per_class": per_class,
    }


@dataclass
class BaselineModel:
    classes: list[str]
    vocabulary: dict[str, int]
    idf: list[float]
    coef: list[list[float]]
    intercept: list[float]
    token: re.Pattern[str]
    _metrics: dict = field(default_factory=dict)
    name: str = "baseline"

    def _vector(self, text: str) -> dict[int, float]:
        """TF-IDF with sublinear term counts and unit length, as the training script used."""
        tokens = self.token.findall(text.lower())
        terms = tokens + [f"{a} {b}" for a, b in zip(tokens, tokens[1:])]
        counts = Counter(self.vocabulary[t] for t in terms if t in self.vocabulary)
        weights = {i: (1.0 + math.log(c)) * self.idf[i] for i, c in counts.items()}
        norm = math.sqrt(sum(w * w for w in weights.values()))
        return {i: w / norm for i, w in weights.items()} if norm else {}

    def probabilities(self, text: str) -> list[float]:
        vector = self._vector(text)
        scores = [b + sum(row[i] * w for i, w in vector.items()) for row, b in zip(self.coef, self.intercept)]
        top = max(scores)
        exps = [math.exp(s - top) for s in scores]
        total = sum(exps)
        return [e / total for e in exps]

    def predict(self, feature_text: str, top: int = 3) -> list[dict]:
        ranked = sorted(zip(self.classes, self.probabilities(feature_text)), key=lambda pair: pair[1], reverse=True)
        return [{"group": group, "label": group_label(group), "probability": round(p, 4)} for group, p in ranked[:top]]

    def predict_label(self, text: str) -> str:
        probabilities = self.probabilities(text)
        return self.classes[probabilities.index(max(probabilities))]

    def metrics(self) -> dict:
        return self._metrics


def load() -> BaselineModel:
    """Load the exported model and score it on the held-out file."""
    data = json.loads(MODEL_FILE.read_text(encoding="utf-8"))
    model = BaselineModel(
        classes=data["classes"],
        vocabulary={term: i for i, term in enumerate(data["vocabulary"])},
        idf=data["idf"],
        coef=data["coef"],
        intercept=data["intercept"],
        token=re.compile(data["token_pattern"]),
    )
    test_rows = read_jsonl(TEST_FILE)
    metrics = evaluate([row["label"] for row in test_rows], [model.predict_label(row["text"]) for row in test_rows])
    stored = json.loads(METRICS_FILE.read_text(encoding="utf-8")) if METRICS_FILE.exists() else {}
    split = json.loads(SPLIT_FILE.read_text(encoding="utf-8")) if SPLIT_FILE.exists() else {}
    metrics.update(
        {
            "backend": "baseline",
            "model": stored.get("model", "TF-IDF plus logistic regression"),
            "n_train": stored.get("n_train", split.get("n_train")),
            "chosen": stored.get("chosen"),
            "selection": stored.get("selection"),
            "split": split,
            "input": "Structured feature text only: symptoms, setting, exposure, age group, month. Lab-result sentences and disease names are removed first.",
            "computed": "Recomputed at app start on the held-out test file.",
            "training_run_reported": {"accuracy": stored.get("accuracy"), "macro_f1": stored.get("macro_f1")} if stored else None,
        }
    )
    model._metrics = metrics
    return model
