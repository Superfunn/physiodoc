import type { Posture, TemplateSide, WeightBearing } from "@/lib/consistency/check";
import { guardLocal } from "@/lib/http/local-request";
import { listTemplateFiles, updateTemplateMeta } from "@/lib/workspace/store";

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  return Response.json({ templates: await listTemplateFiles() });
}

export async function PUT(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const body = (await request.json()) as {
    fileName?: string;
    side?: TemplateSide;
    minWeightBearing?: WeightBearing;
    minPosture?: Posture;
    contraindicationTags?: string[];
  };
  if (!body.fileName || !body.side || !body.minWeightBearing || !body.minPosture) {
    return Response.json({ error: "母版標籤不完整" }, { status: 400 });
  }
  const updated = await updateTemplateMeta(body.fileName, {
    side: body.side,
    minWeightBearing: body.minWeightBearing,
    minPosture: body.minPosture,
    contraindicationTags: Array.isArray(body.contraindicationTags) ? body.contraindicationTags.map(String).slice(0, 12) : [],
  });
  if (!updated) return Response.json({ error: "找不到這份母版" }, { status: 404 });
  return Response.json(updated);
}
