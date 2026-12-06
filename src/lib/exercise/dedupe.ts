/**
 * Exercise Library & Gallery Deduplication Utilities
 *
 * Collapses duplicate or near-duplicate exercise blocks across `運動圖總庫.docx`
 * and individual `.docx` templates (which frequently re-embed resized/re-encoded
 * copies of the same illustration or vary punctuation such as `坐 <> 站` vs `坐<> 站`)
 * while strictly preserving clinically distinct exercises:
 *   - Different postures: `(坐)` vs `(站)` vs `(仰臥)` vs `(側臥)` vs `(俯臥)`
 *   - Different body sites / modalities: `電療(腰背)`, `電療(膝部)`, `電療(單肩)`, `電療(頸肩/雙肩)`
 *   - Different laterality-specific titles (when explicitly distinct)
 *   - Distinct equipment progressions: free-weight/active vs TheraBand (`橡筋`) vs Sandbag (`沙包`) vs UNIGYM (`主機`)
 *   - Distinct movement variants inside `運動圖總庫.docx` that share a generic title
 */

export type DeduplicableExerciseBlock = {
  blockId: string;
  imageKey?: string;
  imageHashes?: string[];
  displayName: string;
  extractedText: string;
  sourceTemplate: string;
  templateLabel?: string;
  rowIndex?: number;
  bodyPart?: string;
  defaultDose?: string;
  images?: ReadonlyArray<{
    pixelWidth?: number;
    pixelHeight?: number;
    webSupported?: boolean;
  }>;
};

export type DeduplicatedExerciseGroup<T extends DeduplicableExerciseBlock> = {
  /** Selected canonical block (cleanest title, crispest image, complete cues/dose) */
  canonical: T;
  /** Normalized display title (e.g. `坐<> 站` -> `坐 <> 站`) */
  normalizedTitle: string;
  /** All blockIds collapsed into this canonical card (including `canonical.blockId`) */
  memberBlockIds: string[];
  /** Distinct human-readable template labels where this exercise appears */
  templateLabels: string[];
  /** Distinct sourceTemplate filenames where this exercise appears */
  sourceTemplates: string[];
  /** Distinct category names (`bodyPart`) represented across merged members (ensures `UNIGYM` membership is never lost) */
  categories: string[];
};

const EQUIPMENT_MARKERS: ReadonlyArray<{ tag: string; pattern: RegExp }> = [
  { tag: "unigym", pattern: /主機置於|uni\s*gym/i },
  { tag: "sandbag", pattern: /沙包|砂包/ },
  { tag: "band", pattern: /橡筋|橡皮筋|彈力帶/ },
  { tag: "bottle", pattern: /水樽|水瓶|啞鈴/ },
  { tag: "stick", pattern: /士的/ },
  { tag: "pulley", pattern: /拉繩/ },
  { tag: "putty", pattern: /泥膠/ },
  { tag: "web", pattern: /練力網/ },
  { tag: "bike", pattern: /單車/ },
];

export type SitToStandVariant = "unaided" | "frame" | "combined";

export const SIT_TO_STAND_FRAME_LABEL = "坐 <> 站 (助行架借力)";

const SIT_TO_STAND_FRAME_HASHES = new Set([
  "0809508d1d7d5683e7a5e07ea0270bf4f2d6598c1bf5435f5089fa17d39a65ca",
  "2e9b76791a20bd34ddd243da9b585f248f63c2ebc24a7319b9d0b0c65d654133",
  "8296510a8dcca3a4c6e1985b71bf5ecfaac8b5107f7f99c1568e280e4576dfb9",
]);

/**
 * Classifies `坐 <> 站` blocks into clinically distinct variants:
 * - `"unaided"`: standard unaided cartoon sit-to-stand
 * - `"frame"`: sit-to-stand using a walking frame (for weaker / post-op patients)
 * - `"combined"`: legacy master row containing both images in a single table row
 */
export function classifySitToStandVariant(
  block: Pick<
    DeduplicableExerciseBlock,
    "blockId" | "displayName" | "extractedText" | "sourceTemplate" | "imageKey" | "imageHashes" | "images"
  >,
): SitToStandVariant | "" {
  const titleKey = normalizeExerciseTitleKey(block.displayName || block.extractedText);
  if (!/^坐\s*<>\s*站(?:\s*\(.*\))?$/.test(titleKey)) return "";

  const combined = `${block.displayName} ${block.extractedText}`;
  if (/助行架|扶架|frame|借力|較弱|weaker/i.test(combined)) return "frame";
  if (/徒手|無助行架|unaided/i.test(combined)) return "unaided";

  const hashes = extractBlockImageHashes(block);
  const webImgs = (block.images ?? []).filter((img) => img.webSupported !== false);
  const hasMultipleImages = hashes.length >= 2 || webImgs.length >= 2;
  if (hasMultipleImages) {
    const hasFrameHash = hashes.some((h) => SIT_TO_STAND_FRAME_HASHES.has(h));
    const hasBothRatios =
      webImgs.some((im) => im.pixelWidth && im.pixelHeight && im.pixelWidth / im.pixelHeight < 1.4) &&
      webImgs.some((im) => im.pixelWidth && im.pixelHeight && im.pixelWidth / im.pixelHeight >= 1.45);
    if (hasFrameHash || hasBothRatios) {
      return "combined";
    }
  }

  if (hashes.some((h) => SIT_TO_STAND_FRAME_HASHES.has(h))) {
    return "frame";
  }
  if (webImgs.length === 1 && webImgs[0].pixelWidth && webImgs[0].pixelHeight) {
    return webImgs[0].pixelWidth / webImgs[0].pixelHeight >= 1.45 ? "frame" : "unaided";
  }
  if (/weaker|fracture|frame|助行架/i.test(block.sourceTemplate)) {
    return "frame";
  }
  return "unaided";
}

export function formatExerciseBlockDisplayTitle(
  block: Pick<
    DeduplicableExerciseBlock,
    "blockId" | "displayName" | "extractedText" | "sourceTemplate" | "imageKey" | "imageHashes" | "images"
  >,
): string {
  const formatted = formatCanonicalExerciseTitle(block.displayName || block.extractedText);
  if (classifySitToStandVariant(block) === "frame" && normalizeExerciseTitleKey(formatted) === "坐 <> 站") {
    return SIT_TO_STAND_FRAME_LABEL;
  }
  return formatted;
}

export function prepareCatalogBlocksForPlanner<
  T extends Pick<
    DeduplicableExerciseBlock,
    "blockId" | "displayName" | "extractedText" | "sourceTemplate" | "imageKey" | "imageHashes" | "images"
  >,
>(blocks: readonly T[]): Array<{ blockId: string; displayName: string; sourceTemplate: string }> {
  const hasUnaided = blocks.some((b) => classifySitToStandVariant(b) === "unaided");
  const hasFrame = blocks.some((b) => classifySitToStandVariant(b) === "frame");
  const filtered =
    hasUnaided && hasFrame ? blocks.filter((b) => classifySitToStandVariant(b) !== "combined") : blocks;
  return filtered.map((block) => {
    const variant = classifySitToStandVariant(block);
    const baseName = formatExerciseBlockDisplayTitle(block) || block.displayName || block.extractedText;
    const displayName =
      variant === "frame"
        ? "坐 <> 站 (助行架借力 / 較弱病人)"
        : variant === "unaided"
          ? "坐 <> 站 (無助行架)"
          : baseName;
    return {
      blockId: block.blockId,
      displayName,
      sourceTemplate: block.sourceTemplate,
    };
  });
}

export function isMasterLibraryTemplate(sourceTemplate: string): boolean {
  const clean = sourceTemplate.trim();
  return clean.includes("運動圖總庫") || clean === "運動.docx";
}

export function isUnigymLibraryTemplate(sourceTemplate: string): boolean {
  return /uni\s*gym/i.test(sourceTemplate) && sourceTemplate.includes("圖庫");
}

/**
 * Formats an exercise title into a clean, human-readable canonical display string:
 * - Converts full-width ASCII/brackets (`（）` -> `()`, `＜＞` -> `<>`) via NFKC
 * - Normalizes symbol spacing: `坐<> 站`, `坐< > 站`, `坐 <>站` -> `坐 <> 站`
 * - Normalizes arrow spacing: `->`, `→` -> ` -> `
 * - Normalizes slash spacing: ` / ` -> `/`
 * - Trims spaces inside parentheses and strips empty `()`
 * - Strips trailing punctuation
 */
export function formatCanonicalExerciseTitle(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[\uF900-\uFAFF]/g, (ch) => ch.normalize("NFKC"))
    .normalize("NFKC")
    .replace(/\u00e0/g, " -> ")
    .replace(/\s*(?:只做[左右][手腳肩腿邊側]|(?:[左右]邊|[左右]側)(?:主動|被動|需協助(?:\/被動)?))+\s*/g, " ")
    .replace(/\s*<\s*>\s*/g, " <> ")
    .replace(/\s*(?:->|→)\s*/g, " -> ")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\(\)/g, "")
    .replace(/[。.,，:：;；!！?？]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Produces a normalized comparison key for matching titles across templates.
 * Standardizes orthographic variants (`仰卧` -> `仰臥`, `腳`/`脚`, `裏`/`裡`) while
 * strictly preserving clinical qualifiers like `(坐)`, `(站)`, `(仰臥)`, `(腰背)`, `(沙包)`.
 */
export function normalizeExerciseTitleKey(raw: string): string {
  const formatted = formatCanonicalExerciseTitle(raw).toLowerCase();
  if (!formatted) return "";
  return formatted
    .replace(/仰卧/g, "仰臥")
    .replace(/側卧/g, "側臥")
    .replace(/俯卧/g, "俯臥")
    .replace(/站立/g, "站")
    .replace(/脚/g, "腳")
    .replace(/踭/g, "跟")
    .replace(/\s*\(\s*/g, "(")
    .replace(/\s*\)\s*/g, ")")
    .trim();
}

/**
 * Extracts individual SHA-256 image hashes from either `block.imageHashes` or pipe-joined `block.imageKey`.
 */
export function extractBlockImageHashes(block: Pick<DeduplicableExerciseBlock, "blockId" | "imageKey" | "imageHashes">): string[] {
  if (Array.isArray(block.imageHashes) && block.imageHashes.length > 0) {
    return block.imageHashes.filter(Boolean);
  }
  if (!block.imageKey || block.imageKey === block.blockId) {
    return [];
  }
  return block.imageKey
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== block.blockId);
}

/**
 * Checks whether two blocks share at least one underlying image hash (handles multi-image rows
 * like `運動圖總庫.docx` `坐 <> 站` `[hashA, hashB]` matching single-image template `[hashB]`).
 */
export function hasOverlappingImageHashes(aHashes: readonly string[], bHashes: readonly string[]): boolean {
  if (aHashes.length === 0 || bHashes.length === 0) return false;
  const setA = new Set(aHashes);
  return bHashes.some((hash) => setA.has(hash));
}

function extractPostureQualifier(titleKey: string, text: string): string {
  const combined = `${titleKey} ${text.toLowerCase()}`;
  if (/\(仰臥\)/.test(titleKey)) return "lying";
  if (/\(側臥\)/.test(titleKey)) return "sidelying";
  if (/\(俯臥\)/.test(titleKey)) return "prone";
  if (/\(坐\)|坐姿/.test(titleKey)) return "sitting";
  if (/\(站\)/.test(titleKey)) return "standing";
  // Check parenthetical posture annotations in full extractedText (e.g. `膝關節屈伸 (大腿後肌訓練/膕繩肌強化(站))` vs `膝關節屈伸 踢腿(坐)`)
  if (/\(站\)|\(站立\)/.test(combined) && !/\(坐\)|坐姿/.test(combined)) return "standing";
  if ((/\(坐\)|坐姿/.test(combined)) && !/\(站\)|\(站立\)/.test(combined)) return "sitting";
  if (/訓係到做|仰臥|仰卧/.test(text) && !/坐|站/.test(titleKey)) return "lying";
  return "";
}

function extractElectrotherapySiteQualifier(titleKey: string): string {
  if (!titleKey.startsWith("電療")) return "";
  const match = titleKey.match(/^電療\(([^)]+)\)/);
  return match ? match[1] : "";
}

function extractLateralityTitleQualifier(titleKey: string): string {
  const stripped = titleKey.replace(/左右/g, "");
  const hasLeft = /左/.test(stripped);
  const hasRight = /右/.test(stripped);
  if (hasLeft && !hasRight) return "L";
  if (hasRight && !hasLeft) return "R";
  return "";
}

function extractEquipmentSignature(block: Pick<DeduplicableExerciseBlock, "sourceTemplate" | "displayName" | "extractedText">): string {
  const combined = `${block.displayName} ${block.extractedText}`;
  const tags: string[] = [];
  if (
    isUnigymLibraryTemplate(block.sourceTemplate) ||
    /主機置於|uni\s*gym/i.test(combined) ||
    (/uni\s*gym/i.test(block.sourceTemplate) && /\d+\s*kg\b/i.test(combined))
  ) {
    tags.push("unigym");
  }
  for (const marker of EQUIPMENT_MARKERS) {
    if (marker.tag === "unigym") continue;
    // Note: "像橡筋拉緊的感覺" is a sensory metaphor in passive stretching, not TheraBand equipment!
    const textForCheck =
      marker.tag === "band" ? combined.replace(/像橡筋拉緊/g, "") : combined;
    if (marker.pattern.test(textForCheck)) {
      tags.push(marker.tag);
    }
  }
  return [...new Set(tags)].sort().join("+");
}

/**
 * Normalizes movement cue text by stripping the leading title, patient-specific side overrides,
 * variable rep/hold numbers, and punctuation so re-encoded template rows can be compared accurately.
 */
export function normalizeInstructionCore(extractedText: string, displayName = ""): string {
  let text = formatCanonicalExerciseTitle(extractedText);
  const cleanTitle = formatCanonicalExerciseTitle(displayName);
  if (cleanTitle && text.toLowerCase().startsWith(cleanTitle.toLowerCase())) {
    text = text.slice(cleanTitle.length).trim();
  }
  // Also strip leading raw title variants like `坐< > 站`
  text = text.replace(/^坐\s*<\s*>\s*站\s*/, "");

  return text
    .replace(/仰卧/g, "仰臥")
    .replace(/側卧/g, "側臥")
    .replace(/俯卧/g, "俯臥")
    .replace(/脚/g, "腳")
    .replace(/踭/g, "跟")
    .replace(/\s*(?:只做[左右][手腳肩腿邊側]|(?:[左右]邊|[左右]側)(?:主動|被動|需協助(?:\/被動)?))+\s*/g, "")
    .replace(/[黃紅綠藍黑銀]色(?=橡筋|橡皮筋|彈力帶|泥膠|練力網)/g, "")
    .replace(
      /(?:維持按壓|維持|停留|停|定|數|持|重覆動作|重複動作|重覆做|重複做|重覆|重複|各做|來做|來回|做|約|時間[:：]?)\s*\d+(?:\s*[-~～至xX×]\s*各?\s*\d+)*\s*(?:秒鐘?|次|下|組|回|分鐘|小時|min|圈|每邊)?/gi,
      "",
    )
    .replace(/\d+\s*(?:秒|次|下|組|分鐘|min|kg|lbs)/gi, "")
    .replace(/注意[:：].*$/g, "")
    .replace(/\*.*$/g, "")
    .replace(/[\s,，、。；;:/\-~～()（）<>0-9xX×*「」『』]+/g, "")
    .toLowerCase();
}

function instructionContainmentSimilarity(coreA: string, coreB: string): number {
  if (!coreA || !coreB) return 0;
  if (coreA === coreB) return 1;
  if (coreA.length >= 6 && coreB.length >= 6 && (coreA.includes(coreB) || coreB.includes(coreA))) {
    return 1;
  }
  const n = Math.min(3, coreA.length, coreB.length);
  if (n < 2) return coreA === coreB ? 1 : 0;

  const gramsA = new Set<string>();
  for (let i = 0; i + n <= coreA.length; i += 1) {
    gramsA.add(coreA.slice(i, i + n));
  }
  const gramsB = new Set<string>();
  for (let i = 0; i + n <= coreB.length; i += 1) {
    gramsB.add(coreB.slice(i, i + n));
  }
  if (gramsA.size === 0 || gramsB.size === 0) return 0;

  let overlap = 0;
  for (const g of gramsA) {
    if (gramsB.has(g)) overlap += 1;
  }
  return overlap / Math.min(gramsA.size, gramsB.size);
}

/**
 * Determines whether two blocks represent the exact same clinical exercise and can be
 * collapsed into a single gallery card.
 */
export function areExercisesClinicallyDuplicate(
  a: DeduplicableExerciseBlock,
  b: DeduplicableExerciseBlock,
): boolean {
  if (a.blockId === b.blockId) return true;

  const aMaster = isMasterLibraryTemplate(a.sourceTemplate);
  const bMaster = isMasterLibraryTemplate(b.sourceTemplate);

  const hashesA = extractBlockImageHashes(a);
  const hashesB = extractBlockImageHashes(b);

  const aRefLib = isMasterLibraryTemplate(a.sourceTemplate) || isUnigymLibraryTemplate(a.sourceTemplate);
  const bRefLib = isMasterLibraryTemplate(b.sourceTemplate) || isUnigymLibraryTemplate(b.sourceTemplate);

  // Never automatically merge two distinct rows originating from the SAME reference library
  // (`運動圖總庫.docx` or `UNIGYM運動圖庫.docx`, e.g. 3 UNIGYM game rows cropping different regions of the same screenshot)
  // unless they literally share the exact same non-empty image hash set AND normalized title.
  const titleKeyA = normalizeExerciseTitleKey(a.displayName || a.extractedText);
  const titleKeyB = normalizeExerciseTitleKey(b.displayName || b.extractedText);

  if (
    (aMaster && bMaster) ||
    (isUnigymLibraryTemplate(a.sourceTemplate) && isUnigymLibraryTemplate(b.sourceTemplate)) ||
    (aRefLib && bRefLib && a.sourceTemplate === b.sourceTemplate)
  ) {
    return (
      hashesA.length > 0 &&
      hashesA.join("|") === hashesB.join("|") &&
      titleKeyA !== "" &&
      titleKeyA === titleKeyB
    );
  }

  // Guard 1: Never merge distinct electrotherapy body sites (`電療(腰背)` vs `電療(膝部)` etc.)
  const siteA = extractElectrotherapySiteQualifier(titleKeyA);
  const siteB = extractElectrotherapySiteQualifier(titleKeyB);
  if (siteA !== siteB) return false;

  // Guard 2: Never merge different postures (`(坐)` vs `(站)` vs `(仰臥)`)
  const postureA = extractPostureQualifier(titleKeyA, a.extractedText);
  const postureB = extractPostureQualifier(titleKeyB, b.extractedText);
  if (postureA && postureB && postureA !== postureB) return false;
  if ((postureA === "lying" && postureB === "sitting") || (postureA === "sitting" && postureB === "lying")) {
    return false;
  }

  // Guard 3: Never merge explicit Left vs Right title variants
  const latA = extractLateralityTitleQualifier(titleKeyA);
  const latB = extractLateralityTitleQualifier(titleKeyB);
  if (latA !== latB) return false;

  // Guard 4: Keep unaided `坐 <> 站` and walking-frame `坐 <> 站 (助行架借力)` (for weaker patients) separate,
  // while collapsing all blocks belonging to the same Sit-to-Stand variant cleanly.
  const sitVariantA = classifySitToStandVariant(a);
  const sitVariantB = classifySitToStandVariant(b);
  if (sitVariantA || sitVariantB) {
    if (sitVariantA !== sitVariantB) return false;
    return sitVariantA === "unaided" || sitVariantA === "frame";
  }

  // Case A: Exact or overlapping image hash (`[hash1, hash2]` vs `[hash2]`)
  if (hasOverlappingImageHashes(hashesA, hashesB)) {
    // Ensure equipment didn't fundamentally change (e.g. `沙包 Poor balance.docx` reusing TheraBand photo for sandbag ankle weights)
    const equipA = extractEquipmentSignature(a);
    const equipB = extractEquipmentSignature(b);
    if (
      equipA === equipB ||
      (!equipA.includes("sandbag") &&
        !equipB.includes("sandbag") &&
        !equipA.includes("unigym") &&
        !equipB.includes("unigym")) ||
      // When a UNIGYM package sheet (`UNIGYM1.docx` / `UNIGYM2.docx`) includes a general warm-up/balance block
      // (`半蹲/四頭肌強化(站)`, `平衡訓練(站)`, `二頭肌強化(坐)`) sharing the exact same image hash as the master library,
      // merge them into one canonical card while retaining both categories (`膝`/`平衡` + `UNIGYM`).
      (titleKeyA !== "" &&
        titleKeyA === titleKeyB &&
        !equipA.includes("sandbag") &&
        !equipB.includes("sandbag") &&
        (equipA === "unigym" || equipB === "unigym") &&
        !/主機置於/i.test(`${a.extractedText} ${b.extractedText}`) &&
        !isUnigymLibraryTemplate(a.sourceTemplate) &&
        !isUnigymLibraryTemplate(b.sourceTemplate))
    ) {
      return true;
    }
  }

  // Case B: Identical normalized title across templates (e.g. `坐 <> 站` vs `坐<> 站`)
  const equipA = extractEquipmentSignature(a);
  const equipB = extractEquipmentSignature(b);
  const stripParens = (s: string) => s.replace(/[()（）\s]/g, "");
  const titleMatches =
    titleKeyA !== "" &&
    (titleKeyA === titleKeyB ||
      (equipA.includes("unigym") &&
        equipB.includes("unigym") &&
        stripParens(normalizeExerciseTitleKey(`${a.displayName} ${a.extractedText}`)).startsWith(
          stripParens(titleKeyB),
        )) ||
      (equipA.includes("unigym") &&
        equipB.includes("unigym") &&
        stripParens(normalizeExerciseTitleKey(`${b.displayName} ${b.extractedText}`)).startsWith(
          stripParens(titleKeyA),
        )));

  if (!titleMatches) {
    return false;
  }

  // Ensure equipment modality matches (e.g. keep free `踢腿(坐)`, TheraBand `踢腿(坐)`, Sandbag `踢腿(坐)`, UNIGYM `膝關節屈伸` separate)
  if (equipA !== equipB) {
    return false;
  }

  const coreA = normalizeInstructionCore(a.extractedText, a.displayName);
  const coreB = normalizeInstructionCore(b.extractedText, b.displayName);

  // If both have meaningful instruction text, verify they describe the same movement
  // (protects multi-variant generic titles like `上肢肌力訓練(坐)` or `手腕伸展運動(坐)` or UNIGYM `膝關節屈伸`)
  if (coreA.length >= 6 && coreB.length >= 6) {
    const sim = instructionContainmentSimilarity(coreA, coreB);
    if (sim >= 0.62) return true;
    // Specific well-known canonical single-movement titles (like `手力訓練(坐)` / `助行架步行` / `四腳叉步行` / `熱敷`)
    // where template cues are shortened (e.g. `左手搓黃色泥膠，做5分鐘` vs `用力搓黃色泥膠，做5分鐘`)
    if (equipA !== "" && equipA === equipB) return true;
    if (/^(?:坐 <> 站|合腳平衡|前傾運動|半企立|移動物件\(坐\)|操兵\(坐\)|熱敷|冷敷|步行|士的步行|四腳叉步行|助行架步行|有轆助行架步行|肩部鐘擺運動\(站\))$/.test(formatCanonicalExerciseTitle(a.displayName))) {
      return true;
    }
    return false;
  }

  // Short / title-only entries with identical normalized title, posture, laterality, and equipment
  return true;
}

/**
 * Scores a block to pick the highest-quality canonical representative for a duplicate cluster:
 * prefers `運動圖總庫.docx`, clean non-patient-specific cues, crisp multi/high-res images, and defaultDose.
 */
export function scoreCanonicalExerciseBlock(block: DeduplicableExerciseBlock): number {
  let score = 0;
  if (isMasterLibraryTemplate(block.sourceTemplate)) {
    score += 1000;
  } else if (isUnigymLibraryTemplate(block.sourceTemplate)) {
    score += 900;
  }
  const cleanTitle = formatCanonicalExerciseTitle(block.displayName);
  if (cleanTitle) {
    score += 100;
    if (block.displayName === cleanTitle) score += 15;
  }
  if (block.defaultDose?.trim()) {
    score += 30;
  }
  const hashes = extractBlockImageHashes(block);
  if (hashes.length > 0) {
    score += 50 + Math.min(hashes.length, 3) * 10;
  }
  if (block.images && block.images.length > 0) {
    const webImgs = block.images.filter((img) => img.webSupported !== false);
    score += webImgs.length * 15;
    const maxPixels = Math.max(
      0,
      ...webImgs.map((img) => (img.pixelWidth ?? 0) * (img.pixelHeight ?? 0)),
    );
    score += Math.min(40, Math.round(maxPixels / 25000));
  }
  // Penalize patient-specific notes leaked from individual case templates
  if (/只做[左右]|[左右][邊側](?:主動|被動|需協助)|不用去到太高|留意長者表情|訓係到做/.test(block.extractedText)) {
    score -= 80;
  }
  return score;
}

/**
 * Deduplicates a list of exercise blocks for library/category browsing ("按部位／全部圖庫").
 *
 * When multiple master blocks match a template block by title (e.g. `平衡訓練(站)` or `側頸運動(坐)`),
 * pairs the template block with the master candidate that has the highest image-hash or instruction similarity.
 */
export function deduplicateExerciseBlocks<T extends DeduplicableExerciseBlock>(
  blocks: readonly T[],
): Array<DeduplicatedExerciseGroup<T>> {
  // When both standalone unaided and walking-frame `坐 <> 站` single-image blocks exist,
  // exclude the combined 2-image master row so the gallery exposes 2 crisp 1-image options.
  const hasUnaidedSitToStand = blocks.some((b) => classifySitToStandVariant(b) === "unaided");
  const hasFrameSitToStand = blocks.some((b) => classifySitToStandVariant(b) === "frame");
  const combinedSitToStandDose =
    blocks.find((b) => classifySitToStandVariant(b) === "combined" && b.defaultDose?.trim())?.defaultDose?.trim() ?? "";
  const effectiveBlocks =
    hasUnaidedSitToStand && hasFrameSitToStand
      ? blocks.filter((b) => classifySitToStandVariant(b) !== "combined")
      : blocks;

  // Sort highest-scoring blocks (master library first, preserving master row order) so canonical anchors form first
  const indexed = effectiveBlocks.map((block, index) => ({
    block,
    index,
    score: scoreCanonicalExerciseBlock(block),
    isMaster: isMasterLibraryTemplate(block.sourceTemplate),
  }));

  indexed.sort((a, b) => {
    if (a.isMaster !== b.isMaster) return a.isMaster ? -1 : 1;
    if (a.isMaster && b.isMaster) {
      return (a.block.rowIndex ?? a.index) - (b.block.rowIndex ?? b.index);
    }
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  const groups: Array<{
    canonical: T;
    canonicalScore: number;
    canonicalHashes: string[];
    canonicalCore: string;
    normalizedTitle: string;
    memberBlockIds: string[];
    templateLabels: string[];
    sourceTemplates: string[];
    categories: string[];
  }> = [];

  for (const { block, score } of indexed) {
    const blockHashes = extractBlockImageHashes(block);
    const blockCore = normalizeInstructionCore(block.extractedText, block.displayName);
    const tplLabel = (block.templateLabel || block.sourceTemplate.replace(/\.docx$/i, "")).trim();
    const blockCategory =
      /uni\s*gym/i.test(block.sourceTemplate) || /uni\s*gym|主機置於/i.test(`${block.displayName} ${block.extractedText}`)
        ? "UNIGYM"
        : (block.bodyPart || "其他").trim() || "其他";

    let bestGroupIdx = -1;
    let bestMatchRank = -1;

    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      if (!areExercisesClinicallyDuplicate(group.canonical, block)) continue;

      const hashOverlap = hasOverlappingImageHashes(group.canonicalHashes, blockHashes) ? 2 : 0;
      const instrSim = instructionContainmentSimilarity(group.canonicalCore, blockCore);
      const rank = hashOverlap + instrSim;
      if (rank > bestMatchRank) {
        bestMatchRank = rank;
        bestGroupIdx = i;
      }
    }

    if (bestGroupIdx < 0) {
      const formattedTitle = formatExerciseBlockDisplayTitle(block);
      const sitVariant = classifySitToStandVariant(block);
      const inheritedDose = !block.defaultDose && sitVariant && combinedSitToStandDose ? combinedSitToStandDose : block.defaultDose;
      const initialCategories = [blockCategory];
      if (block.bodyPart && block.bodyPart.trim() && !initialCategories.includes(block.bodyPart.trim())) {
        initialCategories.push(block.bodyPart.trim());
      }
      const nextCanonical =
        (formattedTitle && formattedTitle !== block.displayName) || inheritedDose !== block.defaultDose
          ? {
              ...block,
              ...(formattedTitle ? { displayName: formattedTitle } : {}),
              ...(inheritedDose !== undefined ? { defaultDose: inheritedDose } : {}),
            }
          : block;
      groups.push({
        canonical: nextCanonical,
        canonicalScore: score,
        canonicalHashes: [...blockHashes],
        canonicalCore: blockCore,
        normalizedTitle: formattedTitle,
        memberBlockIds: [block.blockId],
        templateLabels: tplLabel ? [tplLabel] : [],
        sourceTemplates: [block.sourceTemplate],
        categories: initialCategories,
      });
    } else {
      const target = groups[bestGroupIdx];
      if (!target.memberBlockIds.includes(block.blockId)) {
        target.memberBlockIds.push(block.blockId);
      }
      if (tplLabel && !target.templateLabels.includes(tplLabel)) {
        target.templateLabels.push(tplLabel);
      }
      if (!target.sourceTemplates.includes(block.sourceTemplate)) {
        target.sourceTemplates.push(block.sourceTemplate);
      }
      if (blockCategory && !target.categories.includes(blockCategory)) {
        target.categories.push(blockCategory);
      }
      if (block.bodyPart && block.bodyPart.trim() && !target.categories.includes(block.bodyPart.trim())) {
        target.categories.push(block.bodyPart.trim());
      }
      for (const h of blockHashes) {
        if (!target.canonicalHashes.includes(h)) {
          target.canonicalHashes.push(h);
        }
      }
      if (score > target.canonicalScore) {
        const formattedTitle = formatExerciseBlockDisplayTitle(block);
        const preservedDose = block.defaultDose || target.canonical.defaultDose;
        target.canonical =
          (formattedTitle && formattedTitle !== block.displayName) || preservedDose !== block.defaultDose
            ? {
                ...block,
                ...(formattedTitle ? { displayName: formattedTitle } : {}),
                ...(preservedDose !== undefined ? { defaultDose: preservedDose } : {}),
              }
            : block;
        target.canonicalScore = score;
        target.normalizedTitle = formattedTitle || target.normalizedTitle;
      } else if (!target.canonical.defaultDose && block.defaultDose) {
        target.canonical = { ...target.canonical, defaultDose: block.defaultDose };
      }
    }
  }

  return groups.map((group) => ({
    canonical: group.canonical,
    normalizedTitle: group.normalizedTitle,
    memberBlockIds: group.memberBlockIds,
    templateLabels: group.templateLabels,
    sourceTemplates: group.sourceTemplates,
    categories: group.categories,
  }));
}

/**
 * Deduplicates rows within a single template ONLY when an accidental exact duplicate row exists
 * (same normalized title AND overlapping image hash or identical normalized instruction), keeping
 * legitimate distinct rows (like UNIGYM standing vs sitting `膝關節屈伸`) completely intact.
 */
export function deduplicateWithinSingleTemplate<T extends DeduplicableExerciseBlock>(blocks: readonly T[]): T[] {
  const firstTpl = blocks[0]?.sourceTemplate ?? "";
  if (isMasterLibraryTemplate(firstTpl) || isUnigymLibraryTemplate(firstTpl)) {
    return blocks.map((b) => {
      const clean = formatCanonicalExerciseTitle(b.displayName);
      return clean && clean !== b.displayName ? { ...b, displayName: clean } : b;
    });
  }

  const out: T[] = [];
  for (const block of blocks) {
    const clean = formatCanonicalExerciseTitle(block.displayName);
    const normalizedBlock = clean && clean !== block.displayName ? { ...block, displayName: clean } : block;
    const isDup = out.some((existing) => areExercisesClinicallyDuplicate(existing, normalizedBlock));
    if (!isDup) {
      out.push(normalizedBlock);
    }
  }
  return out;
}
