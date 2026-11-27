# SahaAI ML (free, CPU-only)

Trains the models the AI service runs. Output: `ai-service/models/*.json` (hot-reloaded by
every AI-service replica within 30 s) and evaluation reports in `ml/reports/`.

| Script | Model | Data |
|---|---|---|
| `train_trust_safety.py` | review/complaint category, sentiment, severity (char n-gram TF-IDF, or multilingual embeddings with `--embeddings`) + fake-review GBDT | synthetic (`synthetic_text.py`, `synthetic_fraud.py`) or `--texts` / `--fraud` CSVs |
| `train_recommender.py` | "Recommended for you" ranker (GBDT, 14 features) | marketplace simulator (`synthetic_reco.py`) or `--data` from `npm run ml:export-interactions` |

```bash
pip install -r ml/requirements.txt
bash ml/run_all.sh                    # everything, synthetic data
bash ml/run_all.sh --with-embeddings  # + embedding-based text model (needs ai-service deps installed)
```

**Feature parity.** `reco_features.py` ↔ `ai-service/src/recsys/features.ts` and
`synthetic_fraud.py:FRAUD_FEATURES` ↔ `ai-service/src/trust/fraudFeatures.ts` must stay identical.
Every exported model includes `checks` that `ai-service/tests/unit/{ml-runtime,recsys}.test.ts` replay.

**Honest evaluation.** The text model is scored on held-out *phrases* (sentences describing problems never
seen in training); a random split would report ~1.0 by memorising the generator. The recommender uses a
time-based split, point-in-time features, and a full-catalogue counterfactual evaluation with the
simulator's true booking probabilities. All data here is synthetic and labelled as such.
