export function corpusLines(input: {
  skipped: boolean;
  success?: number;
  failure?: number;
  failures?: Record<string, number>;
  progressClusters?: number;
  exercsieClusters?: number;
}): string[] {
  if (input.skipped) return ["病歷抽取：已跳過（raw-corpus/progress 與 raw-corpus/exercsie 沒有檔案）"];
  const reasons = Object.entries(input.failures ?? {})
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${reason} ${count}`)
    .join("，");
  const failure = reasons ? `${input.failure ?? 0}（${reasons}）` : String(input.failure ?? 0);
  return [
    `病歷抽取：成功 ${input.success ?? 0}，失敗 ${failure}，獨立病人群組 Progress ${input.progressClusters ?? 0}、Exercsie ${input.exercsieClusters ?? 0}`,
    "草稿已寫入。請在本機覆核後才改名為 SKILL.md。",
  ];
}

export function templateLines(input: { skipped: boolean; success?: number; failure?: number; cropImages?: number }): string[] {
  if (input.skipped) return ["運動母版：已跳過（raw-templates 沒有 .docx）"];
  return [
    `運動母版：成功 ${input.success ?? 0}，失敗 ${input.failure ?? 0}，乾淨母版 ${input.success ?? 0}，圖片裁切警告 ${input.cropImages ?? 0}`,
  ];
}
