import { readLocalConfig } from "@/lib/config";
import { guardLocal } from "@/lib/http/local-request";
import { loadConfig, saveConfig } from "@/lib/workspace/store";

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  return Response.json(await loadConfig());
}

export async function PUT(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const body = (await request.json()) as Record<string, unknown>;
  const config = readLocalConfig(JSON.stringify({
    progressTitle: stringField(body.progressTitle),
    staffName: stringField(body.staffName),
    staffSignature: stringField(body.staffSignature),
    premorbidSpelling: body.premorbidSpelling,
  }));
  await saveConfig(config);
  return Response.json(config);
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 80) : "";
}
