import { guardLocal } from "@/lib/http/local-request";
import {
  appendOfficeDiagnosticLog,
  classifyOfficeError,
  OFFICE_DIAGNOSTIC_LOG_FILENAME,
  readOfficeDiagnosticTail,
} from "@/lib/office/diagnostics";

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const download = url.searchParams.get("download") === "1";
  const { exists, tail } = await readOfficeDiagnosticTail(24_000);
  if (download) {
    const content = exists ? tail : "尚未有診斷紀錄。\r\n";
    return new Response(content, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="office-diagnostic.log"; filename*=UTF-8''${encodeURIComponent(OFFICE_DIAGNOSTIC_LOG_FILENAME)}`,
      },
    });
  }
  return Response.json({
    ok: true,
    fileName: OFFICE_DIAGNOSTIC_LOG_FILENAME,
    exists,
    tail,
  });
}

export async function POST(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  let body: {
    source?: string;
    stage?: string;
    level?: "INFO" | "WARN" | "ERROR";
    message?: string;
    code?: string;
    status?: number;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "診斷紀錄格式不正確" }, { status: 400 });
  }
  const message = String(body.message ?? "").trim().slice(0, 1200);
  if (!message) {
    return Response.json({ error: "缺少診斷訊息" }, { status: 400 });
  }
  const classified = classifyOfficeError({ code: body.code, message });
  await appendOfficeDiagnosticLog({
    source: String(body.source ?? "client").slice(0, 40),
    stage: String(body.stage ?? "runtime").slice(0, 60),
    level: body.level === "INFO" || body.level === "WARN" ? body.level : "ERROR",
    message,
    code: body.code ?? classified.code,
    status: typeof body.status === "number" ? body.status : undefined,
    hint: classified.hint,
  });
  return Response.json({ ok: true, fileName: OFFICE_DIAGNOSTIC_LOG_FILENAME });
}
