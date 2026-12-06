import { checkConsistency, type TemplateMeta } from "@/lib/consistency/check";
import type { CaseFacts } from "@/lib/workspace/facts";

export function caseConflicts(facts: CaseFacts, meta: TemplateMeta | null | undefined) {
  if (!meta) return [];
  return checkConsistency(
    {
      side: facts.side,
      weightBearing: facts.weightBearing,
      contraindicationTags: facts.contraindications
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean),
    },
    meta,
  );
}
