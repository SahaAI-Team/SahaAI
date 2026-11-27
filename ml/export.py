"""
Exports scikit-learn models to plain JSON that ai-service/src/ml/*.ts evaluates directly.
No Python server in production, no paid inference service: the Node process loads a JSON
file and does the arithmetic. Each export also carries `checks`: inputs with the outputs
sklearn produced, which the TS side re-runs in its tests to prove both sides agree.
"""
from __future__ import annotations

import datetime as _dt
import json
from pathlib import Path

import numpy as np


def _f(a):
    return [float(x) for x in np.asarray(a).ravel()]


def export_tfidf(vec) -> dict:
    """TfidfVectorizer(analyzer='char_wb', lowercase=True, sublinear_tf, norm='l2')."""
    assert vec.analyzer == "char_wb", "only char_wb is implemented on the TS side"
    vocab = {k: int(v) for k, v in vec.vocabulary_.items()}
    return {
        "type": "tfidf_char_wb",
        "ngram_range": list(vec.ngram_range),
        "lowercase": bool(vec.lowercase),
        "sublinear_tf": bool(vec.sublinear_tf),
        "norm": vec.norm,
        "vocabulary": vocab,
        "idf": _f(vec.idf_),
    }


def export_linear(model, kind: str) -> dict:
    """LogisticRegression (multinomial or binary) or Ridge regression."""
    coef = np.atleast_2d(model.coef_)
    out = {
        "type": kind,
        "coef": [_f(r) for r in coef],
        "intercept": _f(np.atleast_1d(model.intercept_)),
    }
    if hasattr(model, "classes_"):
        out["classes"] = [str(c) for c in model.classes_]
    return out


def export_gbdt(model, feature_names: list[str]) -> dict:
    """GradientBoostingClassifier (binary, log-loss): p = sigmoid(init + lr * Σ tree(x))."""
    trees = []
    for est in model.estimators_[:, 0]:
        t = est.tree_
        trees.append({
            "feature": [int(x) for x in t.feature],
            "threshold": _f(t.threshold),
            "left": [int(x) for x in t.children_left],
            "right": [int(x) for x in t.children_right],
            "value": _f(t.value[:, 0, 0]),
        })
    prior = model.init_.class_prior_[1]
    return {
        "type": "gbdt_binary",
        "features": feature_names,
        "init": float(np.log(prior / (1 - prior))),
        "learning_rate": float(model.learning_rate),
        "trees": trees,
    }


def save(path: Path, payload: dict) -> None:
    payload = {"exported_at": _dt.datetime.now(_dt.timezone.utc).isoformat(timespec="seconds"), **payload}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {path} ({path.stat().st_size / 1024:.0f} KB)")
