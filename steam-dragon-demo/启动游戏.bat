@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 蒸汽时代下的龙与魔法 - 本地服务器（关闭此窗口即停止游戏）
echo 正在启动《蒸汽时代下的龙与魔法》试玩版...

if not exist "index.html" (
  echo 找不到 index.html：请把整个 steam-dragon-demo 文件夹一起复制到其他电脑，不要只复制 bat。
  pause
  exit /b 1
)

rem ---- 方案一：Python（仅用标准库） ----
where py >nul 2>nul
if not errorlevel 1 (
  py -3 server.py
  if not errorlevel 1 goto :done
  py server.py
  if not errorlevel 1 goto :done
)
where python >nul 2>nul
if not errorlevel 1 (
  python server.py
  if not errorlevel 1 goto :done
)
where python3 >nul 2>nul
if not errorlevel 1 (
  python3 server.py
  if not errorlevel 1 goto :done
)

rem ---- 方案二：没有 Python 时用 Windows 自带的 PowerShell ----
echo 未检测到可用的 Python，改用 Windows PowerShell 启动本地服务器...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
if errorlevel 1 (
  echo 启动失败：请确认系统为 Windows 10/11 并自带 PowerShell，或安装 Python 3.7+ 后再运行。
  pause
)

:done
endlocal
exit /b 0
