"""
Marketplace simulator for the recommendation feed.  SYNTHETIC DATA.

Households have hidden preferences (services they need, home city, budget, "taste" vector,
how much they care about quality); workers have hidden quality and a style vector. Over 30
simulated days households open feeds shown by a *logging policy* (the current heuristic:
sort by reliability, then rating) and click / book according to their true utility with
position bias. Every event is stored with a timestamp exactly like the real `interactions`
collection, and features are computed POINT-IN-TIME (only from history before the feed was
shown) — the same leakage-free rule the real export uses.

Because the simulator knows every household's true utility, policies can also be compared
on the FULL catalogue (counterfactually), not only on the 10 items the logging policy showed.
"""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np

from reco_features import reco_features

SERVICES = ["maid", "cook", "babysitter", "caregiver", "driver"]
CITIES = ["Pune", "Mumbai", "Delhi", "Bangalore", "Hyderabad", "Nashik"]
BASE_RATE = {"maid": 170, "cook": 220, "babysitter": 200, "caregiver": 240, "driver": 260}
DIM = 16
POSITIVE = {"click", "book", "complete"}


def _unit(v):
    return v / (np.linalg.norm(v) + 1e-9)


class Market:
    def __init__(self, n_workers=400, n_households=1500, days=30, seed=21):
        self.rng = np.random.default_rng(seed)
        self.days = days
        r = self.rng
        self.workers = []
        for i in range(n_workers):
            s = r.choice(SERVICES, p=[0.4, 0.25, 0.12, 0.1, 0.13])
            q = r.normal()
            age = float(r.choice([r.uniform(0, 30), r.uniform(30, 900)], p=[0.2, 0.8]))
            reviews = int(0 if age < 30 and r.random() < 0.6 else r.poisson(4 + 3 * max(q, 0)))
            self.workers.append({
                "id": f"w{i}", "service": s, "city": r.choice(CITIES), "q": q,
                "rate": round(BASE_RATE[s] * math.exp(r.normal(0.1 * q, 0.15))),
                "rating": float(np.clip(3.9 + 0.45 * q + r.normal(0, 0.25), 1, 5)) if reviews else 0.0,
                "reliability": float(np.clip(62 + 14 * q + r.normal(0, 6), 0, 100)) if reviews else 0.0,
                "reviews": reviews, "experience": int(np.clip(r.gamma(2, 3), 0, 30)),
                "embedding": _unit(r.normal(size=DIM)).tolist(), "age_days": age,
            })
        self.households = []
        for i in range(n_households):
            wants = list(r.choice(SERVICES, size=r.choice([1, 2], p=[0.7, 0.3]), replace=False,
                                  p=[0.4, 0.25, 0.12, 0.1, 0.13]))
            self.households.append({
                "id": f"h{i}", "wants": wants, "city": r.choice(CITIES),
                "budget": BASE_RATE[wants[0]] * math.exp(r.normal(0, 0.2)),
                "taste": _unit(r.normal(size=DIM)), "qs": r.uniform(0.3, 1.5),
            })
        self.by_id = {w["id"]: w for w in self.workers}
        self.events: list[tuple[float, str, str, str, int]] = []  # (t, household, worker, type, position)
        self.by_h: dict[str, list] = defaultdict(list)  # same events, indexed by household

    def log(self, e):
        self.events.append(e)
        self.by_h[e[1]].append(e)

    # ---- ground truth ----
    def utility(self, h, w):
        u = 1.6 if w["service"] in h["wants"] else -3.0
        u += 1.0 if w["city"] == h["city"] else -1.5
        u += 2.0 * float(np.dot(h["taste"], w["embedding"]))
        u += h["qs"] * w["q"]
        u -= 1.2 * abs(w["rate"] - h["budget"]) / h["budget"]
        return u

    def book_prob(self, h, w):
        return 1 / (1 + math.exp(-(self.utility(h, w) - 2.2)))

    # ---- point-in-time state ----
    def snapshot(self, t):
        """Global stats from events strictly before time t."""
        past = [e for e in self.events if e[0] < t]
        liked = defaultdict(set)
        clicks, impr, books30 = defaultdict(int), defaultdict(int), defaultdict(int)
        for (te, h, w, typ, _) in past:
            if typ in POSITIVE:
                liked[h].add(w)
            if typ == "click":
                clicks[w] += 1
            elif typ == "impression":
                impr[w] += 1
            elif typ == "book" and t - te <= 30:
                books30[w] += 1
        pos_count = defaultdict(int)
        cooc = defaultdict(lambda: defaultdict(int))
        for ws in liked.values():
            ws = list(ws)
            for a in ws:
                pos_count[a] += 1
            for a in ws:
                for b in ws:
                    if a != b:
                        cooc[a][b] += 1
        return {"t": t, "clicks": clicks, "impr": impr, "books30": books30, "pos_count": pos_count, "cooc": cooc}

    def household_ctx(self, hid, cutoff):
        mine = [e for e in self.by_h[hid] if e[0] < cutoff]
        pos = [e for e in mine if e[3] in POSITIVE]
        services = defaultdict(int)
        for e in pos:
            services[self.by_id[e[2]]["service"]] += 1
        liked = list(dict.fromkeys(e[2] for e in pos))
        booked_rates = [self.by_id[e[2]]["rate"] for e in mine if e[3] == "book"]
        taste = np.mean([self.by_id[w]["embedding"] for w in liked], axis=0).tolist() if liked else None
        return {
            "positive_services": dict(services), "positive_total": len(pos),
            "cities": list(dict.fromkeys(self.by_id[w]["city"] for w in liked)),
            "median_rate": float(np.median(booked_rates)) if booked_rates else None,
            "taste": taste, "positive_workers": liked,
            "completed_workers": list({e[2] for e in mine if e[3] == "complete"}),
            "negative_workers": list({e[2] for e in mine if e[3] == "cancel"}),
        }

    def worker_view(self, w, snap):
        return {**{k: w[k] for k in ["id", "service", "city", "rate", "rating", "reliability", "reviews",
                                      "experience", "embedding", "age_days"]},
                "bookings30": snap["books30"][w["id"]], "clicks": snap["clicks"][w["id"]],
                "impressions": snap["impr"][w["id"]]}

    def features(self, ctx, w, snap):
        return reco_features(ctx, self.worker_view(w, snap), snap["cooc"], snap["pos_count"])

    # ---- logging policy: today's heuristic feed ----
    def logging_feed(self, h, k=10):
        r = self.rng
        pool = [w for w in self.workers if (w["city"] == h["city"] or r.random() < 0.15)
                and (w["service"] in h["wants"] or r.random() < 0.2)]
        if len(pool) < k:
            pool = list(self.workers)
        idx = r.choice(len(pool), size=min(40, len(pool)), replace=False)
        cand = [pool[i] for i in idx]
        cand.sort(key=lambda w: (-(w["reliability"] + r.normal(0, 8)), -w["rating"]))
        return cand[:k]

    def run(self):
        """Simulates sessions; returns logged rows for training/eval."""
        r = self.rng
        sessions = []
        for h in self.households:
            for _ in range(r.poisson(4) + 1):
                sessions.append((float(r.uniform(0, self.days)), h))
        sessions.sort(key=lambda s: s[0])
        rows, snap, snap_day = [], None, -1
        for sid, (t, h) in enumerate(sessions):
            day = int(t)
            if day != snap_day:  # daily snapshot = what a nightly job would compute
                snap, snap_day = self.snapshot(day), day
            ctx = self.household_ctx(h["id"], snap["t"])
            feed = self.logging_feed(h)
            for pos, w in enumerate(feed):
                x = self.features(ctx, w, snap)
                self.log((t, h["id"], w["id"], "impression", pos))
                examine = 1 / math.log2(pos + 2)
                p_click = examine * (1 / (1 + math.exp(-(self.utility(h, w) - 0.5))))
                clicked = r.random() < p_click
                booked = clicked and r.random() < self.book_prob(h, w) / max(p_click / examine, 1e-6) * 0.9
                if clicked:
                    self.log((t + 0.001, h["id"], w["id"], "click", pos))
                if booked:
                    self.log((t + 0.002, h["id"], w["id"], "book", pos))
                    if r.random() < 0.85:
                        self.log((t + 1, h["id"], w["id"], "complete", pos))
                    else:
                        self.log((t + 0.5, h["id"], w["id"], "cancel", pos))
                rows.append({"session": sid, "t": t, "household": h["id"], "worker": w["id"], "position": pos,
                             "x": x, "click": int(clicked), "book": int(booked)})
        return rows
