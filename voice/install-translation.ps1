$ErrorActionPreference='Stop'
$root=Join-Path $env:LOCALAPPDATA 'NeURA'
$uv=Join-Path $root 'speech\tools\uv-0.13.15.data\scripts\uv.exe'
$python=Join-Path $root 'speech\native\python.exe'
if (!(Test-Path $uv) -or !(Test-Path $python)) { throw 'Run voice/install-native.ps1 first.' }
$dest=Join-Path $root 'translation'
New-Item -ItemType Directory -Force $dest | Out-Null
& $uv pip install --python $python --target "$dest\lib" --only-binary :all: --no-deps ctranslate2==4.9.4 sentencepiece==0.2.3 pyyaml==6.0.5 setuptools==84.2.1
if ($LASTEXITCODE) { throw 'Translation dependency installation failed' }
$hashes=@{
 en_ko='E03D8E65E6D44525EC5808C3409FCF8728C76C2C76925372B6D3DC3278DE17FC'
 ko_en='6DA8F3DB6CA40F42B1875570A1C06856F6E17C7EF62845D85DE217BA548C1471'
}
foreach ($pair in $hashes.Keys) {
 $zip=Join-Path $dest "$pair.zip"
 if (!(Test-Path $zip) -or (Get-FileHash $zip).Hash -ne $hashes[$pair]) {
   curl.exe -fsSL --retry 3 "https://argos-net.com/v1/translate-${pair}-1_1.argosmodel" -o $zip
   if ($LASTEXITCODE -or (Get-FileHash $zip).Hash -ne $hashes[$pair]) { throw "Invalid download for $pair" }
 }
 Expand-Archive -LiteralPath $zip -DestinationPath $dest -Force
}
Write-Host 'English and Korean translation installed.'
