import { guardLocal } from "@/lib/http/local-request";
import { appendOfficeDiagnosticLog, classifyOfficeError } from "@/lib/office/diagnostics";
import { recommendTemplates } from "@/lib/workspace/recommend";
import { listTemplateFiles } from "@/lib/workspace/store";
import type { CaseFacts } from "@/lib/workspace/facts";

export async function POST(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const body = (await request.json()) as { facts?: CaseFacts; progressText?: string };
  if (!body.facts) return Response.json({ error: "推薦資料不完整" }, { status: 400 });
  try {
    return Response.json(await recommendTemplates({
      facts: body.facts,
      progressText: body.progressText ?? "",
      templates: await listTemplateFiles(),
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "推薦失敗";
    const classified = classifyOfficeError(error);
    await appendOfficeDiagnosticLog({
      source: "api/recommend",
      stage: "xai-recommend",
      level: "ERROR",
      message,
      code: classified.code,
      hint: classified.hint,
    });
    return Response.json({ error: message }, { status: 502 });
  }
}
