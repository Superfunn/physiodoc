import { inferMfacFromMobility, type InferableField } from "@/lib/workspace/clinical-inference";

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

export type EmsItemSource = "direct" | "estimated";

export type EmsInferenceResult = {
  breakdown: EmsBreakdown;
  sources: Partial<Record<EmsItemKey, EmsItemSource>>;
  explicitNoteTotal: number | null;
};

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

const PENDING_PLACEHOLDER_RE = /\[(?:待確認|待填寫|TODO|待填)[^\]]*\]|_{3,}/gi;

const MOBILITY_EVIDENCE_LABELS = new Set([
  "bed mobility",
  "turning",
  "bridging",
  "transfer",
  "lying<> sitting",
  "lying<>sitting",
  "lying <> sitting",
  "bed<> chair",
  "bed<>chair",
  "bed <> chair",
  "sitting<>standing",
  "sitting <> standing",
  "sit<>stand",
  "sit <> stand",
  "toilet",
  "toileting",
  "toilet transfer",
  "sitting balance",
  "sitting balance (static)",
  "sitting balance (dynamic)",
  "standing balance",
  "standing balance (static)",
  "standing balance (dynamic)",
  "walking",
  "indoor",
  "outdoor",
  "mfac",
]);

const TWO_PERSON_OR_DEPENDENT_RE =
  /\b(?:[23]\s*(?:p(?:erson)?\s*)?(?:min\.?|mild|mod\.?|max\.?|total)?\s*(?:a\b|assist\w*)|dependent|bedbound|bed[- ]?ridden|hoist|lifter|unable|non[- ]?standing|lyer)\b|兩人|2人|扶抱|吊機|臥床|不能/i;

const ONE_PERSON_OR_SUPERVISION_RE =
  /\b(?:1\s*(?:p(?:erson)?\s*)?(?:min\.?|mild|mod\.?|max\.?)?\s*(?:a\b|assist\w*)|(?:min\.?|mild|mod\.?|max\.?|minimal|moderate|maximal)\s*(?:a\b|assist\w*)|cga|contact\s+guard\w*|close\s+guard\w*|light\s+touch|hand[- ]held|sba|standby|supervis\w*|verbal\s*(?:cue\w*|prompt\w*)?|prompt\w*)\b|1人|一人|輕扶|少許協助|中度協助|高度協助|監督|看顧|口頭提示/i;

const PHYSICAL_WALK_ASSIST_RE =
  /\b(?:[123]\s*(?:p(?:erson)?\s*)?(?:min\.?|mild|mod\.?|max\.?|total)?\s*(?:a\b|assist\w*)|(?:min\.?|mild|mod\.?|max\.?|minimal|moderate|maximal|total)\s*(?:a\b|assist\w*)|cga|contact\s+guard\w*|light\s+touch|hand[- ]held|physical\s+(?:help|assist\w*)|dependent)\b|輕扶|少許協助|中度協助|高度協助|兩人協助|扶行|需人扶/i;

const HEAVY_WALK_ASSIST_RE =
  /\b(?:[23]\s*(?:p(?:erson)?\s*)?(?:min\.?|mild|mod\.?|max\.?|total)?\s*(?:a\b|assist\w*)|(?:mod\.?|max\.?|moderate|maximal|total)\s*(?:a\b|assist\w*)|1\s*(?:mod\.?|max\.?)\s*a\b|dependent|hoist|lifter)\b|中度協助|高度協助|兩人協助/i;

const SUPERVISED_OR_ERRATIC_WALK_RE =
  /\b(?:sba|standby|supervis\w*|close\s+guard\w*|verbal\s*(?:cue\w*|prompt\w*)?|erratic|unsafe|unsteady)\b|監督|看顧|口頭提示|唔穩|不穩/i;

const NON_WALKER_RE =
  /\b(?:wc|w\/c|wheelchair|chairbound|non[- ]?walker|unable\s+to\s+walk|nil\s+walk\w*|not\s+walk\w*|bedbound|bed[- ]?ridden|lyer|sitter)\b|輪椅|不能行|長期臥床/i;

const OUTDOOR_NON_WALK_ONLY_RE =
  /\b(?:wc|w\/c|wheelchair|no\s+attempt|nil|indoor\s+only|not\s+applicable|n\/a|seldom\s+go\s+out)\b|輪椅|無出街|唔出街/i;

const INDEPENDENT_RE =
  /\b(?:independent\w*|indep\b|as\s+usual|unaided|without\s+(?:aid|assist\w*)|no\s+assist\w*|by\s+(?:him|her|my|them)?self|self)\b|獨立|自己|自行/i;

const POSITIVE_WALK_RE =
  /\b(?:walk\w*|ambulat\w*|unaided|independent\w*|indep\b|stick|cane|quad|quadripod|frame|rollator|zimmer|crutch\w*)\b|行出街|落街行|室內行|自己行|步行|四腳叉|助行架|拐杖|士的/i;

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

function cleanFieldValue(raw: string | undefined): string {
  if (!raw) return "";
  return raw.replace(PENDING_PLACEHOLDER_RE, " ").replace(/\s+/g, " ").trim();
}

function stripNegatedAids(text: string): string {
  return text.replace(
    /\b(?:without|no|nil)\s+(?:any\s+)?(?:walking\s+)?(?:aid\w*|stick\w*|cane\w*|quad\w*|quadripod\w*|frame\w*|rollator\w*|zimmer\w*|crutch\w*)\b/gi,
    "unaided",
  );
}

function detectAidFlags(rawText: string): {
  usesFrame: boolean;
  usesQuad: boolean;
  usesStickOrCrutch: boolean;
} {
  const cleaned = stripNegatedAids(rawText);
  const usesFrame =
    /\b(?:(?:walking|zimmer|gutter|wheeled|reciprocal|folding)\s+)?frame\b|\brollator\b|\bzimmer\b|(?:有轆)?助行架|四腳架/i.test(
      cleaned,
    );
  const usesQuad = /\b(?:quad|quadripod|4[- ]?point\s+cane)\b|四腳叉/i.test(cleaned);
  const usesStickOrCrutch =
    /\b(?:stick|cane|hiking\s+pole|umbrella|crutch\w*)\b|拐杖|士的|手杖/i.test(cleaned);
  return { usesFrame, usesQuad, usesStickOrCrutch };
}

/**
 * Extracts an explicitly documented EMS total score (0–20) from raw consult notes
 * (e.g. "EMS 16/20", "EMS: 15", "EMS 14分"), preferring the LATEST occurrence in the note
 * so clinician updates at the bottom override older copied medical record scores.
 */
export function parseExplicitEmsFromNote(note?: string): number | null {
  const text = (note ?? "").trim();
  if (!text) return null;
  const regex =
    /\bems\s*(?:score\s*)?(?:[:：=]\s*(\d{1,2})(?:\s*\/\s*20)?|(\d{1,2})\s*\/\s*20|(\d{1,2})\s*分)(?=$|[\s,，;；.。)）\]])/gi;
  let latest: number | null = null;
  for (const match of text.matchAll(regex)) {
    const rawNum = match[1] ?? match[2] ?? match[3];
    if (!rawNum) continue;
    const num = Number.parseInt(rawNum, 10);
    if (num >= 0 && num <= 20) {
      latest = num;
    }
  }
  return latest;
}

function parseExplicitStsSpeedScore(text: string): number | null {
  if (!text) return null;
  const matches: Array<{ index: number; score: number }> = [];
  for (const m of text.matchAll(/<\s*3\s*(?:s|sec|secs|seconds?|秒)|under\s+3\s*(?:s|sec|seconds?)|3\s*秒(?:內|以內)/gi)) {
    matches.push({ index: m.index ?? 0, score: 3 });
  }
  for (const m of text.matchAll(/(?:>=|≥|>|over)\s*3\s*(?:s|sec|secs|seconds?|秒)|(?:超過|多過)\s*3\s*秒/gi)) {
    matches.push({ index: m.index ?? 0, score: 2 });
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.index - b.index);
  return matches[matches.length - 1]!.score;
}

function parseExplicitTimedWalkScore(text: string): number | null {
  if (!text) return null;
  const matches: Array<{ index: number; score: number }> = [];
  for (const m of text.matchAll(/(?:未能(?:行完)?|不能(?:行完)?|unable\s+to\s+(?:cover|complete|walk))\s*6\s*(?:m\b|metres?|meters?|米)/gi)) {
    matches.push({ index: m.index ?? 0, score: 0 });
  }
  for (const m of text.matchAll(/(?:\b6\s*(?:m\b|metres?|meters?)|6\s*米)[^.\n;；]{0,20}(?:<\s*15\s*(?:s|sec|secs|seconds?|秒)|under\s+15\s*(?:s|sec))/gi)) {
    matches.push({ index: m.index ?? 0, score: 3 });
  }
  for (const m of text.matchAll(/(?:\b6\s*(?:m\b|metres?|meters?)|6\s*米)[^.\n;；]{0,20}(?:1[56]\s*[-–~至]\s*30\s*(?:s|sec|secs|seconds?|秒))/gi)) {
    matches.push({ index: m.index ?? 0, score: 2 });
  }
  for (const m of text.matchAll(/(?:\b6\s*(?:m\b|metres?|meters?)|6\s*米)[^.\n;；]{0,20}(?:>\s*30\s*(?:s|sec|secs|seconds?|秒)|over\s+30\s*(?:s|sec))/gi)) {
    matches.push({ index: m.index ?? 0, score: 1 });
  }
  for (const m of text.matchAll(
    /(?:\b6\s*(?:m\b|metres?|meters?)|6\s*米)\s*(?:timed?\s*walk\w*|walk\w*|gait|步行|計時|行)?\s*[:：=-]?\s*(?:約\s*|~)?(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?|秒)/gi,
  )) {
    const secs = Number.parseFloat(m[1] ?? "");
    if (Number.isFinite(secs) && secs > 0) {
      matches.push({ index: m.index ?? 0, score: secs <= 15 ? 3 : secs <= 30 ? 2 : 1 });
    }
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.index - b.index);
  return matches[matches.length - 1]!.score;
}

function parseExplicitFunctionalReachScore(text: string): number | null {
  if (!text) return null;
  const matches: Array<{ index: number; score: number }> = [];
  for (const m of text.matchAll(/(?:\bfunctional\s+reach\b|\bfr\b|功能性前伸|前伸測試|前伸)[^.\n;；]{0,16}(?:>\s*20\s*cm|over\s+20\s*cm)/gi)) {
    matches.push({ index: m.index ?? 0, score: 4 });
  }
  for (const m of text.matchAll(/(?:\bfunctional\s+reach\b|\bfr\b|功能性前伸|前伸測試|前伸)[^.\n;；]{0,16}(?:10\s*[-–~至]\s*20\s*cm)/gi)) {
    matches.push({ index: m.index ?? 0, score: 2 });
  }
  for (const m of text.matchAll(/(?:\bfunctional\s+reach\b|\bfr\b|功能性前伸|前伸測試|前伸)[^.\n;；]{0,16}(?:<\s*10\s*cm|under\s+10\s*cm|unable|不能)/gi)) {
    matches.push({ index: m.index ?? 0, score: 0 });
  }
  for (const m of text.matchAll(
    /(?:\bfunctional\s+reach\b|\bfr\b|功能性前伸|前伸測試|前伸)\s*[:：=-]?\s*(?:約\s*|~)?(\d+(?:\.\d+)?)\s*cm\b/gi,
  )) {
    const cm = Number.parseFloat(m[1] ?? "");
    if (Number.isFinite(cm) && cm >= 0) {
      matches.push({ index: m.index ?? 0, score: cm > 20 ? 4 : cm >= 10 ? 2 : 0 });
    }
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.index - b.index);
  return matches[matches.length - 1]!.score;
}

function scoreTwoPointTransfer(text: string): number | null {
  if (!text) return null;
  if (TWO_PERSON_OR_DEPENDENT_RE.test(text)) return 0;
  if (ONE_PERSON_OR_SUPERVISION_RE.test(text)) return 1;
  if (INDEPENDENT_RE.test(text)) return 2;
  return null;
}

/**
 * Infers all 7 EMS items (/20) from structured Progress fields and optional raw note measurements,
 * distinguishing `"direct"` (explicitly backed by documented field/measurement) from `"estimated"`
 * (clinically inferred from overall functional mobility tier).
 *
 * Clinical tier targets (Hong Kong community physiotherapy HBT consensus):
 * - Unaided outdoor independent walker (MFAC VII): 18–20/20
 * - Stick outdoor independent walker (MFAC VII): 17–18/20
 * - Indoor independent walker with stick / quad (MFAC VI): 14–16/20
 * - Indoor independent walker with frame / rollator (MFAC VI, Standing balance poor): 10–11/20
 * - Supervised walker (SBA, MFAC V): 7–9/20
 * - Physically assisted walker (CGA / 1 mild A / 1 mod A, MFAC III–IV): ≤5/20
 * - Non-walker / chairbound / bedbound (Sitter / Lyer): 0–3/20
 */
export function inferEmsFromClinicalProfile(
  fields: ReadonlyArray<InferableField>,
  options?: { note?: string },
): EmsInferenceResult {
  const explicitNoteTotal = parseExplicitEmsFromNote(options?.note);
  const byNorm = new Map<string, string>();
  let hasMobilityFieldEvidence = false;

  for (const field of fields) {
    const k = field.label.trim().replace(/\s+/g, " ").toLowerCase();
    const v = cleanFieldValue(field.content);
    if (!v) continue;
    byNorm.set(k, v);
    if (MOBILITY_EVIDENCE_LABELS.has(k)) {
      hasMobilityFieldEvidence = true;
    }
  }

  const getFirst = (...keys: string[]) => {
    for (const k of keys) {
      const val = byNorm.get(k);
      if (val) return val;
    }
    return "";
  };

  const measurementSearchPool = [
    options?.note ?? "",
    getFirst("sitting<>standing", "sitting <> standing", "sit<>stand", "sit <> stand"),
    getFirst("indoor"),
    getFirst("walking"),
    getFirst("endurance"),
    getFirst("special test"),
    getFirst("standing balance", "standing balance (dynamic)"),
  ]
    .filter(Boolean)
    .join("\n");

  const explicitStsSpeed = parseExplicitStsSpeedScore(
    [getFirst("sitting<>standing", "sitting <> standing", "sit<>stand"), options?.note ?? ""].join(" "),
  );
  const explicitTimedWalk = parseExplicitTimedWalkScore(measurementSearchPool);
  const explicitFr = parseExplicitFunctionalReachScore(measurementSearchPool);

  if (
    !hasMobilityFieldEvidence &&
    explicitTimedWalk === null &&
    explicitFr === null &&
    explicitStsSpeed === null
  ) {
    return { breakdown: {}, sources: {}, explicitNoteTotal };
  }

  const lyingSitting = getFirst("lying<> sitting", "lying<>sitting", "lying <> sitting");
  const bedMobility = getFirst("bed mobility");
  const turning = getFirst("turning");
  const bridging = getFirst("bridging");
  const transfer = getFirst("transfer");
  const bedChair = getFirst("bed<> chair", "bed<>chair", "bed <> chair");
  const sts = getFirst("sitting<>standing", "sitting <> standing", "sit<>stand", "sit <> stand");
  const standStatic = getFirst("standing balance (static)").toLowerCase();
  const standDynamic = getFirst("standing balance (dynamic)").toLowerCase();
  const standSingle = getFirst("standing balance").toLowerCase();
  const standingBal = [standSingle, standStatic, standDynamic].filter(Boolean).join(" ");
  const indoor = getFirst("indoor");
  const walkingHeader = getFirst("walking");
  const outdoor = getFirst("outdoor");
  const rawMfac = getFirst("mfac");
  const effectiveMfac = (rawMfac || inferMfacFromMobility(fields)).trim();

  const indoorWalk = indoor || walkingHeader;
  const isOutdoorIndependent =
    (Boolean(outdoor) &&
      POSITIVE_WALK_RE.test(outdoor) &&
      !NON_WALKER_RE.test(outdoor) &&
      !OUTDOOR_NON_WALK_ONLY_RE.test(outdoor) &&
      !SUPERVISED_OR_ERRATIC_WALK_RE.test(outdoor) &&
      !PHYSICAL_WALK_ASSIST_RE.test(outdoor)) ||
    /^(?:vii|7)$/i.test(effectiveMfac);

  const primaryWalk =
    indoorWalk ||
    (outdoor && !OUTDOOR_NON_WALK_ONLY_RE.test(outdoor) ? outdoor : "");

  const primaryAids = detectAidFlags(primaryWalk);
  const outdoorAids = detectAidFlags(outdoor);
  const usesFrame = primaryAids.usesFrame || (!indoorWalk && isOutdoorIndependent && outdoorAids.usesFrame);
  const usesQuad = primaryAids.usesQuad || (!indoorWalk && isOutdoorIndependent && outdoorAids.usesQuad);
  const usesStickOrCrutch = primaryAids.usesStickOrCrutch;

  const isBedbound =
    /\b(?:bedbound|bed[- ]?ridden|lyer|unable\s+to\s+sit)\b|長期臥床|不能坐/i.test(
      `${bedMobility} ${lyingSitting} ${transfer} ${indoorWalk} ${effectiveMfac}`,
    ) || /^(?:i|1|lyer)$/i.test(effectiveMfac);

  const isNonWalker =
    isBedbound ||
    (Boolean(indoorWalk) && NON_WALKER_RE.test(indoorWalk)) ||
    (!primaryWalk && /^(?:ii|2|sitter|i|1|lyer)$/i.test(effectiveMfac)) ||
    (!primaryWalk &&
      !isOutdoorIndependent &&
      Boolean(transfer || sts || bedChair) &&
      /\b(?:hoist|lifter|chairbound|non[- ]?walker)\b/i.test(`${transfer} ${sts} ${bedChair}`));

  const needsPhysicalHelpToWalk =
    !isNonWalker &&
    ((Boolean(primaryWalk) && PHYSICAL_WALK_ASSIST_RE.test(primaryWalk)) ||
      (!primaryWalk && /^(?:iii|iv|3|4)$/i.test(effectiveMfac)));

  const needsHeavyWalkAssist =
    needsPhysicalHelpToWalk &&
    ((Boolean(primaryWalk) && HEAVY_WALK_ASSIST_RE.test(primaryWalk)) ||
      /^(?:iii|3)$/i.test(effectiveMfac));

  const needsSupervisionOrErraticWalk =
    !isNonWalker &&
    !needsPhysicalHelpToWalk &&
    ((Boolean(primaryWalk) && SUPERVISED_OR_ERRATIC_WALK_RE.test(primaryWalk)) ||
      (!primaryWalk && /^(?:v|5)$/i.test(effectiveMfac)));

  const isIndependentLevelWalker =
    !isNonWalker &&
    !needsPhysicalHelpToWalk &&
    !needsSupervisionOrErraticWalk &&
    (isOutdoorIndependent ||
      /^(?:vi|vii|6|7)$/i.test(effectiveMfac) ||
      (Boolean(primaryWalk) && POSITIVE_WALK_RE.test(primaryWalk)));

  const breakdown: EmsBreakdown = {};
  const sources: Partial<Record<EmsItemKey, EmsItemSource>> = {};

  // 1 & 2: Lying <-> Sitting (0–2 each)
  const directLyingSitScore = scoreTwoPointTransfer(lyingSitting) ?? scoreTwoPointTransfer(bedMobility);
  if (directLyingSitScore !== null) {
    breakdown.lyingToSitting = directLyingSitScore;
    breakdown.sittingToLying = directLyingSitScore;
    sources.lyingToSitting = "direct";
    sources.sittingToLying = "direct";
  } else {
    const turningOrBridging = `${turning} ${bridging}`.trim();
    const turnAssistScore =
      turningOrBridging && (TWO_PERSON_OR_DEPENDENT_RE.test(turningOrBridging) || ONE_PERSON_OR_SUPERVISION_RE.test(turningOrBridging))
        ? scoreTwoPointTransfer(turningOrBridging)
        : null;
    const transferFallbackScore =
      scoreTwoPointTransfer(bedChair) ?? scoreTwoPointTransfer(transfer) ?? scoreTwoPointTransfer(sts);

    let inferredBedScore: number;
    if (turnAssistScore !== null) {
      inferredBedScore = turnAssistScore;
    } else if (transferFallbackScore !== null) {
      inferredBedScore = transferFallbackScore;
    } else if (isBedbound) {
      inferredBedScore = 0;
    } else if (isNonWalker || needsPhysicalHelpToWalk) {
      inferredBedScore = 1;
    } else {
      inferredBedScore = 2;
    }
    breakdown.lyingToSitting = inferredBedScore;
    breakdown.sittingToLying = inferredBedScore;
    sources.lyingToSitting = turnAssistScore !== null ? "direct" : "estimated";
    sources.sittingToLying = turnAssistScore !== null ? "direct" : "estimated";
  }

  // 3: Sitting to Standing (0–3)
  const stsText = sts || transfer || bedChair;
  if (stsText && TWO_PERSON_OR_DEPENDENT_RE.test(stsText)) {
    breakdown.sittingToStanding = 0;
    sources.sittingToStanding = "direct";
  } else if (stsText && ONE_PERSON_OR_SUPERVISION_RE.test(stsText)) {
    breakdown.sittingToStanding = 1;
    sources.sittingToStanding = "direct";
  } else if (explicitStsSpeed !== null) {
    breakdown.sittingToStanding = explicitStsSpeed;
    sources.sittingToStanding = "direct";
  } else if (stsText && INDEPENDENT_RE.test(stsText)) {
    const hasFrameOrSlowInSts =
      detectAidFlags(stsText).usesFrame ||
      usesFrame ||
      usesQuad ||
      /\bslow\w*\b|慢/i.test(stsText);
    const fastIndependentSts =
      !hasFrameOrSlowInSts &&
      ((isOutdoorIndependent &&
        !outdoorAids.usesFrame &&
        !outdoorAids.usesQuad &&
        !/\b(?:fair|poor)\b/.test(standingBal)) ||
        (/\bgood\b/.test(standingBal) && !/\b(?:fair|poor)\b/.test(standingBal)));
    breakdown.sittingToStanding = fastIndependentSts ? 3 : 2;
    sources.sittingToStanding = detectAidFlags(stsText).usesFrame ? "direct" : "estimated";
  } else {
    if (isBedbound || isNonWalker) {
      breakdown.sittingToStanding = 0;
    } else if (needsPhysicalHelpToWalk || needsSupervisionOrErraticWalk) {
      breakdown.sittingToStanding = 1;
    } else if (
      isOutdoorIndependent &&
      !usesFrame &&
      !usesQuad &&
      !outdoorAids.usesFrame &&
      !outdoorAids.usesQuad &&
      !/\b(?:fair|poor)\b/.test(standingBal)
    ) {
      breakdown.sittingToStanding = 3;
    } else {
      breakdown.sittingToStanding = 2;
    }
    sources.sittingToStanding = "estimated";
  }

  // 4: Standing balance (0–3)
  if (standingBal) {
    if (/\b(?:unable|dependent|2\s*(?:mod|max)?\s*a|mod\.?\s*a|max\.?\s*a|physical\s+help)\b/.test(standingBal)) {
      breakdown.standing = 0;
      sources.standing = "direct";
    } else if (usesFrame) {
      breakdown.standing = 1;
      sources.standing = "direct";
    } else if (standStatic && standDynamic) {
      if (/\b(?:good|sat)\b/.test(standStatic)) {
        breakdown.standing = /\bgood\b/.test(standDynamic) ? 3 : 2;
      } else {
        breakdown.standing = 1;
      }
      sources.standing = "direct";
    } else if (/\bgood\b/.test(standingBal) && !/\b(?:poor|fair)\b/.test(standingBal)) {
      breakdown.standing = 3;
      sources.standing = "direct";
    } else if (/\bsat\b/.test(standingBal) && !/\bpoor\b/.test(standingBal)) {
      breakdown.standing = 2;
      sources.standing = "direct";
    } else if (/\b(?:fair|poor)\b/.test(standingBal)) {
      breakdown.standing = 1;
      sources.standing = "direct";
    }
  }

  if (typeof breakdown.standing !== "number") {
    if (isNonWalker || needsHeavyWalkAssist) {
      breakdown.standing = 0;
    } else if (usesFrame || needsPhysicalHelpToWalk || needsSupervisionOrErraticWalk) {
      breakdown.standing = 1;
    } else if (isOutdoorIndependent && !outdoorAids.usesFrame && !outdoorAids.usesQuad && !usesQuad) {
      breakdown.standing = 3;
    } else if (isIndependentLevelWalker) {
      breakdown.standing = 2;
    } else {
      breakdown.standing = 1;
    }
    sources.standing = "estimated";
  }

  // 5: Gait (0–3)
  const hasDirectWalkField = Boolean(indoorWalk || (outdoor && !OUTDOOR_NON_WALK_ONLY_RE.test(outdoor)));
  if (isNonWalker || needsPhysicalHelpToWalk) {
    breakdown.gait = 0;
    sources.gait = hasDirectWalkField ? "direct" : "estimated";
  } else if (needsSupervisionOrErraticWalk) {
    breakdown.gait = 1;
    sources.gait = hasDirectWalkField ? "direct" : "estimated";
  } else if (isIndependentLevelWalker) {
    breakdown.gait = usesFrame || usesQuad ? 2 : 3;
    sources.gait = hasDirectWalkField ? "direct" : "estimated";
  } else {
    breakdown.gait = breakdown.standing >= 2 ? 2 : 0;
    sources.gait = "estimated";
  }

  // 6: Timed Walk 6m (0–3)
  if (explicitTimedWalk !== null) {
    breakdown.timedWalk = explicitTimedWalk;
    sources.timedWalk = "direct";
  } else {
    if (breakdown.gait === 0 || isNonWalker || needsPhysicalHelpToWalk) {
      breakdown.timedWalk = 0;
    } else if (breakdown.gait === 1 || needsSupervisionOrErraticWalk) {
      breakdown.timedWalk = 1;
    } else if (isOutdoorIndependent && !outdoorAids.usesFrame && !outdoorAids.usesQuad && !usesFrame && !usesQuad) {
      breakdown.timedWalk = 3;
    } else if (usesFrame && /\b(?:very\s+slow|slow|short\s+distance)\b|好慢|行得慢/i.test(primaryWalk)) {
      breakdown.timedWalk = 1;
    } else {
      breakdown.timedWalk = 2;
    }
    sources.timedWalk = "estimated";
  }

  // 7: Functional Reach (0–4: 4 = >20cm, 2 = 10–20cm, 0 = <10cm / unable)
  if (explicitFr !== null) {
    breakdown.functionalReach = explicitFr;
    sources.functionalReach = "direct";
  } else {
    const coText = getFirst("c/o", "chief complaint", "complaint").toLowerCase();
    const fallText = getFirst("hx of fall", "近半年跌倒").toLowerCase();
    const hasWeaknessOrFallCaution =
      /\b(?:weak\w*|decondition\w*|dizz\w*|imbalance|unsteady)\b|無力|腳軟|頭暈/i.test(coText) ||
      (Boolean(fallText) && !/^(?:nil|no|none|0|無)$/i.test(fallText));
    const isUnaidedOutdoorWalker =
      isOutdoorIndependent &&
      !usesFrame &&
      !usesQuad &&
      !usesStickOrCrutch &&
      !outdoorAids.usesFrame &&
      !outdoorAids.usesQuad &&
      !outdoorAids.usesStickOrCrutch;

    if (
      (breakdown.standing ?? 0) <= 1 ||
      usesFrame ||
      isNonWalker ||
      needsPhysicalHelpToWalk ||
      needsSupervisionOrErraticWalk
    ) {
      breakdown.functionalReach = 0;
    } else if (isUnaidedOutdoorWalker) {
      const topReach =
        /\bgood\b/.test(standDynamic) ||
        (breakdown.standing === 3 && !hasWeaknessOrFallCaution && !/\b(?:sat|fair)\b/.test(standingBal));
      breakdown.functionalReach = topReach ? 4 : 2;
    } else if (isOutdoorIndependent && /\bgood\b/.test(standDynamic)) {
      breakdown.functionalReach = 4;
    } else {
      breakdown.functionalReach = 2;
    }
    sources.functionalReach = "estimated";
  }

  return {
    breakdown,
    sources,
    explicitNoteTotal,
  };
}

/**
 * Convenience wrapper returning the 7-item EMS breakdown map from Progress fields.
 */
export function suggestEmsFromFields(
  fields: ReadonlyArray<InferableField>,
  options?: { note?: string },
): EmsBreakdown {
  return inferEmsFromClinicalProfile(fields, options).breakdown;
}

export function buildNearbyEmsOptions(centerTotal: number): string[] {
  const candidates = [
    centerTotal,
    centerTotal + 2,
    centerTotal + 1,
    centerTotal - 1,
    centerTotal - 2,
    18,
    16,
    14,
    11,
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of candidates) {
    if (n < 0 || n > 20) continue;
    const formatted = `${n}/20`;
    if (seen.has(formatted)) continue;
    seen.add(formatted);
    out.push(formatted);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Deterministically populates or corrects the `EMS` field on AI-drafted / pasted fields:
 * 1. Respects an explicit clinician-documented EMS score in `note` (e.g. "EMS 15/20").
 * 2. Otherwise calculates all 7 EMS items from the clinical profile and sets `EMS` to `X/20`
 *    (preventing LLM low-score hallucinations such as <13/20 for outdoor independent walkers).
 * 3. Leaves `EMS` blank when zero mobility/balance/transfer evidence exists in the case.
 */
export function applyAutoEmsToDraftFields<
  T extends InferableField & { suggestedOptions?: string[] },
>(fields: T[], note?: string): T[] {
  const emsIndex = fields.findIndex((f) => f.label.trim().toLowerCase() === "ems");
  if (emsIndex < 0) return fields;

  const inferred = inferEmsFromClinicalProfile(fields, { note });
  const next = fields.map((f) => ({ ...f }));
  const emsField = next[emsIndex]!;

  if (inferred.explicitNoteTotal !== null) {
    const formatted = `${inferred.explicitNoteTotal}/20`;
    emsField.content = formatted;
    emsField.evidenceSnippet = emsField.evidenceSnippet || "按原文記載 EMS 分數";
    if (emsField.suggestedOptions) {
      emsField.suggestedOptions = buildNearbyEmsOptions(inferred.explicitNoteTotal);
    }
    return next;
  }

  const calc = calculateEmsTotal(inferred.breakdown);
  if (calc.isComplete) {
    const b = inferred.breakdown;
    emsField.content = calc.formatted;
    emsField.evidenceSnippet = `按活動能力自動合算 EMS 7 項：躺→坐 ${b.lyingToSitting} + 坐→躺 ${b.sittingToLying} + 坐→企 ${b.sittingToStanding} + 站立 ${b.standing} + 步態 ${b.gait} + 6米行 ${b.timedWalk} + 前伸 ${b.functionalReach} = ${calc.formatted}`;
    if (emsField.suggestedOptions) {
      emsField.suggestedOptions = buildNearbyEmsOptions(calc.total);
    }
  } else {
    emsField.content = "";
    emsField.evidenceSnippet = "";
  }

  return next;
}

export function parseEmsTotalText(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2})\s*\/\s*20\b/);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return num >= 0 && num <= 20 ? num : null;
}
