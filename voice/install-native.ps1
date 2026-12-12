$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'NeURA\speech'
New-Item -ItemType Directory -Force -Path $root | Out-Null
function Install-NeuraArchive($url, $name, $hash) {
    $file = Join-Path $root "$name.zip"
    curl.exe -fsSL --retry 3 --output $file $url
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $file).Hash -ne $hash) { throw "Invalid download for $name" }
    Expand-Archive -LiteralPath $file -DestinationPath (Join-Path $root $name) -Force
    Remove-Item -LiteralPath $file
}
$uv = Join-Path $root 'tools\uv-0.13.15.data\scripts\uv.exe'
$wheel = ((Invoke-RestMethod https://pypi.org/pypi/uv/0.13.15/json).urls | Where-Object filename -like '*win_amd64.whl').url
Install-NeuraArchive $wheel 'tools' '6183584b554ee33119f58fde4fb7b30bbabc31515a8b4f6bcc7933dc9810c97b'
Install-NeuraArchive 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' 'native' '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'
$runtime = Join-Path $root 'native'
$env:UV_CACHE_DIR = Join-Path $root 'cache'
$env:UV_NO_CONFIG = '1'
Set-Content "$runtime\python312._pth" -Encoding ASCII -Value @('python312.zip','.','Lib\site-packages','import site')
& $uv pip install --python "$runtime\python.exe" --target "$runtime\Lib\site-packages" --only-binary :all: --no-deps numpy==2.5.5 sounddevice==0.5.6 cffi==2.1.1 pycparser==3.0 onnxruntime-directml==1.24.4 supertonic==1.3.1 packaging==26.4 flatbuffers==25.12.19
if ($LASTEXITCODE) { throw 'Speech dependency installation failed' }
& "$runtime\python.exe" "$PSScriptRoot\models.py"
if ($LASTEXITCODE) { throw 'Model installation failed' }
& "$runtime\python.exe" "$PSScriptRoot\native.py" --test
if ($LASTEXITCODE) { throw 'Speech self-test failed' }
