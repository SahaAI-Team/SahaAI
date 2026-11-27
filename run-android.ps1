<#
  SahaAI: one-click start for the Android app.

    1. starts the backend (:3000) and the AI service (:4100) in their own windows (skipped if already running)
    2. finds this laptop's Wi-Fi IP and, if it changed (or -Rebuild), rebuilds the APK with the new address
    3. uses a connected phone (USB debugging), or starts the emulator if none is connected
    4. installs the app and opens it

  Double-click START-SAHAAI.bat, or:   powershell -ExecutionPolicy Bypass -File run-android.ps1 [-Rebuild] [-NoEmulator] [-Web]
#>
param(
  [switch]$Rebuild,     # rebuild the APK even if the IP didn't change (e.g. after code changes)
  [switch]$NoEmulator,  # don't start the emulator when no phone is connected
  [switch]$Web,         # also start the web version (http://localhost:5173)
  [switch]$Emulator     # build for the emulator only (reaches the laptop at 10.0.2.2: works without Wi-Fi)
)
$ErrorActionPreference = "Stop"

$Root     = $PSScriptRoot
$Frontend = Join-Path $Root "sahaai-frontend"
$Android  = Join-Path $Frontend "android"
$EnvProd  = Join-Path $Frontend ".env.production"
$Apk      = Join-Path $Android "app\build\outputs\apk\debug\app-debug.apk"
$ApkCopy  = Join-Path (Split-Path $Root -Parent) "SahaAI-debug.apk"
$Sdk      = Join-Path $env:LOCALAPPDATA "Android\Sdk"
$Adb      = Join-Path $Sdk "platform-tools\adb.exe"
$EmulatorExe = Join-Path $Sdk "emulator\emulator.exe"
$Jdk      = Join-Path $env:USERPROFILE ".jdks\temurin-21"
$AppId    = "in.sahaai.app"

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Yellow }
function Ok($msg)   { Write-Host "    $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "    $msg" -ForegroundColor Red }
function Listening($port) { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }

# ---------------------------------------------------------------- checks
Step "Checking tools"
foreach ($t in @(@("node", (Get-Command node -ErrorAction SilentlyContinue)), @("adb", (Test-Path $Adb)), @("Java 21", (Test-Path "$Jdk\bin\java.exe")))) {
  if ($t[1]) { Ok "$($t[0]) found" } else { Warn "$($t[0]) missing"; $missing = $true }
}
if ($missing) {
  Warn "Install what's missing: Node.js (nodejs.org), Android Studio (adb + emulator), Java 21:"
  Warn "  winget install EclipseAdoptium.Temurin.21.JDK   (then copy/point it to $Jdk)"
  exit 1
}
foreach ($dir in @($Root, (Join-Path $Root "ai-service"), $Frontend)) {
  if (-not (Test-Path (Join-Path $dir "node_modules"))) {
    Step "Installing packages in $dir (first run only)"
    Push-Location $dir; npm install; Pop-Location
  }
}

# ---------------------------------------------------------------- IP
Step "Finding this laptop's Wi-Fi address"
$ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq "Up" } |
       Select-Object -First 1).IPv4Address.IPAddress
if ($Emulator -or -not $ip) {
  # The Android emulator always reaches this laptop at 10.0.2.2, with or without Wi-Fi
  if (-not $ip) { Warn "No Wi-Fi/network address: building for the EMULATOR only (a real phone can't connect without Wi-Fi)." }
  if (-not (Test-Connection 8.8.8.8 -Count 1 -Quiet -ErrorAction SilentlyContinue)) {
    Warn "No internet: logins and data need MongoDB Atlas, and the chat needs Groq. The app will open but can't load data."
  }
  $apiHost = "10.0.2.2"
  $ip = "localhost"
  Ok "API address for the emulator: 10.0.2.2"
} else {
  $apiHost = $ip
  Ok "IP: $ip"
}

# ---------------------------------------------------------------- servers
Step "Starting servers"
$cors = "http://localhost:5173,http://127.0.0.1:5173,http://${ip}:5173"
if (Listening 3000) { Ok "backend already running on :3000" }
else {
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='SahaAI backend'; `$env:CORS_ORIGIN='$cors'; cd '$Root'; npm run dev"
  Ok "backend starting in a new window"
}
if (Listening 4100) { Ok "AI service already running on :4100" }
else {
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='SahaAI AI service'; cd '$Root\ai-service'; npm run dev"
  Ok "AI service starting in a new window"
}
if ($Web) {
  if (Listening 5173) { Ok "web already running on :5173" }
  else {
    Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='SahaAI web'; cd '$Frontend'; npm run dev -- --host"
    Ok "web starting: http://localhost:5173  (phone browser: http://${ip}:5173)"
  }
}

# ---------------------------------------------------------------- APK
$wantUrl = "http://${apiHost}:3000/api/v1"
$current = if (Test-Path $EnvProd) { (Get-Content $EnvProd | Where-Object { $_ -match "^VITE_API_URL=" }) -replace "^VITE_API_URL=", "" } else { "" }
if ($Rebuild -or $current -ne $wantUrl -or -not (Test-Path $Apk)) {
  Step "Building the app for $wantUrl (takes 1-2 minutes)"
  if ($current -ne $wantUrl) { Ok "address changed: '$current' -> '$wantUrl'" }
  Set-Content -Path $EnvProd -Value "VITE_API_URL=$wantUrl" -Encoding utf8
  Push-Location $Frontend
  npm run build;            if ($LASTEXITCODE) { Pop-Location; Warn "web build failed"; exit 1 }
  npx cap sync android;     if ($LASTEXITCODE) { Pop-Location; Warn "capacitor sync failed"; exit 1 }
  Pop-Location
  Push-Location $Android
  $env:JAVA_HOME = $Jdk
  .\gradlew.bat assembleDebug; if ($LASTEXITCODE) { Pop-Location; Warn "APK build failed"; exit 1 }
  Pop-Location
  Copy-Item $Apk $ApkCopy -Force
  Ok "APK ready: $ApkCopy"
} else { Step "App is up to date for $wantUrl (use -Rebuild after code changes)" }

# ---------------------------------------------------------------- device
Step "Looking for a phone or emulator"
& $Adb start-server | Out-Null
$devices = @(& $Adb devices | Select-String "\tdevice$")
if (-not $devices.Count -and -not $NoEmulator) {
  $avd = (& $EmulatorExe -list-avds | Select-Object -First 1)
  if ($avd) {
    Ok "no phone connected: starting emulator '$avd'"
    Start-Process $EmulatorExe -ArgumentList "-avd", $avd
    & $Adb wait-for-device
    do { Start-Sleep 2; $booted = (& $Adb shell getprop sys.boot_completed 2>$null) } until ("$booted".Trim() -eq "1")
    Ok "emulator ready"
    $devices = @(& $Adb devices | Select-String "\tdevice$")
  }
}
if (-not $devices.Count) {
  Warn "No phone/emulator. Either plug in a phone with USB debugging on, or copy this file to the phone and open it:"
  Warn "  $ApkCopy"
} else {
  Step "Installing and opening SahaAI"
  # the emulator's microphone hears silence unless it's connected to the laptop's mic
  if ($devices -match "emulator-") { & $Adb emu avd hostmicon | Out-Null; Ok "emulator microphone connected to this laptop's mic" }
  & $Adb install -r $Apk | Out-Host
  & $Adb shell am start -n "$AppId/.MainActivity" | Out-Null
  Ok "SahaAI is open on the device"
}

# ---------------------------------------------------------------- wait for the API
Step "Waiting for the backend to answer"
foreach ($i in 1..30) {
  try { Invoke-WebRequest "http://localhost:3000/api/v1/healthcheck" -UseBasicParsing -TimeoutSec 2 | Out-Null; $up = $true; break } catch { Start-Sleep 2 }
}
if ($up) { Ok "backend is up" } else { Warn "backend didn't answer yet: check the 'SahaAI backend' window" }

Write-Host "`nDemo login: aarav.mehta@home.sahaai.test with the DEMO_PASSWORD from .env  (household with Rs 5,000 in the wallet)" -ForegroundColor Cyan
Write-Host "Phone and laptop must be on the same Wi-Fi. If Windows asks to allow Node.js on the network, click Allow.`n" -ForegroundColor Cyan
