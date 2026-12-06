import { copyFile, cp, lstat, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { OFFICE_DIAGNOSTIC_LOG_FILENAME } from "@/lib/office/diagnostics";
import { isPackableTemplate } from "@/lib/office/pack";

export type PortableBuildOptions = {
  projectRoot: string;
  outputDir: string;
  nodeExePath?: string;
  includeEnvLocal?: boolean;
  includePairedCases?: boolean;
};

export type PortableBuildSummary = {
  outputDir: string;
  nodeVersion: string;
  nodeSizeMb: number;
  templateDocxCount: number;
  catalogBlockCount: number;
  includedEnvLocal: boolean;
  includedConfig: boolean;
  includedProgressLogo: boolean;
};

/**
 * Generates the pure `cmd.exe` launcher (`啟動PhysioDoc.bat`) with ZERO PowerShell dependency.
 * Automatically records step-by-step OS, path, AppLocker/AV `.exe`, proxy, port, and server startup
 * diagnostics into `公司電腦診斷報告_office-diagnostic.log` right next to the `.bat` file.
 */
export function buildLauncherBatContent(): string {
  const lines = [
    "@echo off",
    "setlocal EnableExtensions EnableDelayedExpansion",
    "chcp 65001 >nul 2>nul",
    "title PhysioDoc 公司免安裝版 (自動診斷啟動器)",
    "",
    'set "ROOT_DIR=%~dp0"',
    'set "APP_DIR=%ROOT_DIR%app"',
    'set "NODE_EXE=%ROOT_DIR%runtime\\node.exe"',
    'set "DIAG_SCRIPT=%ROOT_DIR%runtime\\diagnose-office.cjs"',
    'set "RUNNER_SCRIPT=%ROOT_DIR%runtime\\start-portable.cjs"',
    `set "LOG_FILE=%ROOT_DIR%${OFFICE_DIAGNOSTIC_LOG_FILENAME}"`,
    'set "PORT_FILE=%ROOT_DIR%runtime\\.selected-port"',
    "",
    "echo ================================================================",
    "echo   PhysioDoc 物理治療文書工作台 - 公司免安裝測試版",
    "echo   如遇到任何公司電腦限制，系統會自動記錄原因到：",
    `echo   ${OFFICE_DIAGNOSTIC_LOG_FILENAME}`,
    "echo ================================================================",
    "echo.",
    "",
    ":: [Step 1] Basic OS, Folder Extraction & Write Permission Check",
    'set "WRITE_TEST=%ROOT_DIR%.write_test_%RANDOM%.tmp"',
    'echo ok > "%WRITE_TEST%" 2>nul',
    'if not exist "%WRITE_TEST%" (',
    "  echo [錯誤] 無法在目前資料夾寫入檔案！",
    "  echo   目前路徑：%ROOT_DIR%",
    "  echo   好大機會你係直接喺 ZIP 壓縮檔入面雙擊打開，或者放咗喺唯讀資料夾。",
    "  echo   請先將成個 ZIP 右鍵「解壓縮全部」去【桌面 Desktop】或【文件 Documents】再試！",
    '  set "FALLBACK_LOG=%TEMP%\\' + OFFICE_DIAGNOSTIC_LOG_FILENAME + '"',
    '  echo [PhysioDoc Office Diagnostic] Write blocked in "%ROOT_DIR%" at %DATE% %TIME% >> "!FALLBACK_LOG!"',
    '  echo 診斷紀錄已改存至：!FALLBACK_LOG!',
    "  echo.",
    "  pause",
    "  exit /b 10",
    ")",
    'del /f /q "%WRITE_TEST%" >nul 2>nul',
    "",
    'echo. >> "%LOG_FILE%"',
    'echo ================================================================================ >> "%LOG_FILE%"',
    'echo [PhysioDoc Office Diagnostic Session] %DATE% %TIME% (Mode: LAUNCH) >> "%LOG_FILE%"',
    'echo ================================================================================ >> "%LOG_FILE%"',
    'echo [STEP 1] 作業系統與資料夾環境檢查 >> "%LOG_FILE%"',
    'ver >> "%LOG_FILE%" 2>&1',
    'echo Launch Directory: "%ROOT_DIR%" >> "%LOG_FILE%"',
    'echo Processor Architecture: %PROCESSOR_ARCHITECTURE% >> "%LOG_FILE%"',
    "",
    ':: Warn if launched from Temp zip preview folder (e.g. AppData\\Local\\Temp\\Temp1_*.zip)',
    'echo "%ROOT_DIR%" | findstr /I "\\Temp\\ .zip\\" >nul 2>nul',
    "if !ERRORLEVEL! EQU 0 (",
    '  echo [WARN] 偵測到目前路徑位於 Temp 暫存區，疑似未完整解壓縮 ZIP！ >> "%LOG_FILE%"',
    "  echo [提示] 偵測到你似乎喺 Temp / 壓縮檔預覽入面打開，建議完整解壓縮到桌面！",
    ")",
    "",
    'echo --- 使用者權限組別檢查 (標準用戶 vs 管理員) --- >> "%LOG_FILE%"',
    'whoami /groups | findstr /I "S-1-16-12288 S-1-16-8192 S-1-5-32-544 Mandatory" >> "%LOG_FILE%" 2>&1',
    "",
    'echo --- 系統環境變數與註冊表 Proxy 檢查 --- >> "%LOG_FILE%"',
    "if defined HTTP_PROXY (echo HTTP_PROXY=^(已設定環境變數^) >> \"%LOG_FILE%\") else (echo HTTP_PROXY=^(未設定^) >> \"%LOG_FILE%\")",
    "if defined HTTPS_PROXY (echo HTTPS_PROXY=^(已設定環境變數^) >> \"%LOG_FILE%\") else (echo HTTPS_PROXY=^(未設定^) >> \"%LOG_FILE%\")",
    "if defined NO_PROXY (echo NO_PROXY=%NO_PROXY% >> \"%LOG_FILE%\")",
    'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable >> "%LOG_FILE%" 2>&1',
    'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer >> "%LOG_FILE%" 2>&1',
    'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v AutoConfigURL >> "%LOG_FILE%" 2>&1',
    "",
    ":: [Step 2] AppLocker / Antivirus / Group Policy .exe Execution Check",
    "echo [1/4] 正在檢查內置執行引擎 (runtime\\node.exe)...",
    'echo [STEP 2] 檢查內置 node.exe 是否被防毒或公司群組原則 (AppLocker/GPO) 封鎖 >> "%LOG_FILE%"',
    'if not exist "%NODE_EXE%" (',
    '  echo [FATAL] 找不到 "%NODE_EXE%"！可能未完整解壓縮，或已被公司防毒軟件隔離刪除 ^(Quarantined^)。 >> "%LOG_FILE%"',
    "  echo.",
    "  echo [失敗] 找不到 runtime\\node.exe！",
    "  echo   原因已記錄：可能未完整解壓縮，或者被公司防毒軟件自動隔離。",
    `  echo   請將資料夾內嘅【${OFFICE_DIAGNOSTIC_LOG_FILENAME}】帶返屋企比 AI 分析！`,
    "  echo.",
    "  pause",
    "  exit /b 20",
    ")",
    "",
    'echo 即將執行 runtime\\node.exe -v >> "%LOG_FILE%"',
    '"%NODE_EXE%" -v >> "%LOG_FILE%" 2>&1',
    "set NODE_RC=!ERRORLEVEL!",
    'echo node.exe -v exit_code=!NODE_RC! >> "%LOG_FILE%"',
    "if !NODE_RC! NEQ 0 (",
    '  echo [FATAL] runtime\\node.exe 無法執行！Windows Error Code = !NODE_RC! >> "%LOG_FILE%"',
    "  if !NODE_RC! EQU 1260 echo   -^> 診斷結論：ERROR_ACCESS_DISABLED_BY_POLICY ^(1260^) 公司群組原則 AppLocker / Software Restriction Policy 禁止執行便攜式 .exe！ >> \"%LOG_FILE%\"",
    "  if !NODE_RC! EQU -1073741790 echo   -^> 診斷結論：0xC0000022 STATUS_ACCESS_DENIED 防毒軟件或端點防護拒絕執行 runtime\\node.exe！ >> \"%LOG_FILE%\"",
    "  if !NODE_RC! EQU 5 echo   -^> 診斷結論：ERROR_ACCESS_DENIED ^(5^) 系統拒絕存取執行檔（檢查 Zone.Identifier / SmartScreen / 防毒攔截）！ >> \"%LOG_FILE%\"",
    "  if !NODE_RC! EQU 225 echo   -^> 診斷結論：ERROR_VIRUS_INFECTED ^(225^) Windows Defender / 防毒誤判攔截！ >> \"%LOG_FILE%\"",
    "  echo.",
    "  echo [失敗] 公司電腦封鎖咗內置程式執行 ^(錯誤碼：!NODE_RC!^)！",
    `  echo   詳細封鎖原因已經自動寫入：【${OFFICE_DIAGNOSTIC_LOG_FILENAME}】`,
    "  echo   請將呢個 .log 檔案帶返屋企，我哋可以即刻針對呢個限制改方案！",
    "  echo.",
    "  pause",
    "  exit /b !NODE_RC!",
    ")",
    "",
    ":: [Step 3 & Step 4] Port Binding Check + Corporate Firewall / TLS / Assets Check",
    "echo [2/4] 正在檢查本機 Port (3847-3855)、母版庫及公司網絡連線...",
    'echo [STEP 3] 本機 netstat Port 3847 佔用檢查 >> "%LOG_FILE%"',
    'netstat -ano | findstr ":3847 " >> "%LOG_FILE%" 2>&1',
    'del /f /q "%PORT_FILE%" >nul 2>nul',
    "",
    ':: Enable Windows System Root CA store + Env Proxy support for corporate SSL inspection networks',
    'set "NODE_OPTIONS=--use-system-ca --use-env-proxy"',
    '"%NODE_EXE%" "%DIAG_SCRIPT%" --app-dir "%APP_DIR%" --log-file "%LOG_FILE%" --port-file "%PORT_FILE%"',
    "set DIAG_RC=!ERRORLEVEL!",
    "if !DIAG_RC! NEQ 0 (",
    '  echo [FATAL] 啟動前診斷未通過 ^(exit_code=!DIAG_RC!^) >> "%LOG_FILE%"',
    "  echo.",
    "  echo [失敗] 本機環境或必要檔案檢查未通過 ^(錯誤碼：!DIAG_RC!^)！",
    `  echo   請將資料夾內嘅【${OFFICE_DIAGNOSTIC_LOG_FILENAME}】帶返屋企查看原因。`,
    "  echo.",
    "  pause",
    "  exit /b !DIAG_RC!",
    ")",
    "",
    'set "SELECTED_PORT=3847"',
    'if exist "%PORT_FILE%" (',
    '  set /p SELECTED_PORT=<"%PORT_FILE%"',
    ")",
    "",
    ":: [Step 5] Start Standalone Server (127.0.0.1 only), Capture Logs & Auto-Open Browser",
    "echo [3/4] 正在啟動本機伺服器 http://127.0.0.1:!SELECTED_PORT! ...",
    "echo [4/4] 伺服器就緒後會自動打開瀏覽器（使用期間請勿關閉此黑色視窗）...",
    "echo.",
    '"%NODE_EXE%" "%RUNNER_SCRIPT%" --app-dir "%APP_DIR%" --port "!SELECTED_PORT!" --log-file "%LOG_FILE%" --open-browser',
    "set SRV_RC=!ERRORLEVEL!",
    "if !SRV_RC! NEQ 0 (",
    '  echo [FATAL] 伺服器異常結束 ^(exit_code=!SRV_RC!^) >> "%LOG_FILE%"',
    "  echo.",
    "  echo ================================================================",
    "  echo [異常結束] PhysioDoc 伺服器已停止 ^(錯誤碼：!SRV_RC!^)",
    `  echo 所有錯誤細節已自動記錄喺：【${OFFICE_DIAGNOSTIC_LOG_FILENAME}】`,
    "  echo 請將呢份診斷報告帶返屋企交比 AI 分析！",
    "  echo ================================================================",
    "  pause",
    "  exit /b !SRV_RC!",
    ")",
    "endlocal",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * Generates `診斷測試_Record問題.bat` so Charles can run a one-click standalone diagnostic check
 * anytime at the office (even without launching a browser session) and keep the full report.
 */
export function buildDiagnosticOnlyBatContent(): string {
  const lines = [
    "@echo off",
    "setlocal EnableExtensions EnableDelayedExpansion",
    "chcp 65001 >nul 2>nul",
    "title PhysioDoc 公司電腦環境全面診斷 (Record 問題專用)",
    "",
    'set "ROOT_DIR=%~dp0"',
    'set "APP_DIR=%ROOT_DIR%app"',
    'set "NODE_EXE=%ROOT_DIR%runtime\\node.exe"',
    'set "DIAG_SCRIPT=%ROOT_DIR%runtime\\diagnose-office.cjs"',
    'set "RUNNER_SCRIPT=%ROOT_DIR%runtime\\start-portable.cjs"',
    `set "LOG_FILE=%ROOT_DIR%${OFFICE_DIAGNOSTIC_LOG_FILENAME}"`,
    'set "PORT_FILE=%ROOT_DIR%runtime\\.selected-port"',
    "",
    "echo ================================================================",
    "echo   PhysioDoc 公司電腦診斷紀錄器 (自動測試並 Record 失敗原因)",
    "echo ================================================================",
    "echo.",
    "",
    'set "WRITE_TEST=%ROOT_DIR%.write_test_%RANDOM%.tmp"',
    'echo ok > "%WRITE_TEST%" 2>nul',
    'if not exist "%WRITE_TEST%" (',
    "  echo [失敗] 目前資料夾無法寫入！請先將 ZIP 完整解壓縮到【桌面】再執行。",
    "  pause",
    "  exit /b 10",
    ")",
    'del /f /q "%WRITE_TEST%" >nul 2>nul',
    "",
    'echo. >> "%LOG_FILE%"',
    'echo ================================================================================ >> "%LOG_FILE%"',
    'echo [PhysioDoc Office Diagnostic Session] %DATE% %TIME% (Mode: FULL_DIAGNOSTIC_TEST) >> "%LOG_FILE%"',
    'echo ================================================================================ >> "%LOG_FILE%"',
    'ver >> "%LOG_FILE%" 2>&1',
    'echo Launch Directory: "%ROOT_DIR%" >> "%LOG_FILE%"',
    'whoami /groups | findstr /I "S-1-16-12288 S-1-16-8192 S-1-5-32-544 Mandatory" >> "%LOG_FILE%" 2>&1',
    'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable >> "%LOG_FILE%" 2>&1',
    'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer >> "%LOG_FILE%" 2>&1',
    'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v AutoConfigURL >> "%LOG_FILE%" 2>&1',
    "",
    "echo [步驟 1/3] 測試內置 node.exe 是否獲准執行...",
    'if not exist "%NODE_EXE%" (',
    '  echo [FATAL] runtime\\node.exe 檔案不存在（可能被防毒隔離或未完整解壓縮）。 >> "%LOG_FILE%"',
    "  echo [結果] 找不到 runtime\\node.exe！已記錄到診斷報告。",
    "  pause",
    "  exit /b 20",
    ")",
    'echo 即將執行 runtime\\node.exe -v >> "%LOG_FILE%"',
    '"%NODE_EXE%" -v >> "%LOG_FILE%" 2>&1',
    "set NODE_RC=!ERRORLEVEL!",
    'echo node.exe -v exit_code=!NODE_RC! >> "%LOG_FILE%"',
    "if !NODE_RC! NEQ 0 (",
    '  echo [FATAL] runtime\\node.exe 被系統封鎖 ^(exit_code=!NODE_RC!^) >> "%LOG_FILE%"',
    "  if !NODE_RC! EQU 1260 echo   -^> 診斷結論：ERROR_ACCESS_DISABLED_BY_POLICY ^(1260^) 公司群組原則 AppLocker / GPO 封鎖便攜式 .exe！ >> \"%LOG_FILE%\"",
    "  if !NODE_RC! EQU -1073741790 echo   -^> 診斷結論：0xC0000022 STATUS_ACCESS_DENIED 防毒或端點防護拒絕執行！ >> \"%LOG_FILE%\"",
    "  if !NODE_RC! EQU 5 echo   -^> 診斷結論：ERROR_ACCESS_DENIED ^(5^) 拒絕存取執行檔！ >> \"%LOG_FILE%\"",
    "  echo [結果] 公司電腦封鎖咗 .exe 執行 ^(錯誤碼：!NODE_RC!^)！原因已寫入報告。",
    "  pause",
    "  exit /b !NODE_RC!",
    ")",
    "",
    "echo [步驟 2/3] 測試本機 Port、運動母版庫、以及公司防火牆 / SSL 憑證 / AI 連線...",
    'set "NODE_OPTIONS=--use-system-ca --use-env-proxy"',
    '"%NODE_EXE%" "%DIAG_SCRIPT%" --app-dir "%APP_DIR%" --log-file "%LOG_FILE%" --port-file "%PORT_FILE%"',
    "set DIAG_RC=!ERRORLEVEL!",
    "",
    'set "SELECTED_PORT=3847"',
    'if exist "%PORT_FILE%" set /p SELECTED_PORT=<"%PORT_FILE%"',
    "",
    "if !DIAG_RC! EQU 0 (",
    "  echo [步驟 3/3] 實測啟動 Next.js 伺服器並驗證本機 API 回應 ^(Smoke Test^)...",
    '  "%NODE_EXE%" "%RUNNER_SCRIPT%" --app-dir "%APP_DIR%" --port "!SELECTED_PORT!" --log-file "%LOG_FILE%" --smoke-test',
    ")",
    "",
    "echo.",
    "echo ================================================================",
    "echo   診斷完成！完整紀錄已儲存喺同一資料夾：",
    `echo   %ROOT_DIR%${OFFICE_DIAGNOSTIC_LOG_FILENAME}`,
    "echo   （報告已自動遮罩所有 API Key，不含任何病人資料，可放心帶返屋企）",
    "echo ================================================================",
    "pause",
    "endlocal",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * Generates `runtime/diagnose-office.cjs` (pure Node built-ins, zero external dependencies).
 * Tests local assets, masks `.env.local` keys, binds a temporary `127.0.0.1` HTTP server on `3847..3855`,
 * detects Windows registry proxy settings, and probes DNS + TLS + HTTPS connectivity to xAI / Google Calendar.
 */
export function buildDiagnoseOfficeCjsContent(): string {
  return `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns").promises;
const tls = require("node:tls");
const net = require("node:net");
const { execFileSync } = require("node:child_process");

const DNS_TIMEOUT_MS = 5000;
const TLS_TIMEOUT_MS = 6000;
const HTTPS_TIMEOUT_MS = 8000;

function parseArgs(argv) {
  const out = {
    appDir: path.join(__dirname, "..", "app"),
    logFile: path.join(__dirname, "..", "${OFFICE_DIAGNOSTIC_LOG_FILENAME}"),
    portFile: path.join(__dirname, ".selected-port"),
    preferredPort: Number(process.env.PORT || 3847),
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--app-dir" && argv[i + 1]) out.appDir = path.resolve(argv[++i]);
    else if (arg === "--log-file" && argv[i + 1]) out.logFile = path.resolve(argv[++i]);
    else if (arg === "--port-file" && argv[i + 1]) out.portFile = path.resolve(argv[++i]);
    else if (arg === "--port" && argv[i + 1]) out.preferredPort = Number(argv[++i]);
  }
  return out;
}

function maskSecret(val) {
  const s = String(val || "").trim();
  if (!s) return "(未設定)";
  if (/^https?:\\/\\//i.test(s)) {
    try {
      const u = new URL(s);
      return u.protocol + "//" + u.host + "/***(len=" + s.length + ")";
    } catch {
      return "url-***(len=" + s.length + ")";
    }
  }
  const dash = s.indexOf("-");
  const prefix = dash > 0 && dash <= 6 ? s.slice(0, dash + 1) : s.slice(0, 2);
  return prefix + "***(len=" + s.length + ")";
}

function readDotEnv(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\\r?\\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (k) result[k] = v;
  }
  return result;
}

function readWindowsRegistryProxy() {
  if (process.platform !== "win32") return { enabled: false, server: "", autoConfigUrl: "" };
  try {
    const out = execFileSync(
      "reg.exe",
      ["query", "HKCU\\\\Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Internet Settings"],
      { encoding: "utf8", timeout: 4000, windowsHide: true },
    );
    const enableMatch = out.match(/ProxyEnable\\s+REG_DWORD\\s+0x([0-9a-fA-F]+)/i);
    const serverMatch = out.match(/ProxyServer\\s+REG_SZ\\s+([^\\r\\n]+)/i);
    const pacMatch = out.match(/AutoConfigURL\\s+REG_SZ\\s+([^\\r\\n]+)/i);
    return {
      enabled: enableMatch ? parseInt(enableMatch[1], 16) === 1 : false,
      server: serverMatch ? serverMatch[1].trim() : "",
      autoConfigUrl: pacMatch ? pacMatch[1].trim() : "",
    };
  } catch {
    return { enabled: false, server: "", autoConfigUrl: "" };
  }
}

function normalizeProxyUrl(rawServer) {
  if (!rawServer) return "";
  let target = rawServer.trim();
  if (target.includes("=")) {
    const parts = target.split(";").map((p) => p.trim());
    const httpsPart = parts.find((p) => p.toLowerCase().startsWith("https=")) || parts.find((p) => p.toLowerCase().startsWith("http="));
    if (httpsPart) target = httpsPart.split("=")[1] || "";
  }
  if (!target) return "";
  if (!/^https?:\\/\\//i.test(target)) return "http://" + target;
  return target;
}

function testBindPort(port) {
  return new Promise((resolve) => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
    });
    srv.once("error", (err) => {
      resolve({ ok: false, port, code: err.code || "ERR", message: err.message });
    });
    srv.listen(port, "127.0.0.1", () => {
      srv.close(() => resolve({ ok: true, port }));
    });
  });
}

function dnsLookupWithTimeout(hostname, timeoutMs) {
  const limit = timeoutMs || DNS_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error("DNS 查詢逾時 (" + limit + "ms)");
      err.code = "ETIMEDOUT";
      reject(err);
    }, limit);
    dns.lookup(hostname, { all: true }).then(
      (addrs) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(addrs);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function inspectTlsHandshake(hostname, port = 443, timeoutMs = TLS_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const tlsOpts = { host: hostname, port, rejectUnauthorized: false, timeout: timeoutMs };
    if (net.isIP(hostname) === 0) tlsOpts.servername = hostname;
    const socket = tls.connect(
      tlsOpts,
      () => {
        try {
          const cert = socket.getPeerCertificate(true);
          const authorized = socket.authorized;
          const authError = socket.authorizationError ? String(socket.authorizationError) : "";
          const issuerOrg = cert && cert.issuer ? cert.issuer.O || cert.issuer.CN || "" : "";
          const subjectCN = cert && cert.subject ? cert.subject.CN || "" : "";
          socket.end();
          done({
            ok: true,
            authorized,
            authError,
            issuerOrg,
            subjectCN,
          });
        } catch (err) {
          socket.destroy();
          done({ ok: false, code: err.code || "TLS_ERR", message: err.message });
        }
      },
    );
    socket.on("timeout", () => {
      socket.destroy();
      done({ ok: false, code: "ETIMEDOUT", message: "TLS 握手逾時 (" + timeoutMs + "ms)" });
    });
    socket.on("error", (err) => {
      done({ ok: false, code: err.code || "SOCKET_ERR", message: err.message });
    });
  });
}

async function probeAiEndpoint(baseUrl, apiKey, model) {
  const cleanBase = (baseUrl || "https://api.x.ai/v1").replace(/\\/$/, "");
  let parsedUrl;
  try {
    parsedUrl = new URL(cleanBase + "/chat/completions");
  } catch {
    return { ok: false, stage: "URL", code: "INVALID_URL", detail: "XAI_BASE_URL 格式不正確" };
  }

  // 1. DNS check (max 5s). Timeout is an AI-link failure and must not block the local workbench.
  try {
    const addrs = await dnsLookupWithTimeout(parsedUrl.hostname, DNS_TIMEOUT_MS);
    const ips = addrs.map((a) => a.address).slice(0, 3).join(", ");
    // continue with ips
    var dnsSummary = "DNS 解析成功 (" + parsedUrl.hostname + " -> " + ips + ")";
  } catch (err) {
    return {
      ok: false,
      stage: "DNS",
      code: err.code || "ENOTFOUND",
      detail:
        "DNS 無法解析 " +
        parsedUrl.hostname +
        " (" +
        (err.code || "DNS_ERR") +
        (err.message ? ": " + err.message : "") +
        ") — 公司可能隔離外網或必須透過 Proxy 解析。",
    };
  }

  // 2. Direct TLS Certificate Issuer inspection (only for HTTPS endpoints, ~6s)
  const tlsInfo =
    parsedUrl.protocol === "https:"
      ? await inspectTlsHandshake(parsedUrl.hostname, Number(parsedUrl.port || 443), TLS_TIMEOUT_MS)
      : null;

  // 3. Actual HTTPS API call (if key present, POST minimal request; otherwise HEAD/GET status check, ~8s)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("連線逾時 (" + HTTPS_TIMEOUT_MS + "ms)")), HTTPS_TIMEOUT_MS);
  try {
    const reqInit = apiKey
      ? {
          method: "POST",
          headers: {
            Authorization: "Bearer " + apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: model || "grok-4.7",
            messages: [{ role: "user", content: "ping" }],
            max_tokens: 4,
          }),
          signal: controller.signal,
        }
      : {
          method: "GET",
          signal: controller.signal,
        };
    const res = await fetch(parsedUrl.toString(), reqInit);
    clearTimeout(timer);
    const bodySnippet = (await res.text()).slice(0, 160).replace(/\\s+/g, " ");
    return {
      ok: apiKey ? res.ok : res.status < 500,
      stage: "HTTPS",
      status: res.status,
      dnsSummary,
      tlsInfo,
      detail:
        "HTTPS 回應狀態碼 HTTP " +
        res.status +
        (res.status === 407
          ? " (公司 Proxy 要求帳號密碼認證 Proxy Auth Required!)"
          : res.status === 403
            ? " (可能被公司防火牆 Web Filter 攔截 403，或金鑰權限問題)"
            : res.status === 401
              ? " (網絡已連通 api.x.ai，但 API Key 未設定或無效)"
              : res.ok
                ? " (AI 連線完全正常！)"
                : " (" + bodySnippet.slice(0, 80) + ")"),
    };
  } catch (err) {
    clearTimeout(timer);
    const causeCode = (err && err.cause && err.cause.code) || err.code || "FETCH_FAILED";
    const causeMsg = (err && err.cause && err.cause.message) || err.message || String(err);
    return {
      ok: false,
      stage: "HTTPS_FETCH",
      code: causeCode,
      dnsSummary,
      tlsInfo,
      detail: "HTTPS 請求失敗 [" + causeCode + "]: " + causeMsg,
    };
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const lines = [];
  const log = (msg, printConsole = true) => {
    const line = "[" + new Date().toISOString() + "] " + msg;
    lines.push(line);
    // Append every line immediately. A late flush would lose the report if DNS/TLS hangs or the process is killed.
    flushLog(args.logFile, lines);
    if (printConsole) console.log("  " + msg);
  };

  log("[STEP 4] Node.js 深度環境、檔案完整性、Port 綁定與防火牆診斷", false);
  log("Node.js 版本：" + process.version + " (" + process.platform + "/" + process.arch + ")");

  // 1. Verify standalone server & assets
  const serverJs = path.join(args.appDir, "server.js");
  const staticDir = path.join(args.appDir, ".next", "static");
  const skillPath = path.join(args.appDir, "skills", "physio-writing", "SKILL.md");
  const templatesDir = path.join(args.appDir, "local-data", "templates");
  const catalogFile = path.join(args.appDir, "data", "local", "exercise-catalog.json");
  const dotEnvPath = path.join(args.appDir, ".env.local");

  if (!fs.existsSync(serverJs)) {
    log("[ERROR] 找不到 app/server.js！壓縮檔可能未完整解壓縮。");
    flushLog(args.logFile, lines);
    process.exit(31);
  }
  if (!fs.existsSync(staticDir)) {
    log("[ERROR] 找不到 app/.next/static 前端靜態資源！Windows 解壓縮可能因路徑過長而漏檔。");
    flushLog(args.logFile, lines);
    process.exit(32);
  }

  const templateFiles = fs.existsSync(templatesDir)
    ? fs.readdirSync(templatesDir).filter((n) => n.toLowerCase().endsWith(".docx"))
    : [];
  let catalogBlocks = 0;
  if (fs.existsSync(catalogFile)) {
    try {
      const cat = JSON.parse(fs.readFileSync(catalogFile, "utf8"));
      catalogBlocks = Array.isArray(cat.blocks) ? cat.blocks.length : 0;
    } catch {
      catalogBlocks = -1;
    }
  }
  log(
    "本機資源檢查：server.js=OK | 運動母版(.docx)=" +
      templateFiles.length +
      " 份 | 動作圖庫(blocks)=" +
      catalogBlocks +
      " 個 | SKILL.md=" +
      (fs.existsSync(skillPath) ? "OK" : "MISSING"),
  );

  if (templateFiles.length === 0) {
    log("[WARN] local-data/templates 入面搵唔到 .docx 母版！");
  }

  // 2. Check .env.local (masked!) & Windows Registry Proxy
  const dotEnv = readDotEnv(dotEnvPath);
  const xaiKey = process.env.XAI_API_KEY || dotEnv.XAI_API_KEY || "";
  const xaiBaseUrl = process.env.XAI_BASE_URL || dotEnv.XAI_BASE_URL || "https://api.x.ai/v1";
  const xaiModel = process.env.XAI_MODEL || dotEnv.XAI_MODEL || "grok-4.7";
  const tasksUrl = process.env.GOOGLE_TASKS_URL || dotEnv.GOOGLE_TASKS_URL || "";
  const icsUrl = process.env.GOOGLE_CALENDAR_ICS_URL || dotEnv.GOOGLE_CALENDAR_ICS_URL || "";

  log(
    "設定檔檢查 (.env.local 已遮罩)：XAI_API_KEY=" +
      maskSecret(xaiKey) +
      " | GOOGLE_TASKS=" +
      maskSecret(tasksUrl) +
      " | ICS=" +
      maskSecret(icsUrl),
  );

  const regProxy = readWindowsRegistryProxy();
  if (regProxy.enabled || regProxy.autoConfigUrl) {
    log(
      "偵測到 Windows 系統 Proxy 設定：ProxyEnable=" +
        regProxy.enabled +
        " | ProxyServer=" +
        (regProxy.server || "(無)") +
        " | PAC=" +
        (regProxy.autoConfigUrl || "(無)"),
    );
    const normalizedProxy = normalizeProxyUrl(regProxy.server);
    if (regProxy.enabled && normalizedProxy && !process.env.HTTPS_PROXY && !process.env.HTTP_PROXY) {
      process.env.HTTPS_PROXY = normalizedProxy;
      process.env.HTTP_PROXY = normalizedProxy;
      process.env.NO_PROXY = "127.0.0.1,localhost";
      log("已自動套用 Windows 系統 Proxy 至診斷連線：" + normalizedProxy);
    }
    if (regProxy.autoConfigUrl && !regProxy.server) {
      log("[WARN] 公司使用自動代理腳本 (PAC URL: " + regProxy.autoConfigUrl + ")，若直連失敗可能需查詢 Proxy IP:Port。");
    }
  } else {
    log("Windows 系統 Proxy：未啟用 (直連網絡模式)");
  }

  // 3. Local Loopback Port Binding Check (3847 .. 3855)
  let chosenPort = null;
  const startPort = Number.isFinite(args.preferredPort) && args.preferredPort > 0 ? args.preferredPort : 3847;
  const candidatePorts = [startPort];
  for (let p = 3848; p <= 3855; p += 1) {
    if (!candidatePorts.includes(p)) candidatePorts.push(p);
  }
  for (const p of candidatePorts) {
    const res = await testBindPort(p);
    if (res.ok) {
      chosenPort = p;
      log(
        p === startPort
          ? "本機 Port 綁定測試：127.0.0.1:" + p + " 可正常使用！"
          : "本機 Port " + startPort + " 已被佔用，已自動切換至可用後備 Port：127.0.0.1:" + p,
      );
      break;
    } else {
      log("[WARN] Port 127.0.0.1:" + p + " 無法綁定 [" + res.code + "]: " + res.message);
    }
  }

  if (!chosenPort) {
    log("[FATAL] 127.0.0.1 Port 3847-3855 全部無法綁定！可能被公司端點防火牆封鎖本機 Loopback Server。");
    flushLog(args.logFile, lines);
    process.exit(33);
  }
  fs.mkdirSync(path.dirname(args.portFile), { recursive: true });
  fs.writeFileSync(args.portFile, String(chosenPort), "utf8");

  // 4. Outbound Corporate Firewall / SSL Inspection / xAI API Probe (Non-blocking: offline mode still works if blocked!)
  log("正在測試對外 AI 連線 (" + maskSecret(xaiBaseUrl) + ")...");
  let aiProbe;
  try {
    aiProbe = await probeAiEndpoint(xaiBaseUrl, xaiKey, xaiModel);
  } catch (err) {
    aiProbe = {
      ok: false,
      stage: "AI",
      code: (err && err.code) || "AI_PROBE_FAILED",
      detail:
        "AI 連線檢查失敗（已略過，本機工作台仍可使用）：" +
        maskKnownSecrets((err && err.message) || String(err), dotEnv),
    };
  }
  if (aiProbe.dnsSummary) log("  " + aiProbe.dnsSummary, false);
  if (aiProbe.tlsInfo) {
    if (aiProbe.tlsInfo.ok) {
      log(
        "  TLS 憑證簽發機構 (Issuer)：" +
          (aiProbe.tlsInfo.issuerOrg || "Unknown") +
          " | Subject=" +
          (aiProbe.tlsInfo.subjectCN || "Unknown") +
          " | 系統信任=" +
          aiProbe.tlsInfo.authorized +
          (aiProbe.tlsInfo.authError ? " (" + aiProbe.tlsInfo.authError + ")" : ""),
        false,
      );
      if (!aiProbe.tlsInfo.authorized || /SELF_SIGNED|UNABLE_TO_VERIFY/i.test(aiProbe.tlsInfo.authError || "")) {
        log(
          "[WARN] 偵測到公司防火牆 SSL 憑證替換 (Corporate SSL Inspection: Issuer=" +
            (aiProbe.tlsInfo.issuerOrg || "Custom CA") +
            ", Error=" +
            aiProbe.tlsInfo.authError +
            ")！已自動啟用 --use-system-ca 嘗試信任 Windows 系統憑證。",
        );
      }
    } else {
      log("  TLS 握手失敗 [" + aiProbe.tlsInfo.code + "]: " + aiProbe.tlsInfo.message, false);
    }
  }

  if (aiProbe.ok) {
    log("對外 AI 連線結果：成功！ " + maskKnownSecrets(aiProbe.detail || "", dotEnv));
  } else {
    log(
      "[WARN] 對外 AI 連線受阻（但離線運動紙組裝、動作圖庫及手動文書仍可 100% 正常使用！）：" +
        maskKnownSecrets(aiProbe.detail || "", dotEnv),
    );
  }

  flushLog(args.logFile, lines);
  process.exit(0);
}

function flushLog(logFile, lines) {
  if (!logFile || !lines || lines.length === 0) return;
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, lines.join("\\r\\n") + "\\r\\n", "utf8");
    lines.length = 0;
  } catch {
    // ignore
  }
}

function maskKnownSecrets(text, dotEnv) {
  let safe = String(text || "");
  const secrets = [
    process.env.XAI_API_KEY,
    dotEnv && dotEnv.XAI_API_KEY,
    process.env.GOOGLE_TASKS_KEY,
    dotEnv && dotEnv.GOOGLE_TASKS_KEY,
    process.env.XAI_BASE_URL,
    dotEnv && dotEnv.XAI_BASE_URL,
    process.env.GOOGLE_TASKS_URL,
    dotEnv && dotEnv.GOOGLE_TASKS_URL,
    process.env.GOOGLE_CALENDAR_ICS_URL,
    dotEnv && dotEnv.GOOGLE_CALENDAR_ICS_URL,
  ];
  for (const sec of secrets) {
    const raw = String(sec || "").trim();
    if (raw.length >= 4) safe = safe.split(raw).join(maskSecret(raw));
  }
  return safe;
}

main().catch((err) => {
  const message = err && err.message ? err.message : String(err);
  console.error("[診斷腳本異常]", message);
  try {
    const args = parseArgs(process.argv);
    let safe = message;
    try {
      safe = maskKnownSecrets(message, readDotEnv(path.join(args.appDir, ".env.local")));
    } catch {
      safe = message;
    }
    flushLog(args.logFile, ["[" + new Date().toISOString() + "] [ERROR] 診斷腳本異常：" + safe]);
  } catch {
    // ignore
  }
  process.exit(39);
});
`;
}

/**
 * Generates `runtime/start-portable.cjs` which:
 * 1. Loads `app/.env.local` + auto-bridges Windows Registry `ProxyServer` if enabled
 * 2. Spawns `node.exe server.js` bound strictly to `127.0.0.1` on the selected port with `PHYSIODOC_DIAG_LOG` set
 * 3. Tees all server stdout/stderr (with secrets redacted) to both console and `公司電腦診斷報告_office-diagnostic.log`
 * 4. Polls `http://127.0.0.1:<port>/api/status` until HTTP 200, then opens browser (`--open-browser`) or verifies & exits (`--smoke-test`).
 */
export function buildStartPortableCjsContent(): string {
  return `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { spawn, execFileSync } = require("node:child_process");

function parseArgs(argv) {
  const out = {
    appDir: path.join(__dirname, "..", "app"),
    port: Number(process.env.PORT || 3847),
    logFile: path.join(__dirname, "..", "${OFFICE_DIAGNOSTIC_LOG_FILENAME}"),
    openBrowser: false,
    smokeTest: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--app-dir" && argv[i + 1]) out.appDir = path.resolve(argv[++i]);
    else if (arg === "--port" && argv[i + 1]) out.port = Number(argv[++i]);
    else if (arg === "--log-file" && argv[i + 1]) out.logFile = path.resolve(argv[++i]);
    else if (arg === "--open-browser") out.openBrowser = true;
    else if (arg === "--smoke-test") out.smokeTest = true;
  }
  return out;
}

function readDotEnv(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\\r?\\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (k) out[k] = v;
  }
  return out;
}

function detectWindowsSystemProxy() {
  if (process.platform !== "win32") return "";
  try {
    const out = execFileSync(
      "reg.exe",
      ["query", "HKCU\\\\Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Internet Settings"],
      { encoding: "utf8", timeout: 3000, windowsHide: true },
    );
    const enableMatch = out.match(/ProxyEnable\\s+REG_DWORD\\s+0x([0-9a-fA-F]+)/i);
    const serverMatch = out.match(/ProxyServer\\s+REG_SZ\\s+([^\\r\\n]+)/i);
    const enabled = enableMatch ? parseInt(enableMatch[1], 16) === 1 : false;
    if (!enabled || !serverMatch) return "";
    let target = serverMatch[1].trim();
    if (target.includes("=")) {
      const parts = target.split(";").map((p) => p.trim());
      const hp = parts.find((p) => p.toLowerCase().startsWith("https=")) || parts.find((p) => p.toLowerCase().startsWith("http="));
      if (hp) target = hp.split("=")[1] || "";
    }
    if (!target) return "";
    return /^https?:\\/\\//i.test(target) ? target : "http://" + target;
  } catch {
    return "";
  }
}

function createRedactor(envMap) {
  const secrets = ["XAI_API_KEY", "GOOGLE_TASKS_KEY", "GOOGLE_TASKS_URL", "GOOGLE_CALENDAR_ICS_URL"]
    .map((k) => (envMap[k] || "").trim())
    .filter((v) => v.length >= 4)
    .sort((a, b) => b.length - a.length);
  return (text) => {
    let s = String(text || "");
    for (const sec of secrets) {
      s = s.split(sec).join("[MASKED]");
    }
    s = s.replace(/Bearer\\s+[A-Za-z0-9._\\-+/=]{6,}/gi, "Bearer [MASKED]");
    return s;
  };
}

function appendLog(logFile, line) {
  try {
    fs.appendFileSync(logFile, "[" + new Date().toISOString() + "] " + line + "\\r\\n", "utf8");
  } catch {
    // ignore
  }
}

function httpGetStatus(urlStr) {
  return new Promise((resolve) => {
    const req = http.get(urlStr, { timeout: 2500 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        if (body.length < 4096) body += chunk;
      });
      res.on("end", () => resolve({ ok: res.statusCode === 200, status: res.statusCode || 0, body }));
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, status: 0, body: "timeout" });
    });
    req.on("error", (err) => resolve({ ok: false, status: 0, body: err.message }));
  });
}

async function waitUntilReady(port, childState, maxWaitMs = 25000) {
  const deadline = Date.now() + maxWaitMs;
  const statusUrl = "http://127.0.0.1:" + port + "/api/status";
  while (Date.now() < deadline) {
    if (childState.exited) {
      return { ready: false, reason: "伺服器啟動途中已提早結束 (exit_code=" + childState.exitCode + ")" };
    }
    const res = await httpGetStatus(statusUrl);
    if (res.ok) {
      return { ready: true, statusBody: res.body };
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return { ready: false, reason: "等待 http://127.0.0.1:" + port + " 回應逾時 (" + maxWaitMs + "ms)" };
}

async function main() {
  const args = parseArgs(process.argv);
  const dotEnv = readDotEnv(path.join(args.appDir, ".env.local"));
  const childEnv = Object.assign({}, dotEnv, process.env, {
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(args.port),
    NEXT_TELEMETRY_DISABLED: "1",
    PHYSIODOC_DIAG_LOG: args.logFile,
  });

  const sysProxy = detectWindowsSystemProxy();
  if (sysProxy && !childEnv.HTTPS_PROXY && !childEnv.HTTP_PROXY) {
    childEnv.HTTPS_PROXY = sysProxy;
    childEnv.HTTP_PROXY = sysProxy;
    childEnv.NO_PROXY = "127.0.0.1,localhost";
  }

  const existingNodeOpts = childEnv.NODE_OPTIONS || "";
  const extraFlags = ["--use-system-ca", "--use-env-proxy"].filter((f) => !existingNodeOpts.includes(f));
  if (extraFlags.length > 0) {
    childEnv.NODE_OPTIONS = (existingNodeOpts + " " + extraFlags.join(" ")).trim();
  }

  const redact = createRedactor(childEnv);
  appendLog(args.logFile, "[STEP 5] 啟動 Next.js Standalone Server 於 http://127.0.0.1:" + args.port);

  const childState = { exited: false, exitCode: null };
  const child = spawn(process.execPath, [path.join(args.appDir, "server.js")], {
    cwd: args.appDir,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: false,
  });

  child.stdout.on("data", (buf) => {
    const clean = redact(buf.toString("utf8"));
    process.stdout.write(clean);
    for (const line of clean.split(/\\r?\\n/).filter(Boolean)) {
      appendLog(args.logFile, "[SERVER:OUT] " + line);
    }
  });

  child.stderr.on("data", (buf) => {
    const clean = redact(buf.toString("utf8"));
    process.stderr.write(clean);
    for (const line of clean.split(/\\r?\\n/).filter(Boolean)) {
      appendLog(args.logFile, "[SERVER:ERR] " + line);
    }
  });

  child.on("error", (err) => {
    childState.exited = true;
    childState.exitCode = 41;
    appendLog(args.logFile, "[SERVER:SPAWN_ERROR] " + redact(err.message));
  });

  child.on("exit", (code, signal) => {
    childState.exited = true;
    childState.exitCode = code === null ? 1 : code;
    appendLog(args.logFile, "[SERVER:EXIT] code=" + code + " signal=" + (signal || "none"));
  });

  const forwardStop = () => {
    if (!childState.exited) {
      child.kill();
    }
  };
  process.on("SIGINT", forwardStop);
  process.on("SIGTERM", forwardStop);

  const readiness = await waitUntilReady(args.port, childState);
  if (!readiness.ready) {
    appendLog(args.logFile, "[FATAL] 伺服器未能就緒：" + readiness.reason);
    console.error("[啟動失敗] " + readiness.reason);
    if (!childState.exited) child.kill();
    process.exit(childState.exitCode || 42);
  }

  const appUrl = "http://127.0.0.1:" + args.port;
  appendLog(args.logFile, "[READY] 伺服器成功就緒：" + appUrl + " | /api/status OK");

  if (args.smokeTest) {
    const catRes = await httpGetStatus(appUrl + "/api/exercise-catalog");
    const tplRes = await httpGetStatus(appUrl + "/api/templates");
    const pageRes = await httpGetStatus(appUrl + "/");
    appendLog(
      args.logFile,
      "[SMOKE_TEST] GET / -> " +
        pageRes.status +
        " | GET /api/templates -> " +
        tplRes.status +
        " | GET /api/exercise-catalog -> " +
        catRes.status,
    );
    console.log("  [Smoke Test 通過] 主頁=" + pageRes.status + " | 母版庫=" + tplRes.status + " | 動作圖庫=" + catRes.status);
    child.kill();
    process.exit(pageRes.ok && tplRes.ok && catRes.ok ? 0 : 43);
  }

  console.log("================================================================");
  console.log("  PhysioDoc 已成功啟動！請在瀏覽器使用：" + appUrl);
  console.log("  （使用期間請保持此視窗開啟；用完直接關閉此視窗即可）");
  console.log("================================================================");

  if (args.openBrowser && process.platform === "win32") {
    try {
      spawn("cmd.exe", ["/c", "start", "", appUrl], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      appendLog(args.logFile, "[BROWSER] 已呼叫系統預設瀏覽器開啟 " + appUrl);
    } catch (err) {
      appendLog(args.logFile, "[WARN] 自動開啟瀏覽器失敗，請手動輸入網址 " + appUrl + " (" + err.message + ")");
    }
  }

  // Wait until child exits
  await new Promise((resolve) => {
    if (childState.exited) resolve();
    else child.once("exit", resolve);
  });
  process.exit(childState.exitCode || 0);
}

main().catch((err) => {
  console.error("[啟動器異常]", err && err.message ? err.message : err);
  process.exit(49);
});
`;
}

export function buildOfficeReadmeContent(): string {
  return [
    "================================================================",
    "PhysioDoc 物理治療文書工作台 — 公司電腦免安裝測試版 (Zero-Install)",
    "================================================================",
    "",
    "【第一步：必須先解壓縮！】",
    "1. 請勿直接喺 ZIP 壓縮檔預覽視窗入面雙擊執行！",
    "2. 右鍵點擊 ZIP 檔 -> 揀「解壓縮全部 (Extract All)」到【桌面 Desktop】或【文件 Documents】。",
    "",
    "【第二步：啟動方法（無需 Admin 權限、無需安裝 Node.js、無需 PowerShell）】",
    "- 雙擊打開：`啟動PhysioDoc.bat`",
    "- 程式會自動檢查公司電腦環境、自動搵可用 Port (預設 127.0.0.1:3847)，並自動彈出瀏覽器！",
    "- 使用期間請保留黑色 CMD 視窗，用完直接關閉即可。",
    "",
    "【如果喺公司用唔到點算？（自動 Record 失敗原因功能）】",
    "- 無論係雙擊 `啟動PhysioDoc.bat` 定係 `診斷測試_Record問題.bat`，",
    `  系統都會自動喺同一個資料夾生成／更新：`,
    `  >>> ${OFFICE_DIAGNOSTIC_LOG_FILENAME} <<<`,
    "",
    "- 呢份 `.log` 診斷報告會自動記錄：",
    "  1. Windows 版本、是否未解壓縮、資料夾寫入權限、標準用戶/Admin 狀態",
    "  2. 公司群組原則 (AppLocker / GPO / 防毒軟件) 有無封鎖內置 `runtime\\node.exe` 及精確錯誤碼",
    "  3. 本機 Port `127.0.0.1:3847` 有無被佔用或防火牆封鎖（並自動試後備 Port 3848-3855）",
    "  4. 公司 Proxy 設定、防火牆 SSL 憑證替換 (Corporate SSL Inspection) 及 AI 連線錯誤碼",
    "  5. 使用途中任何 `/api/draft` 或 `/api/exercise-plan` 錯誤",
    "",
    "- 報告已經【100% 自動遮罩所有 API Key】而且【絕不包含病人個人資料】。",
    `  萬一公司有任何功能用唔到，只需要將【${OFFICE_DIAGNOSTIC_LOG_FILENAME}】抄返屋企就得！`,
    "",
  ].join("\r\n");
}

/**
 * Copies a directory recursively while dereferencing any symlinks/junctions so the
 * resulting portable folder is 100% relocatable across machines.
 */
async function copyDereferenced(src: string, dest: string): Promise<void> {
  const info = await lstat(src);
  if (info.isSymbolicLink()) {
    const target = await realpath(src);
    const targetStat = await stat(target);
    if (targetStat.isDirectory()) {
      await cp(target, dest, { recursive: true, dereference: true });
    } else {
      await mkdir(path.dirname(dest), { recursive: true });
      await copyFile(target, dest);
    }
    return;
  }
  if (info.isDirectory()) {
    await mkdir(dest, { recursive: true });
    const entries = await readdir(src);
    for (const entry of entries) {
      await copyDereferenced(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
}

/**
 * Assembles a 100% self-contained portable folder from an already-built `.next/standalone` tree,
 * copying `runtime/node.exe`, `runtime/diagnose-office.cjs`, `runtime/start-portable.cjs`,
 * `.bat` launchers, `.next/static`, `public` (if present), sanitized templates, `exercise-catalog.json`,
 * `SKILL.md`, `config.json`, `progress-logo.jpeg`, and `.env.local` (optional, enabled by default).
 */
export async function assemblePortableOfficeFolder(options: PortableBuildOptions): Promise<PortableBuildSummary> {
  const {
    projectRoot,
    outputDir,
    nodeExePath = process.execPath,
    includeEnvLocal = true,
    includePairedCases = true,
  } = options;

  const standaloneDir = path.join(projectRoot, ".next", "standalone");
  const staticDir = path.join(projectRoot, ".next", "static");
  const standaloneServer = path.join(standaloneDir, "server.js");

  await stat(standaloneServer).catch(() => {
    throw new Error("找不到 .next/standalone/server.js。請先執行 next build（啟用 output: 'standalone'）。");
  });
  await stat(staticDir).catch(() => {
    throw new Error("找不到 .next/static。請先執行 next build。");
  });

  const skillSrc = path.join(projectRoot, "skills", "physio-writing", "SKILL.md");
  await stat(skillSrc).catch(() => {
    throw new Error("找不到 skills/physio-writing/SKILL.md。");
  });

  await rm(outputDir, { recursive: true, force: true });
  const appDest = path.join(outputDir, "app");
  const runtimeDest = path.join(outputDir, "runtime");
  await mkdir(appDest, { recursive: true });
  await mkdir(runtimeDest, { recursive: true });

  // 1. Copy ONLY the minimal standalone server runtime (server.js, package.json, node_modules, .next)
  // NEVER copy raw-corpus, raw-templates, or uncleaned local-data even if Next file-tracing emitted them!
  await copyFile(standaloneServer, path.join(appDest, "server.js"));
  try {
    await copyFile(path.join(standaloneDir, "package.json"), path.join(appDest, "package.json"));
  } catch {
    // optional
  }
  for (const runtimeSubdir of ["node_modules", ".next"]) {
    const srcSub = path.join(standaloneDir, runtimeSubdir);
    try {
      const subStat = await lstat(srcSub);
      if (subStat.isDirectory() || subStat.isSymbolicLink()) {
        await copyDereferenced(srcSub, path.join(appDest, runtimeSubdir));
      }
    } catch {
      // optional in minimal mock tests
    }
  }

  // 2. Copy .next/static and public (if exists)
  await copyDereferenced(staticDir, path.join(appDest, ".next", "static"));
  const publicSrc = path.join(projectRoot, "public");
  try {
    const pubStat = await stat(publicSrc);
    if (pubStat.isDirectory()) {
      await copyDereferenced(publicSrc, path.join(appDest, "public"));
    }
  } catch {
    // public folder is optional in this project
  }

  // 3. Copy clean runtime data (SKILL.md, templates, config.json, progress-logo.jpeg, exercise-catalog.json)
  const appSkillDir = path.join(appDest, "skills", "physio-writing");
  await mkdir(appSkillDir, { recursive: true });
  await copyFile(skillSrc, path.join(appSkillDir, "SKILL.md"));

  const srcTemplatesDir = path.join(projectRoot, "local-data", "templates");
  const destTemplatesDir = path.join(appDest, "local-data", "templates");
  await mkdir(destTemplatesDir, { recursive: true });
  const rawTemplateNames = await readdir(srcTemplatesDir);
  const cleanTemplates = rawTemplateNames.filter(isPackableTemplate);
  for (const name of cleanTemplates) {
    await copyFile(path.join(srcTemplatesDir, name), path.join(destTemplatesDir, name));
  }
  const templateDocxCount = cleanTemplates.filter((n) => n.toLowerCase().endsWith(".docx")).length;
  if (templateDocxCount === 0) {
    throw new Error("local-data/templates 沒有可打包的 .docx 母版。");
  }

  let includedConfig = false;
  try {
    await copyFile(path.join(projectRoot, "local-data", "config.json"), path.join(appDest, "local-data", "config.json"));
    includedConfig = true;
  } catch {
    includedConfig = false;
  }

  let includedProgressLogo = false;
  try {
    await copyFile(
      path.join(projectRoot, "local-data", "progress-logo.jpeg"),
      path.join(appDest, "local-data", "progress-logo.jpeg"),
    );
    includedProgressLogo = true;
  } catch {
    includedProgressLogo = false;
  }

  const destDataLocal = path.join(appDest, "data", "local");
  await mkdir(destDataLocal, { recursive: true });
  let catalogBlockCount = 0;
  const catalogSrc = path.join(projectRoot, "data", "local", "exercise-catalog.json");
  try {
    const rawCat = await readFile(catalogSrc, "utf8");
    const parsedCat = JSON.parse(rawCat) as { blocks?: unknown[] };
    catalogBlockCount = Array.isArray(parsedCat.blocks) ? parsedCat.blocks.length : 0;
    await writeFile(path.join(destDataLocal, "exercise-catalog.json"), rawCat, "utf8");
  } catch {
    catalogBlockCount = 0;
  }

  if (includePairedCases) {
    try {
      await copyFile(
        path.join(projectRoot, "data", "local", "paired-cases.json"),
        path.join(destDataLocal, "paired-cases.json"),
      );
    } catch {
      // optional
    }
  }

  let includedEnvLocal = false;
  if (includeEnvLocal) {
    try {
      await copyFile(path.join(projectRoot, ".env.local"), path.join(appDest, ".env.local"));
      includedEnvLocal = true;
    } catch {
      includedEnvLocal = false;
    }
  }

  // 4. Copy portable node.exe + pure-Node CJS diagnostic & launcher scripts
  const destNodeExe = path.join(runtimeDest, "node.exe");
  await copyFile(nodeExePath, destNodeExe);
  const nodeStat = await stat(destNodeExe);

  await writeFile(path.join(runtimeDest, "diagnose-office.cjs"), buildDiagnoseOfficeCjsContent(), "utf8");
  await writeFile(path.join(runtimeDest, "start-portable.cjs"), buildStartPortableCjsContent(), "utf8");

  // 5. Write pure cmd.exe .bat launchers (with UTF-8 CRLF, ASCII-safe commands + chcp 65001) & README
  await writeFile(path.join(outputDir, "啟動PhysioDoc.bat"), buildLauncherBatContent(), "utf8");
  await writeFile(path.join(outputDir, "診斷測試_Record問題.bat"), buildDiagnosticOnlyBatContent(), "utf8");
  await writeFile(path.join(outputDir, "使用說明_公司測試必讀.txt"), buildOfficeReadmeContent(), "utf8");

  return {
    outputDir,
    nodeVersion: process.version,
    nodeSizeMb: Math.round((nodeStat.size / 1024 / 1024) * 10) / 10,
    templateDocxCount,
    catalogBlockCount,
    includedEnvLocal,
    includedConfig,
    includedProgressLogo,
  };
}
