@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "NODE_OPTIONS=--use-system-ca"

where node >nul 2>&1
if errorlevel 1 (
  echo 找不到 Node.js。請先安裝 Node.js LTS，再雙擊這個檔。
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo 第一次使用，正在安裝套件...
  call npm install
  if errorlevel 1 (
    echo 安裝失敗。
    pause
    exit /b 1
  )
)

powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3847/ -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  start "" http://127.0.0.1:3847
  echo 工作台已在運行，已打開瀏覽器。
  exit /b 0
)

if not exist ".next\BUILD_ID" (
  echo 尚未建置，正在執行 npm run build ...
  call npm run build
  if errorlevel 1 (
    echo 建置失敗。
    pause
    exit /b 1
  )
)

start "physiodoc" /D "%~dp0" cmd /c "set NODE_OPTIONS=--use-system-ca&& npm run start"
powershell -NoProfile -Command "for ($i=0; $i -lt 90; $i++) { try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3847/ -TimeoutSec 2 | Out-Null; exit 0 } catch { Start-Sleep -Seconds 1 } }; exit 1"
if errorlevel 1 (
  echo 伺服器未能在時限內啟動。請看 physiodoc 視窗的訊息。
  pause
  exit /b 1
)
start "" http://127.0.0.1:3847
echo 已打開 http://127.0.0.1:3847 。關掉標題為 physiodoc 的視窗就會停止。
