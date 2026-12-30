param(
  [int]$Port = 8765,
  [switch]$OpenBrowser,
  [switch]$NoBrowser
)

$Root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "public"))

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "text/javascript; charset=utf-8"
  ".mjs"  = "text/javascript; charset=utf-8"
  ".wasm" = "application/wasm"
  ".onnx" = "application/octet-stream"
  ".ttf"  = "font/ttf"
  ".otf"  = "font/otf"
  ".json" = "application/json; charset=utf-8"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".wav"  = "audio/wav"
  ".svg"  = "image/svg+xml"
  ".pdf"  = "application/pdf"
  ".gz"   = "application/gzip"
}

function Test-PortInUse {
  param([int]$TestPort)
  $tcp = New-Object System.Net.Sockets.TcpClient
  try {
    $task = $tcp.ConnectAsync("127.0.0.1", $TestPort)
    if ($task.Wait(400) -and $tcp.Connected) { return $true }
    return $false
  } catch {
    return $false
  } finally {
    $tcp.Dispose()
  }
}

# If port is already running VerbalPDF, just open the browser and exit cleanly!
if (Test-PortInUse -TestPort $Port) {
  try {
    $probe = Invoke-WebRequest -Uri "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 2
    if ($probe.StatusCode -eq 200 -and $probe.Content -match "VerbalPDF") {
      $ExistingUrl = "http://localhost:$Port/"
      Write-Host "VerbalPDF is already running at $ExistingUrl" -ForegroundColor Green
      if ($OpenBrowser) { Start-Process $ExistingUrl }
      exit 0
    }
  } catch {}
}

# Pick $Port or the next available port if $Port is used by another application
$ActivePort = $null
$Listener = $null
for ($Candidate = $Port; $Candidate -le ($Port + 20); $Candidate++) {
  try {
    $TryListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Candidate)
    $TryListener.Start()
    $Listener = $TryListener
    $ActivePort = $Candidate
    break
  } catch {
    continue
  }
}

if (-not $Listener) {
  Write-Host "Could not bind any local port between $Port and $($Port + 20)." -ForegroundColor Red
  exit 1
}

$Url = "http://localhost:$ActivePort/"
Write-Host "VerbalPDF server running at $Url" -ForegroundColor Cyan
Write-Host "Keep this window open while using VerbalPDF. Press Ctrl+C to stop." -ForegroundColor DarkGray

if ($OpenBrowser) {
  Start-Process $Url
}

try {
  while ($true) {
    $Client = $Listener.AcceptTcpClient()
    $Client.ReceiveTimeout = 5000
    $Client.SendTimeout = 30000
    try {
      $Stream = $Client.GetStream()
      $Reader = New-Object System.IO.StreamReader($Stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
      $RequestLine = $Reader.ReadLine()
      while ($true) {
        $HeaderLine = $Reader.ReadLine()
        if ([string]::IsNullOrEmpty($HeaderLine)) { break }
      }

      if ([string]::IsNullOrWhiteSpace($RequestLine)) { continue }
      $Parts = $RequestLine.Split(" ")
      $RawPath = if ($Parts.Length -ge 2) { $Parts[1] } else { "/" }
      $CleanPath = ($RawPath -split "\?")[0].TrimStart("/")
      if ([string]::IsNullOrWhiteSpace($CleanPath)) { $CleanPath = "index.html" }

      $SafeRel = [System.Uri]::UnescapeDataString($CleanPath).Replace("/", [System.IO.Path]::DirectorySeparatorChar)
      $FullPath = [System.IO.Path]::GetFullPath((Join-Path $Root $SafeRel))

      if (-not $FullPath.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $FullPath -PathType Leaf)) {
        $Body = [System.Text.Encoding]::UTF8.GetBytes("Not Found")
        $Header = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($Body.Length)`r`nConnection: close`r`n`r`n"
        $HeaderBytes = [System.Text.Encoding]::ASCII.GetBytes($Header)
        $Stream.Write($HeaderBytes, 0, $HeaderBytes.Length)
        $Stream.Write($Body, 0, $Body.Length)
        continue
      }

      $Ext = [System.IO.Path]::GetExtension($FullPath).ToLowerInvariant()
      $ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
      $FileBytes = [System.IO.File]::ReadAllBytes($FullPath)
      $Header = "HTTP/1.1 200 OK`r`nContent-Type: $ContentType`r`nContent-Length: $($FileBytes.Length)`r`nCross-Origin-Opener-Policy: same-origin`r`nCross-Origin-Embedder-Policy: require-corp`r`nCross-Origin-Resource-Policy: same-origin`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
      $HeaderBytes = [System.Text.Encoding]::ASCII.GetBytes($Header)
      $Stream.Write($HeaderBytes, 0, $HeaderBytes.Length)
      $Stream.Write($FileBytes, 0, $FileBytes.Length)
      $Stream.Flush()
    } catch {
      # Ignore client disconnects / aborted requests cleanly
    } finally {
      $Client.Close()
    }
  }
} finally {
  $Listener.Stop()
}
