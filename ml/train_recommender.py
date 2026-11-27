"""
Trains the learned "Recommended for you" ranker and exports it for the AI service.

  python ml/train_recommender.py                       # marketplace simulator (SYNTHETIC)
  python ml/train_recommender.py --data interactions.csv   # real data from `npm run ml:export-interactions`

Model: gradient-boosted trees, pointwise P(book | household, worker) over 14 features
(content, collaborative filtering, price/city fit, quality, popularity, cold-start).

Evaluation (time-based split: train on days 0-22, test on days 23-30):
  1. Logged feeds  — re-rank what was actually shown: AUC, NDCG@10, MRR vs baselines.
  2. Full catalogue (simulator only) — rank ALL workers for held-out households and score
     the top 10 with the simulator's true booking probabilities (no logging bias), plus how
     much exposure new workers get, with and without the exploration slots.
"""
from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score

from export import export_gbdt, save
from reco_features import RECO_FEATURES, reco_features
from synthetic_reco import Market

ROOT = Path(__file__).resolve().parent
MODELS = ROOT.parent / "ai-service" / "models"
REPORTS = ROOT / "reports"
SPLIT_DAY = 23
EXPLORE_SLOTS = 2  # of the top 10, reserved for the best-scoring new workers (cold start / fairness)
F = {n: i for i, n in enumerate(RECO_FEATURES)}


def ndcg_at_k(rel_sorted, k=10):
    dcg = sum((2 ** r - 1) / math.log2(i + 2) for i, r in enumerate(rel_sorted[:k]))
    ideal = sorted(rel_sorted, reverse=True)
    idcg = sum((2 ** r - 1) / math.log2(i + 2) for i, r in enumerate(ideal[:k]))
    return dcg / idcg if idcg else None


def heuristic_score(X):
    """Today's ordering: reliability first, then rating (BrowseWorkers sort)."""
    return X[:, F["reliability"]] * 10 + X[:, F["rating"]]


def popularity_score(X):
    return X[:, F["popularity_log"]] + 0.1 * X[:, F["ctr_prior"]]


def with_exploration(scores, is_new, k=10, slots=EXPLORE_SLOTS):
    """Top-k by score, but the best `slots` new workers are guaranteed a place."""
    order = list(np.argsort(-scores))
    new_best = [i for i in order if is_new[i]][:slots]
    top = [i for i in order if i not in new_best][: k - len(new_best)]
    merged = sorted(top + new_best, key=lambda i: -scores[i])
    return merged


def logged_eval(test: pd.DataFrame, scorers: dict):
    out = {}
    for name, fn in scorers.items():
        test = test.assign(score=fn(np.stack(test.x.values)))
        auc = roc_auc_score(test.book, test.score) if test.book.nunique() > 1 else None
        ndcgs, mrrs = [], []
        for _, g in test.groupby("session"):
            rel = (g.book * 2 + (g.click - g.book).clip(lower=0)).values  # booked=2, clicked=1
            if rel.sum() == 0:
                continue
            ranked = rel[np.argsort(-g.score.values)]
            ndcgs.append(ndcg_at_k(list(ranked)))
            first = next((i for i, r in enumerate(ranked) if r == 2), None)
            if g.book.sum():
                mrrs.append(1 / (first + 1) if first is not None else 0)
        out[name] = {"auc_book": round(auc, 4) if auc else None, "ndcg10": round(float(np.mean(ndcgs)), 4),
                     "mrr_book": round(float(np.mean(mrrs)), 4) if mrrs else None, "sessions": len(ndcgs)}
    return out


def catalogue_eval(m: Market, scorers: dict, n_households=300):
    """Counterfactual: rank the whole catalogue, score the top 10 with TRUE booking probabilities."""
    snap = m.snapshot(SPLIT_DAY)
    rng = np.random.default_rng(1)
    hs = [m.households[i] for i in rng.choice(len(m.households), size=n_households, replace=False)]
    res = {name: {"expected_bookings_top10": [], "relevant_top10": [], "new_worker_share": []} for name in scorers}
    for h in hs:
        ctx = m.household_ctx(h["id"], snap["t"])
        X = np.array([m.features(ctx, w, snap) for w in m.workers])
        p_true = np.array([m.book_prob(h, w) for w in m.workers])
        relevant = np.array([(w["service"] in h["wants"]) and (w["city"] == h["city"]) for w in m.workers])
        is_new = X[:, F["is_new_worker"]] == 1
        for name, (fn, explore) in scorers.items():
            s = fn(X)
            top = with_exploration(s, is_new) if explore else list(np.argsort(-s)[:10])
            res[name]["expected_bookings_top10"].append(p_true[top].sum())
            res[name]["relevant_top10"].append(relevant[top].mean())
            res[name]["new_worker_share"].append(is_new[top].mean())
    return {n: {k: round(float(np.mean(v)), 4) for k, v in d.items()} for n, d in res.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", help="CSV from `npm run ml:export-interactions` (feature columns, label, session, t)")
    a = ap.parse_args()
    t0 = time.time()
    market = None
    if a.data:
        df = pd.read_csv(a.data)
        df["x"] = list(df[RECO_FEATURES].to_numpy(float))
        df = df.rename(columns={"label": "book"})
        if "click" not in df:
            df["click"] = df["book"]
        synthetic = False
    else:
        market = Market()
        df = pd.DataFrame(market.run())
        synthetic = True
    print(f"{len(df)} logged impressions, {df.session.nunique()} feeds, booking rate {df.book.mean():.3%} "
          f"({time.time() - t0:.0f}s)")
    # time-based split: simulator days 0-22 vs 23-30; real data: oldest 80% vs newest 20%
    split = SPLIT_DAY if synthetic else float(df.t.quantile(0.8))
    train, test = df[df.t < split], df[df.t >= split]
    Xtr, ytr = np.stack(train.x.values), train.book.values
    gb = GradientBoostingClassifier(n_estimators=150, max_depth=3, learning_rate=0.08, subsample=0.9,
                                    random_state=0).fit(Xtr, ytr)
    lr = LogisticRegression(max_iter=3000, class_weight="balanced").fit(Xtr, ytr)
    gbp = lambda X: gb.predict_proba(X)[:, 1]
    lrp = lambda X: lr.predict_proba(X)[:, 1]

    report = {
        "data": "SYNTHETIC marketplace simulation" if synthetic else "real interactions",
        "n_impressions": int(len(df)), "n_train": int(len(train)), "n_test": int(len(test)),
        "booking_rate": round(float(df.book.mean()), 4), "split": f"time-based: t < {split:.1f} days train, later test",
        "features": RECO_FEATURES,
        "logged_feeds": logged_eval(test, {
            # the order users actually saw; inflated by position bias (people click what's on top)
            "logging_policy (as shown)": lambda X: -test.position.values,
            "heuristic (reliability, rating)": heuristic_score,
            "popularity": popularity_score,
            "logistic_regression": lrp,
            "gbdt (shipped)": gbp,
        }),
        "feature_importance": dict(sorted(zip(RECO_FEATURES, [round(float(v), 4) for v in gb.feature_importances_]),
                                          key=lambda kv: -kv[1])),
    }
    if market is not None:
        report["full_catalogue"] = catalogue_eval(market, {
            "heuristic (reliability, rating)": (heuristic_score, False),
            "popularity": (popularity_score, False),
            "logistic_regression": (lrp, False),
            "gbdt": (gbp, False),
            "gbdt + exploration (shipped)": (gbp, True),
        })

    print("\nlogged feeds (re-ranking what was shown, test days):")
    for k, v in report["logged_feeds"].items():
        print(f"  {k:34s} AUC {v['auc_book'] or 0:.3f}  NDCG@10 {v['ndcg10']:.3f}  MRR {v['mrr_book'] or 0:.3f}")
    if "full_catalogue" in report:
        print("\nfull catalogue (true booking probability of the top 10, simulator):")
        for k, v in report["full_catalogue"].items():
            print(f"  {k:34s} expected bookings {v['expected_bookings_top10']:.3f}  relevant {v['relevant_top10']:.1%}  "
                  f"new-worker share {v['new_worker_share']:.1%}")

    # ship a model trained on everything
    X, y = np.stack(df.x.values), df.book.values
    gb.fit(X, y)
    checks = []
    if market is not None:
        snap = market.snapshot(SPLIT_DAY)
        for h in market.households[:40]:
            ctx = market.household_ctx(h["id"], snap["t"])
            if not ctx["positive_workers"]:
                continue
            w = market.workers[int(h["id"][1:]) % len(market.workers)]
            wv = market.worker_view(w, snap)
            ids = set(ctx["positive_workers"]) | {w["id"]}
            cooc = {j: {k: c for k, c in snap["cooc"][j].items() if k in ids} for j in ctx["positive_workers"]}
            pos = {k: snap["pos_count"][k] for k in ids}
            x = reco_features(ctx, wv, cooc, pos)
            checks.append({"household": ctx, "worker": wv, "cooc": cooc, "pos_count": pos, "features": x,
                           "p": float(gb.predict_proba(np.array([x]))[0, 1])})
            if len(checks) >= 8:
                break
    REPORTS.mkdir(exist_ok=True)
    (REPORTS / "recommender.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    save(MODELS / "recommender.json", {
        "name": "recommender", "version": 1, "trained_on": "synthetic" if synthetic else "real",
        "explore_slots": EXPLORE_SLOTS, "model": export_gbdt(gb, RECO_FEATURES), "checks": checks,
        "metrics": {"ndcg10_logged": report["logged_feeds"]["gbdt (shipped)"]["ndcg10"],
                    **({"expected_bookings_top10": report["full_catalogue"]["gbdt + exploration (shipped)"]["expected_bookings_top10"]}
                       if "full_catalogue" in report else {})},
    })
    print(f"wrote {REPORTS / 'recommender.json'} ({time.time() - t0:.0f}s total)")


if __name__ == "__main__":
    main()
