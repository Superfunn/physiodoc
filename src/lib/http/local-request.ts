const DEFAULT_PORT = "3847";

export function localOriginProblem(request: Request): string | null {
  const port = process.env.PORT?.trim() || DEFAULT_PORT;
  const host = (request.headers.get("host") ?? "").split(",")[0]?.trim() ?? "";
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (!allowedHosts.has(host)) return "只接受本機請求";
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  if (!allowedOrigins.has(origin)) return "拒絕其他網站呼叫";
  return null;
}

export function guardLocal(request: Request): Response | null {
  const problem = localOriginProblem(request);
  if (!problem) return null;
  return Response.json({ error: problem }, { status: 403 });
}
