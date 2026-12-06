import { buildEquipmentRemarkSegments } from "@/lib/exercise/equipment";

const LATERALITY_RELEVANT_CONDITION_RE =
  /中風|腦血管|梗塞|出血|偏癱|半身不遂|骨折|骨裂|換骹|關節置換|術後|截肢|脫骹|脫臼|韌帶|半月板|\b(?:cva|stroke|ich|tia|hemipleg\w*|hemipares\w*|fracture|fx|#|\borif\b|\bthr\b|\bthra\b|\btkr\b|\btkra\b|\bama\b|amputat\w*|post[-\s]?op)\b/i;

/**
 * Returns true only when `side` is explicitly specified (not `未指定`) AND the case involves a
 * unilateral/orthopaedic/neurological condition such as stroke or fracture where affected side belongs in Remarks.
 */
export function shouldShowAffectedSideInRemarks(input: {
  side?: string;
  diagnosis?: string;
  clinicalContext?: string;
}): boolean {
  const cleanSide = input.side?.trim() ?? "";
  if (!cleanSide || cleanSide === "未指定") return false;
  const textToCheck = `${input.diagnosis ?? ""} ${input.clinicalContext ?? ""}`.trim();
  if (!textToCheck) return false;
  return LATERALITY_RELEVANT_CONDITION_RE.test(textToCheck);
}

export function buildStructuredRemarks(input: {
  diagnosis?: string;
  side?: string;
  clinicalContext?: string;
  weightBearing?: string;
  assistance?: string;
  bandColor?: string;
  sandbagWeight?: string;
  customRemark?: string;
}): string {
  const cleanSide = input.side?.trim() ?? "";
  const sideSegment = shouldShowAffectedSideInRemarks(input) ? `患側${cleanSide}` : "";

  const clinicalParts = [
    input.diagnosis,
    sideSegment,
    input.weightBearing,
    input.assistance,
  ]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part && part !== "未指定");

  const equipmentParts = buildEquipmentRemarkSegments({
    bandColor: input.bandColor,
    sandbagWeight: input.sandbagWeight,
  });

  const cleanCustom = (input.customRemark ?? "")
    .trim()
    .replace(/^[;；,，\s]+|[;；\s]+$/g, "");

  const sections: string[] = [];
  if (clinicalParts.length > 0) sections.push(clinicalParts.join("，"));
  sections.push(...equipmentParts);
  if (cleanCustom) sections.push(cleanCustom);
  return sections.join("；");
}

export const SAFETY_SENTENCE = "運動期間如有頭暈、胸悶或劇痛請立即停止並休息，注意防跌。";
