$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'NeURA\speech'
New-Item -ItemType Directory -Force -Path $root | Out-Null
function Get-NeuraAsset($url, $file, $hash) {
    if ((Test-Path -LiteralPath $file) -and (Get-FileHash -LiteralPath $file).Hash -eq $hash) { return }
    $temp = "$file.partial"
    curl.exe -fsSL --retry 3 --output $temp $url
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $temp).Hash -ne $hash) { throw "Download or integrity check failed for $file" }
    Move-Item -LiteralPath $temp -Destination $file -Force
}
Get-NeuraAsset 'https://huggingface.co/litert-community/parakeet-tdt-0.6b-v3/resolve/d4eae169c98e8e74706426bf2f81c5402fdf2ae6/parakeet_tdt_0.6b_v3_5s_i8_stateful.litertlm' (Join-Path $root 'parakeet.litertlm') '66c5a74cf6c2c1d2b990901f6cece5bb53e3214dbceafa0989900a6f0eeb3504'
