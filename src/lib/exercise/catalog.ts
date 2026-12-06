import type { BlockPair, CommonDose, ExerciseBlock, ExerciseCatalog, SheetUse } from "@/lib/exercise/types";
import { isUnigymExerciseBlock, UNIGYM_CATEGORY } from "@/lib/exercise/blocks";

export function mergeCatalog(previous: ExerciseCatalog | null, blocks: ExerciseBlock[]): ExerciseBlock[] {
  const previousById = new Map((previous?.blocks ?? []).map((block) => [block.blockId, block]));
  const previousByHash = new Map(
    (previous?.blocks ?? [])
      .filter((block) => block.imageHashes.length > 0 && !isUnigymExerciseBlock(block))
      .map((block) => [block.imageHashes.join("|"), block]),
  );
  return blocks.map((block) => {
    const isUnigym = isUnigymExerciseBlock(block);
    const hashKey = block.imageHashes.length > 0 ? block.imageHashes.join("|") : "";
    const saved = previousById.get(block.blockId) ?? (!isUnigym && hashKey ? previousByHash.get(hashKey) : undefined);
    if (!saved) {
      return isUnigym ? { ...block, bodyPart: UNIGYM_CATEGORY } : block;
    }
    return {
      ...block,
      displayName: saved.displayName || block.displayName,
      bodyPart: isUnigym ? UNIGYM_CATEGORY : saved.bodyPart || block.bodyPart,
      lateralitySupport: saved.displayName ? saved.lateralitySupport : block.lateralitySupport,
    };
  });
}

export function cooccurrence(blocks: ExerciseBlock[], sheets: SheetUse[][]): Pick<ExerciseCatalog, "pairs" | "doses"> {
  const templateOf = new Map(blocks.map((block) => [block.blockId, block.sourceTemplate]));
  const pairCounts = new Map<string, BlockPair>();
  const doseCounts = new Map<string, CommonDose>();
  for (const sheet of sheets) {
    const unique = [...new Map(sheet.map((item) => [item.blockId, item])).values()];
    for (let left = 0; left < unique.length; left += 1) {
      addDose(doseCounts, unique[left]);
      for (let right = left + 1; right < unique.length; right += 1) {
        const a = unique[left].blockId < unique[right].blockId ? unique[left].blockId : unique[right].blockId;
        const b = a === unique[left].blockId ? unique[right].blockId : unique[left].blockId;
        const key = `${a}|${b}`;
        const current = pairCounts.get(key) ?? {
          a,
          b,
          count: 0,
          sameTemplate: templateOf.get(a) !== undefined && templateOf.get(a) === templateOf.get(b),
        };
        current.count += 1;
        pairCounts.set(key, current);
      }
    }
  }
  return {
    pairs: [...pairCounts.values()].sort((left, right) => right.count - left.count).slice(0, 100),
    doses: [...doseCounts.values()].sort((left, right) => right.count - left.count).slice(0, 200),
  };
}

function addDose(counts: Map<string, CommonDose>, item: SheetUse): void {
  const dose = item.dose.trim();
  if (!dose) return;
  const key = `${item.blockId}|${dose}`;
  const current = counts.get(key) ?? { blockId: item.blockId, dose, count: 0 };
  current.count += 1;
  counts.set(key, current);
}

export function catalogHtml(): string {
  return `<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"/><title>動作目錄</title></head><body>
<h1>動作目錄</h1>
<p>請不要打開這個檔來填名。開 physiodoc 後前往 <a href="http://127.0.0.1:3847/catalog">http://127.0.0.1:3847/catalog</a>。</p>
</body></html>`;
}
