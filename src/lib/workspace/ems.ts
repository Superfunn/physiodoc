import type { InferableField } from "@/lib/workspace/clinical-inference";

export type EmsItemKey =
  | "lyingToSitting"
  | "sittingToLying"
  | "sittingToStanding"
  | "standing"
  | "gait"
  | "timedWalk"
  | "functionalReach";

export type EmsOption = {
  score: number;
  shortLabel: string;
  clinicalEn: string;
};

export type EmsItemDefinition = {
  key: EmsItemKey;
  titleZh: string;
  titleEn: string;
  maxScore: number;
  options: EmsOption[];
};

export type EmsBreakdown = Partial<Record<EmsItemKey, number>>;

/**
 * Official 7-item Elderly Mobility Scale (Smith, 1994) — Total 20 points.
 * Standard scale used in Hong Kong HA & ELCHK community physiotherapy.
 */
export const EMS_ITEMS: readonly EmsItemDefinition[] = [
  {
    key: "lyingToSitting",
    titleZh: "1. 躺 → 坐",
    titleEn: "Lying to Sitting",
    maxScore: 2,
    options: [
      { score: 2, shortLabel: "2分 獨立", clinicalEn: "Independent" },
      { score: 1, shortLabel: "1分 1人協助", clinicalEn: "Needs help of 1 person" },
      { score: 0, shortLabel: "0分 ≥2人協助", clinicalEn: "Needs help of 2+ people" },
    ],
  },
  {
    key: "sittingToLying",
    titleZh: "2. 坐 → 躺",
    titleEn: "Sitting to Lying",
    maxScore: 2,
    options: [
      { score: 2, shortLabel: "2分 獨立", clinicalEn: "Independent" },
      { score: 1, shortLabel: "1分 1人協助", clinicalEn: "Needs help of 1 person" },
      { score: 0, shortLabel: "0分 ≥2人協助", clinicalEn: "Needs help of 2+ people" },
    ],
  },
  {
    key: "sittingToStanding",
    titleZh: "3. 坐 → 企",
    titleEn: "Sitting to Standing",
    maxScore: 3,
    options: [
      { score: 3, shortLabel: "3分 獨立 (<3秒)", clinicalEn: "Independent in under 3s" },
      { score: 2, shortLabel: "2分 獨立 (≥3秒)", clinicalEn: "Independent in over 3s" },
      { score: 1, shortLabel: "1分 1人協助/提示", clinicalEn: "Needs help of 1 person (verbal/physical)" },
      { score: 0, shortLabel: "0分 ≥2人協助", clinicalEn: "Needs help of 2+ people" },
    ],
  },
  {
    key: "standing",
    titleZh: "4. 站立平衡",
    titleEn: "Standing",
    maxScore: 3,
    options: [
      { score: 3, shortLabel: "3分 無扶持可取物", clinicalEn: "Stands without support & able to reach" },
      { score: 2, shortLabel: "2分 無扶持企/取物需扶", clinicalEn: "Stands without support, needs support to reach" },
      { score: 1, shortLabel: "1分 需扶穩固物/助行器企", clinicalEn: "Stands, but needs support" },
      { score: 0, shortLabel: "0分 需他人扶持才企到", clinicalEn: "Stands only with physical help" },
    ],
  },
  {
    key: "gait",
    titleZh: "5. 步態 / 行走",
    titleEn: "Gait",
    maxScore: 3,
    options: [
      { score: 3, shortLabel: "3分 獨立 (±士的 stick)", clinicalEn: "Independent (+/- stick)" },
      { score: 2, shortLabel: "2分 獨立用架/四腳叉", clinicalEn: "Independent with frame / quadripod" },
      { score: 1, shortLabel: "1分 用助行器但不穩/需看顧", clinicalEn: "Mobile with walking aid but erratic/unsafe" },
      { score: 0, shortLabel: "0分 需他人扶持行/不能行", clinicalEn: "Needs physical help to walk / unable" },
    ],
  },
  {
    key: "timedWalk",
    titleZh: "6. 6米計時步行",
    titleEn: "Timed Walk (6m)",
    maxScore: 3,
    options: [
      { score: 3, shortLabel: "3分 <15秒", clinicalEn: "Under 15 seconds" },
      { score: 2, shortLabel: "2分 16–30秒", clinicalEn: "16–30 seconds" },
      { score: 1, shortLabel: "1分 >30秒", clinicalEn: "Over 30 seconds" },
      { score: 0, shortLabel: "0分 未能行完6米", clinicalEn: "Unable to cover 6 metres" },
    ],
  },
  {
    key: "functionalReach",
    titleZh: "7. 功能性前伸",
    titleEn: "Functional Reach",
    maxScore: 4,
    options: [
      { score: 4, shortLabel: "4分 >20 cm", clinicalEn: "Over 20 cm" },
      { score: 2, shortLabel: "2分 10–20 cm", clinicalEn: "10–20 cm" },
      { score: 0, shortLabel: "0分 <10 cm / 不能", clinicalEn: "Under 10 cm or unable" },
    ],
  },
] as const;

export function calculateEmsTotal(breakdown: EmsBreakdown): {
  total: number;
  answeredCount: number;
  isComplete: boolean;
  formatted: string;
} {
  let total = 0;
  let answeredCount = 0;
  for (const item of EMS_ITEMS) {
    const val = breakdown[item.key];
    if (typeof val === "number" && !Number.isNaN(val)) {
      total += val;
      answeredCount += 1;
    }
  }
  return {
    total,
    answeredCount,
    isComplete: answeredCount === EMS_ITEMS.length,
    formatted: `${total}/20`,
  };
}

export function interpretEmsScore(total: number): string {
  if (total >= 14) return "14–20分：家居日常活動大致獨立安全";
  if (total >= 10) return "10–13分：邊緣水平（轉移／步行可能需監督或少許協助）";
  return "0–9分：高度依賴／跌倒風險高（日常轉移及活動需協助）";
}

/**
 * Pre-populates known EMS items from existing Progress fields so the clinician only needs
 * to click 1–2 remaining items (like 6m walk & Functional Reach) to get the exact /20 score.
 */
export function suggestEmsFromFields(fields: ReadonlyArray<InferableField>): EmsBreakdown {
  const byNorm = new Map<string, string>();
  for (const field of fields) {
    const k = field.label.trim().toLowerCase();
    const v = (field.content ?? "").trim();
    if (v) byNorm.set(k, v);
  }

  const suggestion: EmsBreakdown = {};
  const bed = `${byNorm.get("bed mobility") ?? ""} ${byNorm.get("lying<> sitting") ?? ""} ${byNorm.get("turning") ?? ""}`.toLowerCase();
  const transfer = `${byNorm.get("transfer") ?? ""}`.toLowerCase();
  const sts = `${byNorm.get("sitting<>standing") ?? ""} ${byNorm.get("transfer") ?? ""}`.toLowerCase();
  const standStatic = (byNorm.get("standing balance (static)") ?? "").toLowerCase();
  const standDynamic = (byNorm.get("standing balance (dynamic)") ?? "").toLowerCase();
  const standingBal = [byNorm.get("standing balance") ?? "", standStatic, standDynamic]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const walking = `${byNorm.get("indoor") ?? ""} ${byNorm.get("walking") ?? ""}`.toLowerCase();

  // 1 & 2: Lying <-> Sitting
  if (/\bindependent\b/.test(bed) || (/\bindependent\b/.test(transfer) && !bed.trim())) {
    suggestion.lyingToSitting = 2;
    suggestion.sittingToLying = 2;
  } else if (/\b(?:1\s*(?:mild|min|mod|max)?\s*a|sba|supervis)\b/.test(bed)) {
    suggestion.lyingToSitting = 1;
    suggestion.sittingToLying = 1;
  } else if (/\b(?:2\s*(?:mild|min|mod|max)?\s*a|dependent|bedbound)\b/.test(bed)) {
    suggestion.lyingToSitting = 0;
    suggestion.sittingToLying = 0;
  }

  // 3: Sitting to Standing
  if (/\b(?:independent|as usual|unaided)\b/.test(sts) && !/\b(?:assist|sba|supervis|mod a|max a|mild a)\b/.test(sts)) {
    // Conservative default 2 (>3s) for frail elderly unless clinician taps 3 (<3s)
    suggestion.sittingToStanding = /\bgood\b/.test(standingBal) ? 3 : 2;
  } else if (/\b(?:1\s*(?:mild|min|mod)?\s*a|sba|supervis|verbal)\b/.test(sts)) {
    suggestion.sittingToStanding = 1;
  } else if (/\b(?:2\s*(?:mod|max)?\s*a|dependent|unable)\b/.test(sts)) {
    suggestion.sittingToStanding = 0;
  }

  // 4: Standing balance (supports both split Static/Dynamic fields and legacy single field)
  if (/\b(?:unable|dependent|2\s*(?:mod|max)?\s*a|mod\s*a|max\s*a|physical\s+help)\b/.test(standingBal)) {
    suggestion.standing = 0;
  } else if (standStatic && standDynamic) {
    if (/\b(?:good|sat)\b/.test(standStatic)) {
      suggestion.standing = /\bgood\b/.test(standDynamic) ? 3 : 2;
    } else if (/\b(?:fair|poor)\b/.test(standStatic)) {
      suggestion.standing = 1;
    }
  } else if (/\bgood\b/.test(standingBal) && !/\bpoor|fair\b/.test(standingBal)) {
    suggestion.standing = 3;
  } else if (/\bsat\b/.test(standingBal) && !/\bpoor\b/.test(standingBal)) {
    suggestion.standing = 2;
  } else if (/\b(?:fair|poor)\b/.test(standingBal)) {
    suggestion.standing = 1;
  }

  // 5: Gait
  if (walking) {
    if (/\b(?:wc|wheelchair|non-walker|unable|dependent|mod a|max a)\b/.test(walking)) {
      suggestion.gait = 0;
    } else if (/\b(?:sba|supervis|cga|contact guard|1\s*mild\s*a|min\s*a|erratic|unsteady)\b/.test(walking)) {
      suggestion.gait = 1;
    } else if (/\b(?:quad|quadripod|frame|rollator)\b/.test(walking)) {
      suggestion.gait = 2;
    } else if (/\b(?:unaided|without aid|stick|independent)\b/.test(walking)) {
      suggestion.gait = 3;
    }
  }

  return suggestion;
}

export function parseEmsTotalText(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2})\s*\/\s*20\b/);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return num >= 0 && num <= 20 ? num : null;
}
