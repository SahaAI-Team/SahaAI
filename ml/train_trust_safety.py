"""
Trains the trust & safety models and exports them for the AI service.

  python ml/train_trust_safety.py                # synthetic data (default)
  python ml/train_trust_safety.py --texts real_texts.csv --fraud real_fraud.csv

1) Review/complaint text model (multilingual: en, hi, mr, Hinglish)
   One character n-gram TF-IDF (char_wb 2-5: robust to typos, Devanagari and code-mixing,
   no tokenizer or language detection needed) feeding three heads:
     - category  : multinomial logistic regression (8 classes)
     - sentiment : multinomial logistic regression (3 classes)
     - severity  : ridge regression, clipped to 0..1
   Evaluated on HELD-OUT TEMPLATES (GroupShuffleSplit by template_id), not a random split,
   so the score reflects sentences the model has never seen a variant of.

2) Fake-review detector: gradient-boosted trees over 12 behavioural features.
   Evaluated with ROC-AUC / PR-AUC and precision/recall at the serving threshold.

Writes ai-service/models/{trust_text,trust_fraud}.json and ml/reports/trust_safety.json.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (accuracy_score, average_precision_score, classification_report, confusion_matrix,
                             f1_score, mean_absolute_error, precision_score, recall_score, roc_auc_score)
from sklearn.model_selection import GroupShuffleSplit, train_test_split

from export import export_gbdt, export_linear, export_tfidf, save
from synthetic_fraud import FRAUD_FEATURES, generate_fraud
from synthetic_text import SAFETY_GUARDS, generate_texts

ROOT = Path(__file__).resolve().parent
MODELS = ROOT.parent / "ai-service" / "models"
REPORTS = ROOT / "reports"
FRAUD_THRESHOLD = 0.7  # reviews above this are excluded from the reliability score


def keyword_baseline(texts: pd.Series) -> np.ndarray:
    """What a simple rule system would do (the comparison point in the report)."""
    rules = [
        ("theft_or_misconduct", ["stole", "steal", "missing", "gayab", "गायब", "चोर", "चुर"]),
        ("safety_security", ["alone", "akela", "अकेला", "एकटे", "drunk", "hit", "maara", "मारा", "मारले", "gas", "गैस", "गॅस", "fell", "गिर", "पडले"]),
        ("payment_dispute", ["money", "paise", "पैसे", "rupees", "रुपये", "payment"]),
        ("punctuality", ["late", "देर", "उशिरा", "show up", "nahi aayi", "नहीं आईं", "आल्याच नाहीत"]),
        ("behavior_conduct", ["rude", "badtameezi", "बदतमीज़ी", "उद्धट", "shout", "chilla", "चिल्ला", "ओरड", "phone", "फ़ोन", "फोन"]),
        ("communication", ["reply", "message", "मैसेज", "मेसेज", "inform", "बतातीं", "सांगत"]),
        ("work_quality", ["dirty", "gande", "गंदे", "poor", "kharab", "खराब", "वाईट", "salty", "namkeen", "नमकीन", "खारट"]),
    ]
    out = []
    for t in texts.str.lower():
        out.append(next((c for c, kws in rules if any(k in t for k in kws)), "other"))
    return np.array(out)


def apply_guards(texts, cats, sevs):
    """Same rule as ai-service/src/trust/textModel.ts: a guard term forces a serious category/severity floor."""
    cats, sevs = np.array(cats, dtype=object), np.array(sevs, dtype=float)
    for i, t in enumerate(texts):
        low = t.lower()
        for g in SAFETY_GUARDS:
            if any(term in low for term in g["terms"]):
                if sevs[i] < g["severity_floor"]:
                    sevs[i] = g["severity_floor"]
                    if cats[i] not in ("safety_security", "theft_or_misconduct"):
                        cats[i] = g["category"]
                break
    return cats, sevs


def train_text(df: pd.DataFrame, report: dict):
    gss = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=3)
    tr, te = next(gss.split(df, groups=df["phrase_id"]))
    train, test = df.iloc[tr], df.iloc[te]
    # every class must appear in training
    assert set(train.category) == set(df.category), "a category has no training templates; adjust the split seed"

    vec = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5), lowercase=True, sublinear_tf=True,
                          min_df=2, max_features=12000)
    Xtr = vec.fit_transform(train.text)
    Xte = vec.transform(test.text)

    cat = LogisticRegression(C=6.0, max_iter=3000, class_weight="balanced").fit(Xtr, train.category)
    sent = LogisticRegression(C=4.0, max_iter=3000, class_weight="balanced").fit(Xtr, train.sentiment)
    sev = Ridge(alpha=1.0).fit(Xtr, train.severity)

    pc_ml, ps = cat.predict(Xte), sent.predict(Xte)
    pv_ml = np.clip(sev.predict(Xte), 0, 1)
    pc, pv = apply_guards(test.text.tolist(), pc_ml, pv_ml)
    base = keyword_baseline(test.text)
    per_lang = {}
    for lang in sorted(test.lang.unique()):
        m = (test.lang == lang).values
        per_lang[lang] = {
            "n": int(m.sum()),
            "category_macro_f1": round(f1_score(test.category[m], pc[m], average="macro"), 4),
            "sentiment_accuracy": round(accuracy_score(test.sentiment[m], ps[m]), 4),
            "severity_mae": round(mean_absolute_error(test.severity[m], pv[m]), 4),
        }
    # Serious incidents (>= 0.8) must not be missed: recall of "flag as serious"
    serious_true = test.severity.values >= 0.8
    serious_pred = pv >= 0.75
    serious_pred_ml = pv_ml >= 0.75
    report["text"] = {
        "features": "char_wb 2-5 TF-IDF",
        "data": "SYNTHETIC (composed from phrase banks, en/hi/mr/Hinglish)",
        "split": "held-out issue phrases (GroupShuffleSplit by phrase_id, 25%): test sentences describe problems never seen in training",
        "n_train": int(len(train)), "n_test": int(len(test)),
        "vocabulary_size": len(vec.vocabulary_),
        "category_macro_f1": round(f1_score(test.category, pc, average="macro"), 4),
        "category_macro_f1_model_only": round(f1_score(test.category, pc_ml, average="macro"), 4),
        "category_accuracy": round(accuracy_score(test.category, pc), 4),
        "keyword_baseline_macro_f1": round(f1_score(test.category, base, average="macro"), 4),
        "sentiment_macro_f1": round(f1_score(test.sentiment, ps, average="macro"), 4),
        "severity_mae": round(mean_absolute_error(test.severity, pv), 4),
        "serious_incident_recall": round(recall_score(serious_true, serious_pred), 4),
        "serious_incident_recall_model_only": round(recall_score(serious_true, serious_pred_ml), 4),
        "serious_incident_precision": round(precision_score(serious_true, serious_pred, zero_division=0), 4),
        "per_language": per_lang,
        "category_report": classification_report(test.category, pc, output_dict=True, zero_division=0),
        "category_confusion": {"labels": list(cat.classes_),
                               "matrix": confusion_matrix(test.category, pc, labels=cat.classes_).tolist()},
    }
    print(f"text: category macro-F1 {report['text']['category_macro_f1']:.3f} "
          f"(keyword baseline {report['text']['keyword_baseline_macro_f1']:.3f}), "
          f"sentiment F1 {report['text']['sentiment_macro_f1']:.3f}, severity MAE {report['text']['severity_mae']:.3f}, "
          f"serious-incident recall {report['text']['serious_incident_recall']:.3f} "
          f"(model only: F1 {report['text']['category_macro_f1_model_only']:.3f}, recall {report['text']['serious_incident_recall_model_only']:.3f})")
    for lang, m in per_lang.items():
        print(f"   {lang:9s} n={m['n']:4d} category F1 {m['category_macro_f1']:.3f}  severity MAE {m['severity_mae']:.3f}")

    # Refit on everything for the shipped model
    X = vec.fit_transform(df.text)
    cat.fit(X, df.category); sent.fit(X, df.sentiment); sev.fit(X, df.severity)
    samples = ["She came 30 minutes late again", "मेरे बच्चे को घर पर अकेला छोड़ दिया", "पैसे जास्त मागत आहेत",
               "bahut accha kaam, time pe aati hai", "Excellent cook!!"]
    Xs = vec.transform(samples)
    checks = [{"text": t,
               "category_proba": [float(p) for p in cat.predict_proba(Xs[i])[0]],
               "sentiment_proba": [float(p) for p in sent.predict_proba(Xs[i])[0]],
               "severity_raw": float(sev.predict(Xs[i])[0])} for i, t in enumerate(samples)]
    save(MODELS / "trust_text.json", {
        "name": "trust_text", "version": 1,
        "trained_on": "synthetic" if report.get("synthetic", True) else "real",
        "vectorizer": export_tfidf(vec),
        "heads": {"category": export_linear(cat, "logreg"), "sentiment": export_linear(sent, "logreg"),
                  "severity": export_linear(sev, "ridge")},
        "guards": SAFETY_GUARDS,
        "metrics": {k: report["text"][k] for k in ["category_macro_f1", "sentiment_macro_f1", "severity_mae", "serious_incident_recall"]},
        "checks": checks,
    })


def _split(df):
    gss = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=3)
    return next(gss.split(df, groups=df["phrase_id"]))


def train_text_embeddings(df: pd.DataFrame, emb: np.ndarray, report: dict):
    """Same heads on multilingual sentence embeddings (computed by the AI service's own model)."""
    tr, te = _split(df)
    train, test = df.iloc[tr], df.iloc[te]
    Etr, Ete = emb[tr], emb[te]
    cat = LogisticRegression(C=4.0, max_iter=4000, class_weight="balanced").fit(Etr, train.category)
    sent = LogisticRegression(C=4.0, max_iter=4000, class_weight="balanced").fit(Etr, train.sentiment)
    sev = Ridge(alpha=1.0).fit(Etr, train.severity)
    pc_ml, ps = cat.predict(Ete), sent.predict(Ete)
    pv_ml = np.clip(sev.predict(Ete), 0, 1)
    pc, pv = apply_guards(test.text.tolist(), pc_ml, pv_ml)
    serious_true = test.severity.values >= 0.8
    r = {
        "features": "multilingual sentence embeddings (384-d, same model as RAG)",
        "category_macro_f1": round(f1_score(test.category, pc, average="macro"), 4),
        "category_macro_f1_model_only": round(f1_score(test.category, pc_ml, average="macro"), 4),
        "sentiment_macro_f1": round(f1_score(test.sentiment, ps, average="macro"), 4),
        "severity_mae": round(mean_absolute_error(test.severity, pv), 4),
        "serious_incident_recall": round(recall_score(serious_true, pv >= 0.75), 4),
        "serious_incident_recall_model_only": round(recall_score(serious_true, pv_ml >= 0.75), 4),
        "per_language": {lang: {"n": int((test.lang == lang).sum()),
                                "category_macro_f1": round(f1_score(test.category[(test.lang == lang).values],
                                                                    pc[(test.lang == lang).values], average="macro"), 4)}
                         for lang in sorted(test.lang.unique())},
    }
    report["text_embedding"] = r
    print(f"text (embeddings): category macro-F1 {r['category_macro_f1']:.3f} (model only {r['category_macro_f1_model_only']:.3f}), "
          f"sentiment F1 {r['sentiment_macro_f1']:.3f}, severity MAE {r['severity_mae']:.3f}, serious recall {r['serious_incident_recall']:.3f}")
    cat.fit(emb, df.category); sent.fit(emb, df.sentiment); sev.fit(emb, df.severity)
    idx = list(range(0, 50, 10))
    checks = [{"x": [float(v) for v in emb[i]],
               "category_proba": [float(p) for p in cat.predict_proba(emb[i:i + 1])[0]],
               "sentiment_proba": [float(p) for p in sent.predict_proba(emb[i:i + 1])[0]],
               "severity_raw": float(sev.predict(emb[i:i + 1])[0])} for i in idx]
    save(MODELS / "trust_text_embed.json", {
        "name": "trust_text_embed", "version": 1, "trained_on": "synthetic" if report.get("synthetic", True) else "real",
        "features": "embedding", "embedding_model": report.get("embedding_model"), "dimensions": int(emb.shape[1]),
        "heads": {"category": export_linear(cat, "logreg"), "sentiment": export_linear(sent, "logreg"),
                  "severity": export_linear(sev, "ridge")},
        "guards": SAFETY_GUARDS,
        "metrics": {k: r[k] for k in ["category_macro_f1", "sentiment_macro_f1", "severity_mae", "serious_incident_recall"]},
        "checks": checks,
    })


def train_fraud(X: np.ndarray, y: np.ndarray, kinds: np.ndarray, report: dict):
    Xtr, Xte, ytr, yte, ktr, kte = train_test_split(X, y, kinds, test_size=0.25, random_state=5, stratify=y)
    gb = GradientBoostingClassifier(n_estimators=120, max_depth=3, learning_rate=0.1, subsample=0.9,
                                    random_state=0).fit(Xtr, ytr)
    p = gb.predict_proba(Xte)[:, 1]
    lr = LogisticRegression(max_iter=2000).fit(Xtr, ytr)
    p_lr = lr.predict_proba(Xte)[:, 1]
    pred = p >= FRAUD_THRESHOLD
    by_kind = {k: round(float(pred[(kte == k)].mean()), 4) for k in ["sybil", "collusion", "sabotage", "genuine"]}
    report["fraud"] = {
        "data": "SYNTHETIC (simulated sybil / collusion / sabotage patterns + 2% label noise)",
        "n_train": int(len(ytr)), "n_test": int(len(yte)), "fake_rate": round(float(y.mean()), 4),
        "roc_auc": round(roc_auc_score(yte, p), 4),
        "pr_auc": round(average_precision_score(yte, p), 4),
        "logistic_regression_roc_auc": round(roc_auc_score(yte, p_lr), 4),
        "threshold": FRAUD_THRESHOLD,
        "precision_at_threshold": round(precision_score(yte, pred), 4),
        "recall_at_threshold": round(recall_score(yte, pred), 4),
        "flag_rate_by_kind": by_kind,
        "feature_importance": dict(sorted(zip(FRAUD_FEATURES, [round(float(v), 4) for v in gb.feature_importances_]),
                                          key=lambda kv: -kv[1])),
    }
    f = report["fraud"]
    print(f"fraud: ROC-AUC {f['roc_auc']:.3f} (logistic {f['logistic_regression_roc_auc']:.3f}), PR-AUC {f['pr_auc']:.3f}, "
          f"precision {f['precision_at_threshold']:.3f} / recall {f['recall_at_threshold']:.3f} at {FRAUD_THRESHOLD}")
    print(f"   flagged by kind: {by_kind}")
    gb.fit(X, y)
    checks = [{"x": [float(v) for v in X[i]], "p": float(gb.predict_proba(X[i:i + 1])[0, 1])} for i in range(0, 60, 6)]
    save(MODELS / "trust_fraud.json", {
        "name": "trust_fraud", "version": 1, "trained_on": "synthetic",
        "threshold": FRAUD_THRESHOLD, "model": export_gbdt(gb, FRAUD_FEATURES), "checks": checks,
        "metrics": {k: f[k] for k in ["roc_auc", "pr_auc", "precision_at_threshold", "recall_at_threshold"]},
    })


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--texts", help="CSV with text,lang,category,sentiment,severity,template_id (real labelled data)")
    ap.add_argument("--fraud", help="CSV with the 12 feature columns + label")
    ap.add_argument("--embeddings", help="JSON from `npm run ml:embed-texts` in ai-service (vectors for ml/data/texts.jsonl, same order)")
    a = ap.parse_args()
    report: dict = {"synthetic": not (a.texts or a.fraud)}
    df = pd.read_csv(a.texts) if a.texts else pd.DataFrame(generate_texts())
    if "phrase_id" not in df.columns:
        df["phrase_id"] = df.get("template_id", pd.Series(range(len(df))))
    data_dir = ROOT / "data"
    data_dir.mkdir(exist_ok=True)
    df.to_csv(data_dir / "texts.csv", index=False)
    df[["text"]].to_json(data_dir / "texts.jsonl", orient="records", lines=True, force_ascii=False)  # input for the embedding step
    train_text(df, report)
    # how much a random split overstates performance (it leaks phrasings into the test set)
    a_tr, a_te = train_test_split(df, test_size=0.25, random_state=1)
    v = TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 5), sublinear_tf=True, min_df=2, max_features=12000)
    m = LogisticRegression(C=6.0, max_iter=3000, class_weight="balanced").fit(v.fit_transform(a_tr.text), a_tr.category)
    report["text"]["random_split_macro_f1_for_reference"] = round(
        f1_score(a_te.category, m.predict(v.transform(a_te.text)), average="macro"), 4)
    if a.embeddings:
        blob = json.loads(Path(a.embeddings).read_text(encoding="utf-8"))
        emb = np.array(blob["vectors"], dtype=float)
        assert len(emb) == len(df), "embeddings don't match texts.csv; re-run the embed step"
        report["embedding_model"] = blob.get("model")
        train_text_embeddings(df, emb, report)
    if a.fraud:
        fr = pd.read_csv(a.fraud)
        X, y, kinds = fr[FRAUD_FEATURES].to_numpy(float), fr["label"].to_numpy(int), np.array(["unknown"] * len(fr))
    else:
        X, y, kinds = generate_fraud()
    train_fraud(X, y, kinds, report)
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "trust_safety.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {REPORTS / 'trust_safety.json'}")


if __name__ == "__main__":
    main()
