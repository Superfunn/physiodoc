import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { maskForModel } from "@/lib/pii/mask";

export const OFFICE_DIAGNOSTIC_LOG_FILENAME = "公司電腦診斷報告_office-diagnostic.log";

export type DiagnosticEventInput = {
  source: string;
  stage: string;
  level?: "INFO" | "WARN" | "ERROR";
  message: string;
  code?: string;
  status?: number;
  hint?: string;
};

/**
 * Masks an API key or secret URL cleanly without ever printing raw credentials.
 * Example: `xai-abcdef123456` -> `xai-***(len=16)`
 */
export function maskSecretValue(raw: string | undefined | null): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return "(未設定)";
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.protocol}//${parsed.host}/***(len=${trimmed.length})`;
    } catch {
      return `url-***(len=${trimmed.length})`;
    }
  }
  const dashIdx = trimmed.indexOf("-");
  const prefix = dashIdx > 0 && dashIdx <= 6 ? trimmed.slice(0, dashIdx + 1) : `${trimmed.slice(0, 2)}`;
  return `${prefix}***(len=${trimmed.length})`;
}

/**
 * Scrubs any known env secrets, Bearer tokens, URL query keys, and Hong Kong PII
 * before writing a diagnostic line to `公司電腦診斷報告_office-diagnostic.log`.
 */
export function sanitizeDiagnosticText(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text ?? "";
  const secretKeys = ["XAI_API_KEY", "GOOGLE_TASKS_KEY", "GOOGLE_TASKS_URL", "GOOGLE_CALENDAR_ICS_URL", "HTTPS_PROXY", "HTTP_PROXY"];
  for (const key of secretKeys) {
    const val = env[key]?.trim();
    if (val && val.length >= 4) {
      out = out.split(val).join(maskSecretValue(val));
    }
  }
  // Mask any inline Bearer or sk-/xai- style tokens
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-+/=]{6,}/gi, "Bearer [MASKED]");
  out = out.replace(/\b(sk|xai|rk|pk)-[A-Za-z0-9._\-]{6,}\b/gi, "$1-***[MASKED]");
  // Mask URL query parameters like ?key=... or &token=...
  out = out.replace(/([?&](?:key|token|api_key|apikey|secret)=)[^&\s]+/gi, "$1[MASKED]");
  // Mask HK spaced phone numbers (e.g. 9123 4567 or 9123-4567) + HKID / addresses via maskForModel
  out = out.replace(/(?<!\d)[2-9]\d{3}[\s-]\d{4}(?!\d)/g, "[電話]");
  out = maskForModel(out, { name: "" }).masked;
  return out;
}

/**
 * Classifies common corporate IT / Windows / Node network & execution failures into
 * clear Cantonese explanations for `公司電腦診斷報告_office-diagnostic.log`.
 */
export function classifyOfficeError(rawError: unknown): { code: string; hint: string } {
  const errObj = rawError as { code?: string; cause?: { code?: string; message?: string }; message?: string } | null;
  const code = String(errObj?.cause?.code ?? errObj?.code ?? "").trim();
  const combined = `${code} ${errObj?.message ?? ""} ${errObj?.cause?.message ?? ""}`;

  if (/SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_HAS_EXPIRED/i.test(combined)) {
    return {
      code: code || "TLS_INTERCEPT",
      hint: "偵測到公司防火牆 SSL 憑證攔截（Corporate SSL Inspection / 自簽憑證）。建議確認已啟用 --use-system-ca 或向 IT 查詢 api.x.ai 白名單。",
    };
  }
  if (/EACCES|EPERM/i.test(combined)) {
    return {
      code: code || "EACCES",
      hint: "權限被拒絕（檔案防寫、防毒軟件攔截或本機 Port 被封鎖）。請確保已完整解壓縮到桌面或文件夾。",
    };
  }
  if (/EADDRINUSE/i.test(combined)) {
    return {
      code: "EADDRINUSE",
      hint: "本機通訊埠已被佔用，啟動器會自動切換至後備 Port（3848-3855）。",
    };
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(combined)) {
    return {
      code: code || "DNS_BLOCKED",
      hint: "DNS 無法解析外部網址（公司內聯網隔離、未連接外網，或必須透過公司 Proxy 上網）。離線運動紙與手動文書功能仍可正常使用。",
    };
  }
  if (/ECONNREFUSED/i.test(combined)) {
    return {
      code: "ECONNREFUSED",
      hint: "連線被防火牆或代理伺服器直接拒絕（ECONNREFUSED）。公司可能封鎖了對外 HTTPS 直連。",
    };
  }
  if (/ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|TimeoutError|逾時/i.test(combined)) {
    return {
      code: code || "ETIMEDOUT",
      hint: "對外連線逾時（防火牆靜默丟棄封包或需要設定公司 Proxy）。",
    };
  }
  if (/\b407\b|Proxy Authentication Required/i.test(combined)) {
    return {
      code: "HTTP_407_PROXY_AUTH",
      hint: "公司 Proxy 要求帳號密碼驗證（HTTP 407 Proxy Authentication Required）。",
    };
  }
  if (/\b403\b/i.test(combined)) {
    return {
      code: "HTTP_403_FORBIDDEN",
      hint: "連線被拒絕（HTTP 403），可能是公司網頁過濾器（Web Filter / DLP）封鎖了 AI 網域。",
    };
  }
  if (/\b401\b/i.test(combined)) {
    return {
      code: "HTTP_401_UNAUTHORIZED",
      hint: "網絡可連通，但 API 金鑰無效或已過期（HTTP 401）。",
    };
  }
  return {
    code: code || "RUNTIME_ERROR",
    hint: "執行期間發生錯誤，詳見上方訊息。",
  };
}

export function resolveDiagnosticLogPath(rootDir = process.cwd(), env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.PHYSIODOC_DIAG_LOG?.trim();
  if (explicit) return path.resolve(/*turbopackIgnore: true*/ explicit);
  return path.join(/*turbopackIgnore: true*/ rootDir, OFFICE_DIAGNOSTIC_LOG_FILENAME);
}

export function formatDiagnosticEntry(event: DiagnosticEventInput, env: NodeJS.ProcessEnv = process.env, now = new Date()): string {
  const ts = now.toISOString();
  const level = event.level ?? "INFO";
  const classified = event.code || event.hint ? { code: event.code ?? "", hint: event.hint ?? "" } : classifyOfficeError({ message: event.message });
  const parts = [
    `[${ts}] [${level}] [${event.source}/${event.stage}]`,
    event.status ? `(HTTP ${event.status})` : "",
    classified.code ? `[${classified.code}]` : "",
    sanitizeDiagnosticText(event.message, env),
  ].filter(Boolean);
  const line = parts.join(" ");
  if (event.hint || (level !== "INFO" && classified.hint)) {
    return `${line}\r\n  -> 診斷提示：${sanitizeDiagnosticText(event.hint ?? classified.hint, env)}\r\n`;
  }
  return `${line}\r\n`;
}

export async function appendOfficeDiagnosticLog(
  event: DiagnosticEventInput,
  options?: { rootDir?: string; env?: NodeJS.ProcessEnv; now?: Date },
): Promise<string> {
  const env = options?.env ?? process.env;
  const logPath = resolveDiagnosticLogPath(options?.rootDir ?? process.cwd(), env);
  const formatted = formatDiagnosticEntry(event, env, options?.now);
  try {
    await mkdir(/*turbopackIgnore: true*/ path.dirname(logPath), { recursive: true });
    await appendFile(/*turbopackIgnore: true*/ logPath, formatted, "utf8");
  } catch {
    // Never crash business routes if folder is read-only
  }
  return logPath;
}

export async function readOfficeDiagnosticTail(maxChars = 12_000, rootDir = process.cwd(), env: NodeJS.ProcessEnv = process.env): Promise<{
  logPath: string;
  exists: boolean;
  tail: string;
}> {
  const logPath = resolveDiagnosticLogPath(rootDir, env);
  try {
    const raw = await readFile(/*turbopackIgnore: true*/ logPath, "utf8");
    const tail = raw.length > maxChars ? `...(已節錄最後 ${maxChars} 字)...\n${raw.slice(-maxChars)}` : raw;
    return { logPath, exists: true, tail: sanitizeDiagnosticText(tail, env) };
  } catch {
    return { logPath, exists: false, tail: "" };
  }
}
