$ErrorActionPreference = "Stop"
$RelayDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($NodeCmd) {
    $NodeExe = $NodeCmd.Source
} elseif ($env:XUENESS_NODE_EXE -and (Test-Path $env:XUENESS_NODE_EXE)) {
    $NodeExe = $env:XUENESS_NODE_EXE
} else {
    throw "Node.js not found in PATH (set XUENESS_NODE_EXE or install Node.js 18+)"
}

$ruleName = "Xueness Magpie Mobile Relay"
$existingRule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if (-not $existingRule) {
    Write-Host ""
    Write-Host "[提示] 尚未检测到 Windows 防火墙放行规则 \"$ruleName\"。" -ForegroundColor Yellow
    Write-Host "若手机端连不上电脑，请以【管理员身份】打开 PowerShell 运行下面这一行，只在专用（家庭）网络放行 TCP 18425 端口：" -ForegroundColor Yellow
    Write-Host "  New-NetFirewallRule -DisplayName '$ruleName' -Direction Inbound -Protocol TCP -LocalPort 18425 -Action Allow -Profile Private" -ForegroundColor Cyan
    Write-Host "不要放行公用（Public）网络：中继走未加密的 HTTP，在咖啡店、酒店等公共 Wi-Fi 上别人可以截获密钥。外出请用 Tailscale。" -ForegroundColor Yellow
    Write-Host ""
} else {
    $publicRule = $existingRule | Where-Object { $_.Profile -match 'Public|Any' -and $_.Enabled -eq 'True' }
    if ($publicRule) {
        Write-Host "[防火墙] 规则 $ruleName 也对公用网络放行。建议改为只放行专用网络：" -ForegroundColor Yellow
        Write-Host "  Set-NetFirewallRule -DisplayName '$ruleName' -Profile Private" -ForegroundColor Cyan
    } else {
        Write-Host "[防火墙] 已检测到放行规则: $ruleName" -ForegroundColor Green
    }
}

& $NodeExe (Join-Path $RelayDir "magpie-relay.mjs") @args
