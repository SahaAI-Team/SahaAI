"""
Synthetic review-behaviour data for the fake-review detector.  SYNTHETIC DATA.

Each row is one review described by behavioural features the AI service can compute from
MongoDB at review time (see ai-service/src/trust/fraudFeatures.ts — same names, same order).
Fake reviews are generated from three attack patterns seen on real marketplaces:
  1. sybil boosting  : brand-new accounts, many 5-star reviews quickly, copy-paste text,
                       booked-and-reviewed within hours, rating far above the worker's mean
  2. collusion       : one household repeatedly reviewing the same worker, burst of reviews
  3. sabotage        : competitor-style 1-star attacks from new accounts with short texts
Genuine reviewers are mostly older accounts with varied ratings and normal timing, but we
add hard negatives (new genuine users, enthusiastic always-5 reviewers) so the model has to
combine signals instead of keying on one.
"""
from __future__ import annotations

import math
import numpy as np

FRAUD_FEATURES = [
    "reviewer_account_age_days_log",   # log1p(days since the reviewer signed up)
    "reviewer_review_count_log",       # log1p(total reviews by this reviewer)
    "reviewer_reviews_last_24h",       # reviews by this reviewer in the last 24h
    "reviewer_rating_std",             # std-dev of this reviewer's ratings (0 = always the same)
    "rating_deviation",                # |rating - worker's mean rating excluding this review|
    "booking_to_review_hours_log",     # log1p(hours from booking creation to the review)
    "text_length_log",                 # log1p(characters in the comment)
    "duplicate_text_score",            # max char-shingle Jaccard vs other recent reviews (0..1)
    "reviewer_share_of_worker_reviews",# fraction of the worker's reviews written by this reviewer
    "worker_review_burst",             # worker's reviews in last 7 days / (avg weekly + 1)
    "is_extreme_rating",               # 1 if rating is 1 or 5
    "pair_review_count",               # earlier reviews by this reviewer for this worker
]


def _row(rng, fake_kind: str | None):
    if fake_kind is None:
        # genuine — with some hard negatives mixed in
        new_user = rng.random() < 0.18
        enthusiast = rng.random() < 0.2
        age = rng.uniform(0, 12) if new_user else rng.lognormal(5.0, 0.8)
        count = rng.integers(1, 3) if new_user else rng.integers(1, 25)
        last24 = rng.choice([0, 0, 0, 1, 1, 2])
        std = rng.uniform(0, 0.4) if enthusiast else rng.uniform(0.3, 1.5)
        rating = 5 if enthusiast else rng.choice([2, 3, 4, 4, 5, 5])
        worker_mean = np.clip(rng.normal(4.2, 0.5), 1, 5)
        hours = rng.lognormal(4.5, 1.0)  # ~ days
        text_len = rng.lognormal(4.0, 0.8)
        dup = rng.beta(1.2, 12)
        share = rng.beta(1.2, 10)
        burst = rng.lognormal(0.0, 0.5)
        pair = rng.choice([0, 0, 0, 0, 1, 1, 2])
    elif fake_kind == "sybil":
        age = rng.uniform(0, 3)
        count = rng.integers(2, 15)
        last24 = rng.integers(1, 8)
        std = rng.uniform(0, 0.25)
        rating = 5
        worker_mean = np.clip(rng.normal(3.6, 0.6), 1, 5)
        hours = rng.lognormal(1.2, 0.8)
        text_len = rng.lognormal(3.0, 0.6)
        dup = rng.beta(5, 2)
        share = rng.beta(2, 6)
        burst = rng.lognormal(1.2, 0.5)
        pair = rng.choice([0, 0, 1])
    elif fake_kind == "collusion":
        age = rng.lognormal(3.5, 1.0)
        count = rng.integers(3, 20)
        last24 = rng.integers(0, 4)
        std = rng.uniform(0, 0.3)
        rating = 5
        worker_mean = np.clip(rng.normal(4.0, 0.5), 1, 5)
        hours = rng.lognormal(2.0, 1.0)
        text_len = rng.lognormal(3.4, 0.7)
        dup = rng.beta(3, 3)
        share = rng.beta(5, 3)
        burst = rng.lognormal(1.0, 0.6)
        pair = rng.integers(1, 8)
    else:  # sabotage
        age = rng.uniform(0, 5)
        count = rng.integers(1, 6)
        last24 = rng.integers(1, 6)
        std = rng.uniform(0, 0.3)
        rating = 1
        worker_mean = np.clip(rng.normal(4.4, 0.4), 1, 5)
        hours = rng.lognormal(1.5, 0.9)
        text_len = rng.lognormal(2.8, 0.6)
        dup = rng.beta(3, 4)
        share = rng.beta(1.5, 8)
        burst = rng.lognormal(0.9, 0.6)
        pair = 0
    return [
        math.log1p(age),
        math.log1p(count),
        float(last24),
        float(std),
        abs(rating - worker_mean),
        math.log1p(hours),
        math.log1p(text_len),
        float(dup),
        float(share),
        float(burst),
        1.0 if rating in (1, 5) else 0.0,
        float(pair),
    ]


def generate_fraud(n: int = 12000, fake_rate: float = 0.12, seed: int = 11):
    rng = np.random.default_rng(seed)
    X, y, kinds = [], [], []
    for _ in range(n):
        if rng.random() < fake_rate:
            kind = rng.choice(["sybil", "collusion", "sabotage"], p=[0.5, 0.25, 0.25])
            X.append(_row(rng, kind)); y.append(1); kinds.append(kind)
        else:
            X.append(_row(rng, None)); y.append(0); kinds.append("genuine")
    # label noise: real moderation labels are imperfect
    y = np.array(y)
    flip = rng.random(n) < 0.02
    y[flip] = 1 - y[flip]
    return np.array(X, dtype=float), y, np.array(kinds)
