$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path 'release/win-unpacked/Procurator.exe').Path
foreach ($sub in @('dist/pdfjs/cmaps', 'dist/pdfjs/standard_fonts', 'dist/pdfjs/wasm')) {
  if (!(Test-Path $sub)) { throw "Required offline PDF.js asset folder missing: $sub" }
}
$root = Join-Path $env:RUNNER_TEMP ("procurator-packaged-" + [Guid]::NewGuid())
$env:PROCURATOR_DATA_DIR = $root
$log = Join-Path $root 'logs/startup.log'
try {
  foreach ($attempt in 1..2) {
    if (Test-Path $log) { Remove-Item $log -Force }
    $proc = Start-Process -FilePath $exe -PassThru
    try {
      $deadline = (Get-Date).AddSeconds(90)
      $ready = $false
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        $proc.Refresh()
        if ($proc.HasExited) { throw "Packaged application exited with $($proc.ExitCode)" }
        if (Test-Path $log) {
          $contents = Get-Content -LiteralPath $log -Raw
          if ($contents -match 'STARTUP_BACKEND_CRASHED|STARTUP_RUNTIME_MISSING|STARTUP_DATABASE_TIMEOUT|STARTUP_RENDERER_CRASHED') {
            throw "Packaged application startup failed."
          }
          if ($contents -match 'IPC_APP_READY') { $ready = $true; break }
        }
      }
      if (!$ready) { throw 'Packaged application did not report workspace ready.' }
      $db = Join-Path $root 'db/procurator.sqlite'
      if (!(Test-Path $db) -or (Get-Item $db).Length -le 0) { throw 'SQLite workspace was not created.' }
      Write-Host "Packaged launch $attempt passed (real Electron window and database)."
    } finally {
      if (Test-Path $log) { Get-Content -LiteralPath $log }
      if (!$proc.HasExited) {
        # taskkill may return 1 when a child exits between enumeration and termination.
        # Validate actual process state instead of treating an already-exited child as failure.
        & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Host
        if (!$proc.WaitForExit(10000)) { throw 'Packaged smoke-test application did not terminate.' }
        $runtime = Join-Path (Split-Path $exe) 'resources/node-runtime/node.exe'
        $remaining = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $runtime })
        if ($remaining.Count -gt 0) { throw 'Packaged smoke-test backend did not terminate.' }
        $global:LASTEXITCODE = 0
      }
      Start-Sleep -Seconds 2
    }
  }
} finally {
  Remove-Item Env:PROCURATOR_DATA_DIR -ErrorAction SilentlyContinue
  if (Test-Path $root) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
}
