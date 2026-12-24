# 《蒸汽时代下的龙与魔法》试玩版 - 无 Python 备用本地服务器
# 适用于 Windows 10/11 自带的 Windows PowerShell 5.1+（不需要安装任何运行库）
# 由 启动游戏.bat 在未检测到 Python 时自动调用；一般无需手动运行。
# 手动用法： powershell -NoProfile -ExecutionPolicy Bypass -File server.ps1
param([switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$root  = Split-Path -Parent $MyInvocation.MyCommand.Path
$token = 'steam-dragon-demo-server'

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.htm'  = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.map'  = 'application/json; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.gif'  = 'image/gif'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.txt'  = 'text/plain; charset=utf-8'
  '.md'   = 'text/plain; charset=utf-8'
  '.woff'  = 'font/woff'
  '.woff2' = 'font/woff2'
  '.mp3'  = 'audio/mpeg'
  '.ogg'  = 'audio/ogg'
  '.wav'  = 'audio/wav'
}

function Test-GameServer([int]$p) {
  try {
    $wc = New-Object System.Net.WebClient
    $wc.Proxy = $null
    $r = $wc.DownloadString("http://127.0.0.1:$p/__ping")
    return ($r.Trim() -eq $token)
  } catch { return $false }
}

if (-not (Test-Path -LiteralPath (Join-Path $root 'index.html'))) {
  Write-Host '找不到 index.html：请确认 server.ps1 与本游戏文件在同一目录。'
  exit 1
}

# 1) 已有实例在运行 → 直接打开浏览器
for ($p = 8765; $p -lt 8785; $p++) {
  if (Test-GameServer $p) {
    $url = "http://127.0.0.1:$p/index.html"
    Write-Host "游戏服务器已在运行：$url"
    if (-not $NoBrowser) { Start-Process $url }
    exit 0
  }
}

# 2) 找空闲端口（只监听 127.0.0.1，不会触发防火墙弹窗）
$listener = $null
$port = 0
for ($p = 8765; $p -lt 8785; $p++) {
  try {
    $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
    $l.Start()
    $listener = $l; $port = $p
    break
  } catch { $listener = $null }
}
if ($null -eq $listener) {
  Write-Host '端口 8765 ~ 8784 都被占用，无法启动服务器。'
  exit 1
}

$url = "http://127.0.0.1:$port/index.html"
Write-Host '=========================================================='
Write-Host ' 《蒸汽时代下的龙与魔法》试玩版 · 本地服务器已启动（PowerShell 模式）'
Write-Host " 地址：$url"
Write-Host ' 关闭本窗口即可停止服务器'
Write-Host '=========================================================='
if (-not $NoBrowser) { Start-Process $url }

function Send-Response($stream, [int]$code, [string]$status, [string]$ctype, [byte[]]$body) {
  $head = "HTTP/1.1 $code $status`r`nContent-Type: $ctype`r`nContent-Length: $($body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
  $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($hb, 0, $hb.Length)
  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
  $stream.Flush()
}

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $stream = $client.GetStream()
    $stream.ReadTimeout  = 3000
    $stream.WriteTimeout = 5000
    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII)
    $line = $reader.ReadLine()
    while ($true) {
      $l = $reader.ReadLine()
      if ([string]::IsNullOrEmpty($l)) { break }
    }
    $path = '/'
    if ($line -match '^\w+\s+(\S+)') { $path = $Matches[1] }
    $path = $path.Split('?')[0]

    if ($path -eq '/__ping') {
      Send-Response $stream 200 'OK' 'text/plain' ([System.Text.Encoding]::ASCII.GetBytes($token))
      continue
    }

    $decoded = [System.Uri]::UnescapeDataString($path)
    if ($decoded.EndsWith('/')) { $decoded += 'index.html' }
    $rel  = $decoded.TrimStart('/').Replace('/', '\')
    $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))
    $rootPrefix = $root.TrimEnd('\') + '\'
    $inside = $full.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)

    if (-not $inside -or -not (Test-Path -LiteralPath $full -PathType Leaf)) {
      Send-Response $stream 404 'Not Found' 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('404 Not Found'))
    } else {
      $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
      $ct = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
      $body = [System.IO.File]::ReadAllBytes($full)
      Send-Response $stream 200 'OK' $ct $body
    }
  } catch {
    # 单个连接出错不影响服务器继续运行
  } finally {
    try { $client.Close() } catch { }
  }
}
