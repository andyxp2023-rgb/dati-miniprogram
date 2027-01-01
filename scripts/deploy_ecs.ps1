$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$ServerIP = '8.152.213.123'
$Bundle = Join-Path $Root 'deploy-bundle.tar.gz'

Write-Host "=== [1/4] Packing backend, data & 316 HD WebP images... ===" -ForegroundColor Cyan
Push-Location $Root
if (Test-Path $Bundle) { Remove-Item $Bundle -Force }

tar -czf $Bundle --exclude='server/node_modules' --exclude='server/storage' --exclude='server/.env' server data scripts/score_engine.mjs assets/questions miniprogram/assets/mascot
if ($LASTEXITCODE -ne 0) { throw "tar failed with exit code $LASTEXITCODE" }
Pop-Location

$mb = [math]::Round((Get-Item $Bundle).Length / 1MB, 2)
Write-Host "Bundle ready: $Bundle ($mb MB)" -ForegroundColor Green

Write-Host "`n=== [2/4] Uploading bundle to Beijing ECS ($ServerIP)... ===" -ForegroundColor Cyan
Write-Host "(First time: type yes + Enter; then type your ECS root password + Enter - characters stay hidden)" -ForegroundColor Yellow
scp $Bundle "root@${ServerIP}:/tmp/deploy-bundle.tar.gz"
if ($LASTEXITCODE -ne 0) { throw "scp failed with exit code $LASTEXITCODE" }

Write-Host "`n=== [3/4] Installing Node 22 + Caddy & starting API on ECS (~1-2 min)... ===" -ForegroundColor Cyan
Write-Host "(Please enter your ECS root password once more)" -ForegroundColor Yellow
ssh "root@${ServerIP}" "mkdir -p /opt/sxhw-mif && tar -xzf /tmp/deploy-bundle.tar.gz -C /opt/sxhw-mif && sed -i 's/\r$//' /opt/sxhw-mif/server/deploy/deploy-ubuntu.sh && chmod +x /opt/sxhw-mif/server/deploy/deploy-ubuntu.sh && bash /opt/sxhw-mif/server/deploy/deploy-ubuntu.sh"
if ($LASTEXITCODE -ne 0) { throw "ssh deploy failed with exit code $LASTEXITCODE" }

Write-Host "`n=== [4/4] Verifying public health endpoint... ===" -ForegroundColor Cyan
$health = Invoke-RestMethod -Uri "http://${ServerIP}/api/health" -TimeoutSec 10
Write-Host ("Public API OK: " + ($health | ConvertTo-Json -Compress)) -ForegroundColor Green
Write-Host "`nALL DONE! Tell Antigravity it succeeded to switch MiniProgram to http://${ServerIP}" -ForegroundColor Green