import { guardLocal } from "@/lib/http/local-request";
import { appendOfficeDiagnosticLog } from "@/lib/office/diagnostics";
import { listCalendarEvents } from "@/lib/workspace/calendar-list";
import { todayInHongKong } from "@/lib/workspace/facts";

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const date = new URL(request.url).searchParams.get("date") ?? todayInHongKong().iso;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "日期格式要是 YYYY-MM-DD" }, { status: 400 });
  const result = await listCalendarEvents(date);
  if (result.error) {
    await appendOfficeDiagnosticLog({
      source: "api/calendar",
      stage: "fetch-calendar",
      level: "WARN",
      message: result.error,
    });
  }
  return Response.json(result);
}
