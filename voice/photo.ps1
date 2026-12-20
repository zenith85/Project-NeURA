param([switch]$Check)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Capture.MediaCapture,Windows.Media.Capture,ContentType=WindowsRuntime]
$null = [Windows.Media.Capture.MediaCaptureInitializationSettings,Windows.Media.Capture,ContentType=WindowsRuntime]
$null = [Windows.Media.MediaProperties.ImageEncodingProperties,Windows.Media.MediaProperties,ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
function Wait-CameraOperation($operation, [type]$resultType) {
    $methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1
    }
    if ($resultType) {
        $method = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' }
        $method = $method.MakeGenericMethod($resultType)
    } else {
        $method = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' }
    }
    $method.Invoke($null,@($operation)).GetAwaiter().GetResult()
}
$settings = [Windows.Media.Capture.MediaCaptureInitializationSettings]::new()
$settings.StreamingCaptureMode = 'Video'
$jpeg = [Windows.Media.MediaProperties.ImageEncodingProperties]::CreateJpeg()
if ($Check) {
    $file = Wait-CameraOperation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($PSCommandPath)) ([Windows.Storage.StorageFile])
    $file.Name
    return
}
$folder = Join-Path ([Environment]::GetFolderPath('MyPictures')) 'NeURA'
$null = [IO.Directory]::CreateDirectory($folder)
$path = Join-Path $folder ("Photo-" + [guid]::NewGuid() + ".jpg")
$camera = [Windows.Media.Capture.MediaCapture]::new()
try {
    $null = Wait-CameraOperation ($camera.InitializeAsync($settings))
    [IO.File]::Create($path).Dispose()
    $file = Wait-CameraOperation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $null = Wait-CameraOperation ($camera.CapturePhotoToStorageFileAsync($jpeg,$file))
    if ((Get-Item -LiteralPath $path).Length -eq 0) { throw 'No image received.' }
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    [Console]::Write($path)
} catch {
    Remove-Item -LiteralPath $path -ErrorAction SilentlyContinue
    throw
} finally {
    $camera.Dispose()
}
