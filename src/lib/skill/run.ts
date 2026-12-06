import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { summarizeFailures } from "@/lib/docx/zip-xml";
import { buildSkillDraft } from "@/lib/skill/extract";
import { loadCorpus } from "@/lib/skill/read-corpus";

export async function runExtractSkill(inputDir: string, outputDir: string): Promise<{
  errors: string[];
  outputDir: string;
  successCount: number;
  failureCount: number;
  failures: Record<string, number>;
  progressClusters: number;
  exercsieClusters: number;
}> {
  const loaded = await loadCorpus(inputDir);
  const draft = buildSkillDraft(loaded.documents);
  await mkdir(outputDir, { recursive: true });
  await writeFile(path.join(outputDir, "SKILL.md.draft"), draft.markdown, "utf8");
  await writeFile(path.join(outputDir, "flagged-terms.txt"), draft.flaggedTerms, "utf8");
  return {
    errors: loaded.errors,
    outputDir,
    successCount: loaded.filesRead - loaded.errors.length,
    failureCount: loaded.errors.length,
    failures: summarizeFailures(loaded.errors),
    progressClusters: draft.progressClusters,
    exercsieClusters: draft.exercsieClusters,
  };
}
