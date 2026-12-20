# Creates .venv with its own Node 22 and pnpm, then installs the project libraries.
# Nothing is installed globally. Needs Python 3 and internet access. Safe to run again.
#   powershell -ExecutionPolicy Bypass -File scripts\setup-venv.ps1
$ErrorActionPreference = "Stop"
$NodeVersion = "22.24.0"
Set-Location (Join-Path $PSScriptRoot "..")
$bin = Join-Path (Get-Location) ".venv\Scripts"

function Assert-Ok($step) { if ($LASTEXITCODE -ne 0) { throw "$step failed (exit code $LASTEXITCODE)" } }

if (-not (Test-Path "$bin\python.exe")) { python -m venv .venv; Assert-Ok "Creating .venv" }
if (-not (Test-Path "$bin\node.exe")) {
  & "$bin\python.exe" -m pip install --disable-pip-version-check -q nodeenv; Assert-Ok "Installing nodeenv"
  & "$bin\python.exe" -m nodeenv -p "--node=$NodeVersion" --prebuilt; Assert-Ok "Installing Node"
}
$env:PATH = "$bin;$env:PATH"
$pnpm = ((Get-Content package.json -Raw | ConvertFrom-Json).packageManager)
if (-not (Test-Path "$bin\pnpm.cmd")) { & "$bin\npm.cmd" install -g --prefix $bin $pnpm; Assert-Ok "Installing pnpm" }
& "$bin\pnpm.cmd" install --frozen-lockfile; Assert-Ok "Installing the project libraries"

Write-Host ""
Write-Host "Ready: Node $(& "$bin\node.exe" -v), pnpm $(& "$bin\pnpm.cmd" -v)"
Write-Host "Next:  .\.venv\Scripts\Activate.ps1"
Write-Host "       pnpm build"
Write-Host "       pnpm start      (then open http://localhost:4173)"
