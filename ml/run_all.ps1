# Windows PowerShell: trains every model and refreshes the reports.
#   powershell -ExecutionPolicy Bypass -File ml\run_all.ps1 [-WithEmbeddings]
param([switch]$WithEmbeddings)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
python -m pip install -q -r requirements.txt
Write-Host "== trust & safety (char model + fake-review detector)"
python train_trust_safety.py
if ($WithEmbeddings) {
  Write-Host "== embedding the review texts with the service's own multilingual model"
  Push-Location ..\ai-service; npm run ml:embed-texts; Pop-Location
  Write-Host "== trust & safety (embedding heads)"
  python train_trust_safety.py --embeddings data\text_embeddings.json
}
Write-Host "== recommender"
python train_recommender.py
Write-Host "done: models in ai-service\models\, reports in ml\reports\"
