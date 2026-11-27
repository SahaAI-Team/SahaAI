#!/usr/bin/env bash
# Trains every model and refreshes the evaluation reports (macOS / Linux / Git Bash).
#   bash ml/run_all.sh            # synthetic data; add --with-embeddings once the AI service deps are installed
set -euo pipefail
cd "$(dirname "$0")"
python -m pip install -q -r requirements.txt
echo "== 1/4 trust & safety (char model + fake-review detector)"
python train_trust_safety.py
if [[ "${1:-}" == "--with-embeddings" ]]; then
  echo "== 2/4 embedding the review texts with the service's own multilingual model"
  (cd ../ai-service && npm run ml:embed-texts)
  echo "== 3/4 trust & safety (embedding heads)"
  python train_trust_safety.py --embeddings data/text_embeddings.json
fi
echo "== 4/4 recommender"
python train_recommender.py
echo "done: models in ai-service/models/, reports in ml/reports/"
