$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) { throw 'Install Python 3.10-3.12 and ensure python is on PATH.' }
python -m pip install 'ultralytics==8.3.40'
if ($LASTEXITCODE -ne 0) { throw 'Could not install the pinned detector dependency.' }
$modelDir = Join-Path $root 'models'
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null
$model = Join-Path $modelDir 'yolov8n.pt'
if (-not (Test-Path -LiteralPath $model)) {
    Invoke-WebRequest -Uri 'https://github.com/ultralytics/assets/releases/download/v8.3.0/yolov8n.pt' -OutFile $model
}
Write-Host "Offline object detector ready: $model"
