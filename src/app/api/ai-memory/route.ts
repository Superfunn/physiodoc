import type { CasePlanItem } from "@/lib/batch/state";
import { guardLocal } from "@/lib/http/local-request";
import {
  normalizeAiMemoryStore,
  type AiMemoryDiffSummary,
  type AiMemoryStore,
} from "@/lib/workspace/ai-memory";
import type { CaseFacts } from "@/lib/workspace/facts";
import { extractFeedbackRulesWithAi } from "@/lib/workspace/feedback-learn";
import type { PastedField } from "@/lib/workspace/paste-progress";
import { loadLocalAiMemory, saveLocalAiMemory } from "@/lib/workspace/store";

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const memory = await loadLocalAiMemory();
  return Response.json({ memory });
}

export async function PUT(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  try {
    const body = (await request.json()) as { memory?: AiMemoryStore };
    const saved = await saveLocalAiMemory(normalizeAiMemoryStore(body.memory));
    return Response.json({ ok: true, memory: saved });
  } catch (error) {
    const message = error instanceof Error ? error.message : "儲存 AI 記憶失敗";
    return Response.json({ ok: false, error: message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  try {
    const body = (await request.json()) as {
      action?: "extract";
      facts?: CaseFacts;
      note?: string;
      diff?: AiMemoryDiffSummary;
      currentFields?: PastedField[];
      currentExercises?: CasePlanItem[];
      clinicianComment?: string;
    };

    if (!body.facts || !body.diff) {
      return Response.json({ error: "學習回饋資料不完整" }, { status: 400 });
    }

    const existingMemory = await loadLocalAiMemory();
    const extracted = await extractFeedbackRulesWithAi({
      facts: body.facts,
      note: body.note ?? "",
      diff: body.diff,
      currentFields: body.currentFields ?? [],
      currentExercises: body.currentExercises ?? [],
      clinicianComment: body.clinicianComment ?? "",
      existingRules: existingMemory.rules,
      signal: request.signal,
    });
    return Response.json(extracted);
  } catch (error) {
    if (request.signal.aborted) {
      return Response.json({ error: "請求已取消" }, { status: 499 });
    }
    const message = error instanceof Error ? error.message : "提煉寫作規則失敗";
    return Response.json({ error: message }, { status: 502 });
  }
}
