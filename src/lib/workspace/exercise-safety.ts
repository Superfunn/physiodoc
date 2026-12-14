import type { ExerciseAdjustment, PromptBlock } from "@/lib/workspace/exercise-plan";
import { splitNoteByRecency } from "@/lib/workspace/note-priority";

export type MobilityCapabilityTier =
  | "bedbound"
  | "sitter_or_non_ambulatory"
  | "assisted_weak_walker"
  | "frame_or_poor_balance"
  | "independent_walker";

export type PatientExerciseSafetyProfile = {
  tier: MobilityCapabilityTier;
  isStroke: boolean;
  severeLimbWeakness: boolean;
  weightBearingRestricted: boolean;
  reasons: string[];
};

export const EXERCISE_CAPABILITY_PROMPT_RULES = [
  "【運動能力分級與安全對應規則（必須嚴格遵守，不可派病人做唔到嘅姿勢／難度）】：",
  "1. 臥床／MFAC Lyer／Bedbound／未能坐穩病人：只可揀 `(仰臥)`／`(仰卧)` 床上主動或被動運動（如提腿(仰卧)、髖屈運動(仰卧)、髖關節伸展運動(仰臥)、上肢肌肉鍛鍊運動(仰臥)、腳腕屈伸拉筋(仰臥)、腰部左右搖擺(仰臥)），絕對不可派任何 `(站)` 站立動作、半蹲、腳尖站立、平衡訓練(站)、合腳平衡或步行運動！",
  "2. 坐椅級／MFAC Sitter／不能獨立站立／轉移需 1–2 人中至重度協助（mod A / max A / dependent / hoist）：只可揀 `(仰臥)` 或 `(坐)` 位運動（如踢腿(坐)、上肢肌肉鍛鍊運動(坐)、提腿/髖屈強化(坐)、軀幹前伸(坐)），絕對不可派 `(站)` 站立強化、半蹲、腳尖站立或站立平衡訓練！",
  "3. 較弱／MFAC III–IV／步行需人扶（1 mild A / mod A / max A / CGA）：主力派 `(坐)` 位及 `(仰臥)` 強化運動；如要練起身必須優先揀 `坐 <> 站 (助行架借力)`（切勿派無扶手站立深蹲、腳尖站立、單腳／合腳站立平衡或高難度 `(站)` 運動）。",
  "4. 中風（Stroke / CVA / Hemiplegia / 偏癱）個別化原則：必須核對最新 Power（MMT）及平衡程度！若中風個案屬較弱（MFAC Lyer / Sitter / III / IV、患側肌力 ≤2/5 或無力、站立平衡 poor、或坐企需人扶），切勿套用一般長者站立套裝（禁用半蹲(站)、腳尖站立(站)、平衡訓練(站)、合腳平衡）；改以 `(仰臥)` 床上活動／拉筋、`(坐)` 位安全訓練及 `坐 <> 站 (助行架借力)`（若能安全站立）為主，並留意患側 `laterality` 切合實際能執行的動作與較低劑量（例如 5–10 次）。僅在 MFAC V–VII 且能穩妥站立／步行之中風個案，才可逐步加入扶穩固物站立訓練。",
  "5. 使用助行架（Frame / Rollator）或 Standing balance poor 病人：以 `(坐)` 位強化及 `坐 <> 站 (助行架借力)` 為主，避免無支撐站立平衡或高跌倒風險動作；若要派 `坐 <> 站`，優先揀有「(助行架借力)」版本。",
  "6. 非負重／限制負重（NWB / TDWB / TTWB）病人：絕對不可派雙腳負重站立動作（如半蹲(站)、腳尖站立(站)、坐 <> 站、步行運動），改派 `(仰臥)` 或 `(坐)` 位不負重運動。",
].join("\n");

const STANDING_HIGH_DEMAND_RE =
  /半蹲|深蹲|squat|腳尖站立|墊腳|踮腳|提踵|合腳平衡|平衡訓練\s*[（(]站[）)]|單腳站立|單足站立|踏步\s*[（(]站[）)]|原地踏步|髖外展強化\s*[（(]站[）)]|大腿肌力訓練.*站|膕繩肌強化\s*[（(]站[）)]|側步|跨步|行樓梯/i;

const ANY_STANDING_OR_WALKING_RE =
  /[（(]站[）)]|半蹲|深蹲|squat|腳尖站立|合腳平衡|平衡訓練|單腳站|踏步|助行架步行|步行訓練|步態訓練|坐\s*<>\s*站/i;

const NWB_FORBIDDEN_RE =
  /[（(]站[）)]|半蹲|深蹲|squat|腳尖站立|合腳平衡|平衡訓練\s*[（(]站[）)]|坐\s*<>\s*站|助行架步行|步行/i;

const SEATED_EXERCISE_RE = /[（(]坐[）)]|坐姿/i;

const UNAIDED_STS_RE = /^坐\s*<>\s*站$/;
const FRAME_STS_RE = /坐\s*<>\s*站.*助行架/;

function extractLatestRelevantText(rawText: string): string {
  const split = splitNoteByRecency(rawText);
  return split.latestUpdate || rawText;
}

export function analyzePatientExerciseSafety(params: {
  progressText: string;
  diagnosis?: string;
  weightBearing?: string;
  contraindications?: string;
}): PatientExerciseSafetyProfile {
  const fullText = [
    params.diagnosis ?? "",
    params.weightBearing ?? "",
    params.contraindications ?? "",
    params.progressText ?? "",
  ]
    .filter(Boolean)
    .join("\n");

  const recentText = extractLatestRelevantText(params.progressText || "");
  const evalText = `${params.diagnosis ?? ""}\n${params.weightBearing ?? ""}\n${recentText}`;

  const reasons: string[] = [];

  const isStroke = /stroke|cva|hemiplegi|hemipares|中風|偏癱|腦中風|腦梗塞|腦出血/i.test(fullText);
  const weightBearingRestricted =
    /\b(?:nwb|tdwb|ttwb|non[\s-]*weight[\s-]*bearing|toe[\s-]*touch)\b|非負重|不可負重|不能負重/i.test(
      `${params.weightBearing ?? ""} ${params.contraindications ?? ""} ${recentText}`,
    );
  if (weightBearingRestricted) reasons.push("限制負重（NWB/TDWB）");

  // Detect severe limb weakness (MMT 0, 1, 2, 2+, 2- or flaccid/plegia)
  const severeLimbWeakness =
    /(?:power|mmt|ul|ll|hip|knee|ankle|shoulder|elbow)[^\n;]{0,25}(?:[:：]\s*|\/\s*)(?:[012][+-]?(?:\s*\/\s*5)?(?:\b|\/|$))|flaccid|plegi|完全無力|零力/i.test(
      evalText,
    );
  if (severeLimbWeakness) reasons.push("嚴重肌力不足（MMT ≤2）");

  // Check explicit MFAC first
  const mfacMatch = evalText.match(/\bMFAC\s*[:：]?\s*(Lyer|Sitter|VII|VI|IV|III|II|V|I)\b/i);
  const mfac = mfacMatch?.[1]?.toLowerCase() ?? "";

  const isBedbound =
    mfac === "lyer" ||
    /\b(?:bedbound|bed[\s-]*ridden|confined\s+to\s+bed)\b|長期臥床|臥床不起|未能坐起/i.test(evalText);

  const isSitterOrNonAmbulatory =
    mfac === "sitter" ||
    mfac === "ii" ||
    /\b(?:unable\s+to\s+stand|cannot\s+stand|non[\s-]*ambulatory|hoist|dependent\s+with\s+hoist|wc[\s-]*bound)\b|無法站立|不能站立|企唔到|吊機/i.test(
      evalText,
    );

  const isAssistedWeakWalker =
    mfac === "iii" ||
    mfac === "iv" ||
    /(?:indoor|walking|transfer|sitting\s*<>\s*standing)[^\n]{0,40}\b(?:1\s*mod\s*a|1\s*max\s*a|2\s*(?:mild|mod|max)\s*a|dependent|1\s*mild\s*a\s*with\s*frame)\b/i.test(
      evalText,
    ) ||
    /(?:indoor|walking)[^\n]{0,30}\b(?:1\s*(?:min|mild|mod|max)\s*a|cga)\b/i.test(evalText);

  const usesFrameOrRollator =
    /(?:indoor|outdoor|walking)[^\n]{0,40}\b(?:frame|rollator|zimmer)\b|助行架/i.test(evalText);
  const hasPoorStandingBalance =
    /standing\s*balance[^\n]{0,30}\bpoor\b|standing\s*balance\s*\((?:static|dynamic)\)\s*[:：]?\s*poor/i.test(
      evalText,
    );
  const hasPoorSittingBalance =
    /sitting\s*balance[^\n]{0,30}\bpoor\b|sitting\s*balance\s*\((?:static|dynamic)\)\s*[:：]?\s*poor/i.test(
      evalText,
    );

  let tier: MobilityCapabilityTier = "independent_walker";
  if (isBedbound) {
    tier = "bedbound";
    reasons.push("臥床／MFAC Lyer");
  } else if (isSitterOrNonAmbulatory) {
    tier = "sitter_or_non_ambulatory";
    reasons.push("坐椅級／MFAC Sitter／未能站立");
  } else if (
    isAssistedWeakWalker ||
    hasPoorSittingBalance ||
    (isStroke && severeLimbWeakness && (hasPoorStandingBalance || usesFrameOrRollator))
  ) {
    tier = "assisted_weak_walker";
    reasons.push(
      hasPoorSittingBalance
        ? "坐立平衡 poor"
        : isStroke
          ? "中風偏癱較弱個案"
          : "需協助步行／MFAC III–IV",
    );
  } else if (usesFrameOrRollator || hasPoorStandingBalance || mfac === "v") {
    tier = "frame_or_poor_balance";
    if (usesFrameOrRollator) reasons.push("使用助行架／Rollator");
    if (hasPoorStandingBalance) reasons.push("站立平衡 poor");
  }

  return {
    tier,
    isStroke,
    severeLimbWeakness,
    weightBearingRestricted,
    reasons,
  };
}

export function isExerciseNameBlockedForProfile(
  exerciseName: string,
  profile: PatientExerciseSafetyProfile,
): boolean {
  const name = exerciseName.trim();
  if (!name) return true;
  if (profile.weightBearingRestricted && NWB_FORBIDDEN_RE.test(name)) return true;
  if (profile.tier === "bedbound") {
    return ANY_STANDING_OR_WALKING_RE.test(name) || SEATED_EXERCISE_RE.test(name);
  }
  if (profile.tier === "sitter_or_non_ambulatory") {
    return ANY_STANDING_OR_WALKING_RE.test(name);
  }
  if (profile.tier === "assisted_weak_walker") {
    return STANDING_HIGH_DEMAND_RE.test(name);
  }
  if (
    profile.tier === "frame_or_poor_balance" &&
    profile.isStroke &&
    profile.severeLimbWeakness &&
    STANDING_HIGH_DEMAND_RE.test(name)
  ) {
    return true;
  }
  return false;
}

/**
 * Pre-filters candidate catalog blocks before prompting the AI so weak/bedbound/NWB/stroke
 * patients only receive safe candidate options and never waste slots on blocked standing moves.
 */
export function filterCandidateBlocksForSafety(
  blocks: ReadonlyArray<PromptBlock>,
  profile: PatientExerciseSafetyProfile,
): PromptBlock[] {
  const safe = blocks.filter((b) => !isExerciseNameBlockedForProfile(b.displayName, profile));
  return safe.length > 0 ? safe : [...blocks];
}

export function applyExerciseCapabilityGuard(
  items: ReadonlyArray<ExerciseAdjustment>,
  profile: PatientExerciseSafetyProfile,
  availableBlocks?: ReadonlyArray<PromptBlock>,
): ExerciseAdjustment[] {
  if (items.length === 0) return [];

  const frameStsBlock = availableBlocks?.find((b) => FRAME_STS_RE.test(b.displayName.trim()));
  const filtered: ExerciseAdjustment[] = [];
  const seenIdsOrNames = new Set<string>();

  for (const item of items) {
    const name = item.name.trim();
    if (!name) continue;
    if (isExerciseNameBlockedForProfile(name, profile)) {
      continue;
    }

    // Upgrade unaided "坐 <> 站" to "坐 <> 站 (助行架借力)" for weak/frame/poor-balance patients when available
    let finalItem = item;
    if (
      (profile.tier === "assisted_weak_walker" || profile.tier === "frame_or_poor_balance") &&
      UNAIDED_STS_RE.test(name) &&
      frameStsBlock
    ) {
      finalItem = {
        ...item,
        blockId: frameStsBlock.blockId,
        name: frameStsBlock.displayName,
      };
    }

    const dedupeKey = (finalItem.blockId || finalItem.name).trim().toLowerCase();
    if (seenIdsOrNames.has(dedupeKey)) continue;
    seenIdsOrNames.add(dedupeKey);
    filtered.push(finalItem);
  }

  return filtered;
}
