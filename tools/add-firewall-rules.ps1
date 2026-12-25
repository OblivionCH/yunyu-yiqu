# 云屿弈趣：为本机棋社服务添加防火墙入站放行（需以管理员身份运行）
# 作用：让局域网内的手机能通过 UDP 3001 探测发现本机电脑棋社、通过 TCP 3000 打开网页/连接大厅。
# 运行方式：右键「开始菜单 → 终端(管理员)」或「Windows PowerShell(管理员)」，然后执行：
#   powershell -ExecutionPolicy Bypass -File <本文件路径>
# 仅创建两条入站放行规则（专用/域网络），可用如下命令卸载：
#   Remove-NetFirewallRule -DisplayName 'Yunyu Yiqu Chess Server (TCP 3000)','Yunyu Yiqu LAN Discovery (UDP 3001)'
$ErrorActionPreference = 'Stop'
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
if (-not $nodePath) { throw '未找到 node.exe，请先安装 Node.js' }
Write-Host "node.exe = $nodePath"

New-NetFirewallRule -DisplayName 'Yunyu Yiqu Chess Server (TCP 3000)' `
  -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000 `
  -Program $nodePath -Profile Private,Domain | Out-Null
New-NetFirewallRule -DisplayName 'Yunyu Yiqu LAN Discovery (UDP 3001)' `
  -Direction Inbound -Action Allow -Protocol UDP -LocalPort 3001 `
  -Program $nodePath -Profile Private,Domain | Out-Null

Write-Host '已添加防火墙入站放行规则：'
Get-NetFirewallRule -DisplayName 'Yunyu Yiqu*' |
  Select-Object DisplayName, Enabled, Direction, Action, Profile | Format-Table -AutoSize
