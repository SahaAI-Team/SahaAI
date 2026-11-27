"""
Feature definitions for the learned recommendation feed.

The SAME formulas are implemented in ai-service/src/recsys/features.ts; the exported model
file carries `checks` (raw inputs -> expected features) that the TS tests replay, so the
two can never drift apart silently.

Inputs (plain dicts, also the JSON shape the TS side builds from MongoDB):
  household: {positive_services: {service: count}, positive_total, cities: [..],
              median_rate | None, taste: [floats] | None, positive_workers: [ids],
              completed_workers: [ids], negative_workers: [ids]}
  worker:    {id, service, city, rate | None, rating, reliability, reviews, experience,
              bookings30, embedding: [floats] | None, age_days, clicks, impressions}
  cooc:      {worker_id: {other_worker_id: co-occurrence count}}  (households who liked both)
  pos_count: {worker_id: number of households with a positive interaction}
"""
from __future__ import annotations

import math

RECO_FEATURES = [
    "service_affinity",   # share of the household's positive interactions in this service type
    "city_match",         # 1 same city as their history, 0 different, 0.5 unknown
    "price_fit",          # exp(-|rate - their median| / median), 0.5 unknown
    "rating",             # avg stars / 5
    "reliability",        # reliability score / 100
    "review_count_log",   # log1p(#reviews)
    "experience",         # min(years, 20) / 20
    "popularity_log",     # log1p(bookings in the last 30 days)
    "taste_similarity",   # cosine (0..1) between the household's taste vector and the worker, 0.5 unknown
    "cf_score",           # item-item collaborative filtering (log1p of normalised co-occurrence)
    "booked_before",      # completed a booking with this worker before
    "negative_history",   # cancelled / complained / rated <= 2 this worker before
    "is_new_worker",      # profile younger than 30 days or fewer than 3 reviews
    "ctr_prior",          # smoothed click-through rate (clicks + 1) / (impressions + 10)
]


def _cos01(a, b):
    if not a or not b:
        return 0.5
    n = min(len(a), len(b))
    dot = sum(a[i] * b[i] for i in range(n))
    na = math.sqrt(sum(a[i] * a[i] for i in range(n)))
    nb = math.sqrt(sum(b[i] * b[i] for i in range(n)))
    if na == 0 or nb == 0:
        return 0.5
    return (1 + dot / (na * nb)) / 2


def reco_features(h: dict, w: dict, cooc: dict, pos_count: dict) -> list[float]:
    total = h.get("positive_total", 0)
    affinity = (h.get("positive_services", {}).get(w["service"], 0) / total) if total else 0.0
    cities = [c.lower() for c in h.get("cities", []) if c]
    city = (w.get("city") or "").lower()
    city_match = 0.5 if not cities or not city else (1.0 if city in cities else 0.0)
    m, r = h.get("median_rate"), w.get("rate")
    price_fit = 0.5 if not m or r is None else math.exp(-abs(r - m) / m)
    cf = 0.0
    nw = pos_count.get(w["id"], 0)
    for j in h.get("positive_workers", []):
        if j == w["id"]:
            continue
        c = cooc.get(j, {}).get(w["id"], 0)
        nj = pos_count.get(j, 0)
        if c and nj and nw:
            cf += c / math.sqrt(nj * nw)
    return [
        affinity,
        city_match,
        price_fit,
        (w.get("rating") or 0) / 5,
        (w.get("reliability") or 0) / 100,
        math.log1p(w.get("reviews") or 0),
        min(w.get("experience") or 0, 20) / 20,
        math.log1p(w.get("bookings30") or 0),
        _cos01(h.get("taste"), w.get("embedding")),
        math.log1p(cf),
        1.0 if w["id"] in h.get("completed_workers", []) else 0.0,
        1.0 if w["id"] in h.get("negative_workers", []) else 0.0,
        1.0 if (w.get("age_days", 999) < 30 or (w.get("reviews") or 0) < 3) else 0.0,
        ((w.get("clicks") or 0) + 1) / ((w.get("impressions") or 0) + 10),
    ]
