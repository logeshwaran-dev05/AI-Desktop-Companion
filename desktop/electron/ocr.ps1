# Windows built-in WinRT OCR helper for JM Vertex AI Desktop Companion
# Adapted from OpenUltron (https://github.com/codeWithNitish01/OpenUltron), Apache License 2.0.
param(
  [Parameter(Mandatory = $true)]
  [string] $Path,
  [switch] $PlainText
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Wait-WinRtOp($op, $type) {
  $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $t.Wait() | Out-Null
  return $t.Result
}

$file = Wait-WinRtOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
$stream = Wait-WinRtOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
  $decoder = Wait-WinRtOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Wait-WinRtOp ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) {
    exit 0
  }
  $result = Wait-WinRtOp ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  if ($PlainText) {
    foreach ($line in $result.Lines) {
      Write-Output $line.Text
    }
  } else {
    foreach ($line in $result.Lines) {
      ConvertTo-Json -Compress -InputObject @($line.Words | ForEach-Object {
        , @($_.Text, [int]$_.BoundingRect.X, [int]$_.BoundingRect.Y, [int]$_.BoundingRect.Width, [int]$_.BoundingRect.Height)
      })
    }
  }
} finally {
  if ($stream) { $stream.Dispose() }
}
