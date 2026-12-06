import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildGalleryCategoryState,
  filterGalleryCategoryCards,
  type GalleryCatalogBlock,
} from "@/components/exercise/template-exercise-gallery";
import {
  areExercisesClinicallyDuplicate,
  deduplicateExerciseBlocks,
  deduplicateWithinSingleTemplate,
  formatCanonicalExerciseTitle,
  hasOverlappingImageHashes,
  normalizeExerciseTitleKey,
  type DeduplicableExerciseBlock,
} from "@/lib/exercise/dedupe";

function makeBlock(
  overrides: Partial<DeduplicableExerciseBlock> & Pick<DeduplicableExerciseBlock, "blockId" | "displayName">,
): DeduplicableExerciseBlock {
  return {
    extractedText: overrides.displayName,
    sourceTemplate: "運動圖總庫.docx",
    templateLabel: "運動圖總庫",
    bodyPart: "下肢",
    defaultDose: "",
    imageKey: overrides.blockId,
    imageHashes: [],
    images: [],
    ...overrides,
  };
}

describe("exercise library & gallery deduplication", () => {
  it("normalizes fullwidth/halfwidth brackets, symbol spacing (<>, ->, /), and trailing punctuation", () => {
    expect(formatCanonicalExerciseTitle("坐<> 站")).toBe("坐 <> 站");
    expect(formatCanonicalExerciseTitle("坐< > 站")).toBe("坐 <> 站");
    expect(formatCanonicalExerciseTitle("坐 <>站。")).toBe("坐 <> 站");
    expect(formatCanonicalExerciseTitle("肩前屈運動（坐）")).toBe("肩前屈運動(坐)");
    expect(formatCanonicalExerciseTitle("半蹲 / 四頭肌強化（ 站 ）")).toBe("半蹲/四頭肌強化(站)");
    expect(formatCanonicalExerciseTitle("坐骨\u00e0膝蓋")).toBe("坐骨 -> 膝蓋");
    expect(formatCanonicalExerciseTitle("電療()")).toBe("電療");

    expect(normalizeExerciseTitleKey("坐<> 站")).toBe(normalizeExerciseTitleKey("坐 <> 站"));
    expect(normalizeExerciseTitleKey("收下巴強化運動（仰卧）")).toBe(
      normalizeExerciseTitleKey("收下巴強化運動(仰臥)"),
    );
  });

  it("collapses `坐 <> 站` and `坐<> 站` across 運動圖總庫.docx and templates into a single canonical card", () => {
    const masterSitToStand = makeBlock({
      blockId: "master-sit-stand",
      displayName: "坐 <> 站",
      extractedText: "坐 <> 站 移到椅邊，腳尖不可超過膝頭，將上身重心向前移，慢慢站起身。",
      sourceTemplate: "運動圖總庫.docx",
      templateLabel: "運動圖總庫",
      bodyPart: "轉移",
      defaultDose: "重覆10次",
      imageKey: "hash-sit|hash-stand",
      imageHashes: ["hash-sit", "hash-stand"],
      images: [
        { pixelWidth: 600, pixelHeight: 600, webSupported: true },
        { pixelWidth: 600, pixelHeight: 600, webSupported: true },
      ],
    });

    const templateSitToStandCropped = makeBlock({
      blockId: "poor-balance-sit-stand",
      displayName: "坐<> 站",
      extractedText: "坐< > 站 移到椅邊，腳尖不可超過膝頭，將上身重心向前移，慢慢站起身，做10下。",
      sourceTemplate: "Poor balance.docx",
      templateLabel: "Poor balance",
      bodyPart: "轉移",
      defaultDose: "",
      // Re-encoded composite image in template has a different SHA-256 hash
      imageKey: "hash-composite-reencoded",
      imageHashes: ["hash-composite-reencoded"],
      images: [{ pixelWidth: 420, pixelHeight: 300, webSupported: true }],
    });

    const templatePartialHashOverlap = makeBlock({
      blockId: "general-sit-stand",
      displayName: "坐<>站",
      extractedText: "坐<>站 移到椅邊，慢慢站起身。",
      sourceTemplate: "General.docx",
      templateLabel: "General",
      bodyPart: "轉移",
      imageKey: "hash-stand",
      imageHashes: ["hash-stand"],
    });

    expect(hasOverlappingImageHashes(["hash-sit", "hash-stand"], ["hash-stand"])).toBe(true);
    expect(areExercisesClinicallyDuplicate(masterSitToStand, templateSitToStandCropped)).toBe(true);
    expect(areExercisesClinicallyDuplicate(masterSitToStand, templatePartialHashOverlap)).toBe(true);

    const deduped = deduplicateExerciseBlocks([
      templateSitToStandCropped,
      masterSitToStand,
      templatePartialHashOverlap,
    ]);

    expect(deduped).toHaveLength(1);
    expect(deduped[0].canonical.blockId).toBe("master-sit-stand");
    expect(deduped[0].canonical.displayName).toBe("坐 <> 站");
    expect(deduped[0].canonical.defaultDose).toBe("重覆10次");
    expect(deduped[0].memberBlockIds).toEqual(
      expect.arrayContaining(["master-sit-stand", "poor-balance-sit-stand", "general-sit-stand"]),
    );
    expect(deduped[0].templateLabels).toEqual(["運動圖總庫", "Poor balance", "General"]);
  });

  it("merges fullwidth/halfwidth parenthetical duplicates and strips patient-specific side overrides when choosing canonical", () => {
    const patientSpecific = makeBlock({
      blockId: "tpl-shoulder-flex",
      displayName: "肩前屈運動（坐）",
      extractedText: "肩前屈運動（坐） 只做右手 雙手握士的向上舉起，維持5秒，不用去到太高。",
      sourceTemplate: "R shoulder pain.docx",
      templateLabel: "R shoulder pain",
      bodyPart: "肩",
      imageKey: "hash-reencoded-1",
      imageHashes: ["hash-reencoded-1"],
    });

    const cleanMaster = makeBlock({
      blockId: "master-shoulder-flex",
      displayName: "肩前屈運動(坐)",
      extractedText: "肩前屈運動(坐) 雙手握士的向上舉起，維持5-10秒，重覆10次。",
      sourceTemplate: "運動圖總庫.docx",
      templateLabel: "運動圖總庫",
      bodyPart: "肩",
      defaultDose: "維持5-10秒，重覆10次",
      imageKey: "hash-master-1",
      imageHashes: ["hash-master-1"],
    });

    const deduped = deduplicateExerciseBlocks([patientSpecific, cleanMaster]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].canonical.blockId).toBe("master-shoulder-flex");
  });

  it("strictly preserves clinically distinct postures `(坐)` vs `(站)` vs `(仰臥)` and Left vs Right", () => {
    const kneeExtSitting = makeBlock({
      blockId: "knee-sit",
      displayName: "四頭肌強化運動(坐)",
      extractedText: "坐在椅上，伸直膝頭，維持5秒。",
      bodyPart: "膝",
      sourceTemplate: "運動圖總庫.docx",
    });

    const kneeExtStanding = makeBlock({
      blockId: "knee-stand",
      displayName: "四頭肌強化運動(站)",
      extractedText: "扶穩椅子站立，微蹲強化四頭肌，維持5秒。",
      bodyPart: "膝",
      sourceTemplate: "Knee OA.docx",
    });

    const neckLying = makeBlock({
      blockId: "neck-lying",
      displayName: "收下巴強化運動(仰臥)",
      extractedText: "仰臥在床上，收起下巴，維持5秒。",
      bodyPart: "頸",
      sourceTemplate: "運動圖總庫.docx",
    });

    const neckSitting = makeBlock({
      blockId: "neck-sitting",
      displayName: "收下巴強化運動(坐)",
      extractedText: "坐在椅上，收起下巴，維持5秒。",
      bodyPart: "頸",
      sourceTemplate: "Neck pain.docx",
    });

    const stretchLeft = makeBlock({
      blockId: "stretch-l",
      displayName: "側頸伸展(左)",
      extractedText: "左手輕拉頭部向左側伸展。",
      bodyPart: "頸",
      sourceTemplate: "Template A.docx",
    });

    const stretchRight = makeBlock({
      blockId: "stretch-r",
      displayName: "側頸伸展(右)",
      extractedText: "右手輕拉頭部向右側伸展。",
      bodyPart: "頸",
      sourceTemplate: "Template B.docx",
    });

    expect(areExercisesClinicallyDuplicate(kneeExtSitting, kneeExtStanding)).toBe(false);
    expect(areExercisesClinicallyDuplicate(neckLying, neckSitting)).toBe(false);
    expect(areExercisesClinicallyDuplicate(stretchLeft, stretchRight)).toBe(false);

    const groups = deduplicateExerciseBlocks([
      kneeExtSitting,
      kneeExtStanding,
      neckLying,
      neckSitting,
      stretchLeft,
      stretchRight,
    ]);
    expect(groups).toHaveLength(6);
  });

  it("strictly preserves all 4 distinct `電療` body-site cards (`腰背`, `膝部`, `單肩`, `頸肩/雙肩`)", () => {
    const tensSites = [
      makeBlock({
        blockId: "tens-back",
        displayName: "電療(腰背)",
        extractedText: "把4塊電極貼貼在腰背痛的部位，調節度數至案主感到舒服，時間:20 min",
        bodyPart: "止痛",
        defaultDose: "20分鐘",
        imageHashes: ["hash-tens-1"],
      }),
      makeBlock({
        blockId: "tens-knee",
        displayName: "電療(膝部)",
        extractedText: "把4塊電極貼貼在膝痛的部位，調節度數至案主感到舒服，時間:20 min",
        bodyPart: "止痛",
        defaultDose: "20分鐘",
        imageHashes: ["hash-tens-2"],
      }),
      makeBlock({
        blockId: "tens-shoulder",
        displayName: "電療(單肩)",
        extractedText: "把電極貼貼在肩痛的部位，調節度數至案主感到舒服，時間:20 min",
        bodyPart: "止痛",
        defaultDose: "20分鐘",
        imageHashes: ["hash-tens-3"],
      }),
      makeBlock({
        blockId: "tens-neck-shoulder",
        displayName: "電療(頸肩/雙肩)",
        extractedText: "把4塊電極貼貼在頸肩痛的部位，調節度數至案主感到舒服，時間:20 min",
        bodyPart: "止痛",
        defaultDose: "20分鐘",
        imageHashes: ["hash-tens-4"],
      }),
    ];

    const groups = deduplicateExerciseBlocks(tensSites);
    expect(groups).toHaveLength(4);
    expect(groups.map((g) => g.canonical.displayName)).toEqual([
      "電療(腰背)",
      "電療(膝部)",
      "電療(單肩)",
      "電療(頸肩/雙肩)",
    ]);
  });

  it("keeps distinct equipment progressions separate (free vs TheraBand vs Sandbag vs UNIGYM)", () => {
    const freeKick = makeBlock({
      blockId: "kick-free",
      displayName: "踢腿(坐)",
      extractedText: "坐在椅上，慢慢伸直膝部踢腿，維持5秒，重覆10次。",
      sourceTemplate: "運動圖總庫.docx",
      imageHashes: ["hash-kick"],
    });

    const sandbagKickReusingPhoto = makeBlock({
      blockId: "kick-sandbag",
      displayName: "踢腿(坐)",
      extractedText: "腳眼綁上沙包，坐在椅上慢慢伸直膝部踢腿，維持5秒，重覆10次。",
      sourceTemplate: "沙包 Poor balance.docx",
      // Even when a sandbag template reuses the exact same illustration hash, sandbag progression stays distinct
      imageHashes: ["hash-kick"],
    });

    const unigymKnee = makeBlock({
      blockId: "kick-unigym",
      displayName: "踢腿(坐)",
      extractedText: "主機置於地上，拉繩扣腳踝，坐姿踢腿15次。",
      sourceTemplate: "UNIGYM運動圖庫.docx",
      imageHashes: ["hash-unigym-kick"],
    });

    expect(areExercisesClinicallyDuplicate(freeKick, sandbagKickReusingPhoto)).toBe(false);
    expect(areExercisesClinicallyDuplicate(freeKick, unigymKnee)).toBe(false);
    expect(deduplicateExerciseBlocks([freeKick, sandbagKickReusingPhoto, unigymKnee])).toHaveLength(3);
  });

  it("preserves multi-category membership (e.g. UNIGYM warm-up sharing master image hash stays visible in both 膝 and UNIGYM)", () => {
    const blocks: GalleryCatalogBlock[] = [
      {
        blockId: "master-squat",
        imageKey: "hash-squat",
        displayName: "半蹲/四頭肌強化(站)",
        extractedText: "扶穩助行架半蹲，維持5秒，重覆10次。",
        sourceTemplate: "運動圖總庫.docx",
        templateLabel: "運動圖總庫",
        rowIndex: 0,
        bodyPart: "膝",
        lateralitySupport: false,
        defaultDose: "維持5秒，重覆10次",
        images: [],
      },
      {
        blockId: "unigym-warmup-squat",
        imageKey: "hash-squat",
        displayName: "半蹲 / 四頭肌強化（站）",
        extractedText: "扶穩椅子半蹲，維持5秒，重覆10次。",
        sourceTemplate: "UNIGYM1.docx",
        templateLabel: "UNIGYM1",
        rowIndex: 0,
        bodyPart: "UNIGYM",
        lateralitySupport: false,
        defaultDose: "",
        images: [],
      },
    ];

    const state = buildGalleryCategoryState(blocks);
    expect(state.cards).toHaveLength(1);
    expect(state.cards[0].categories).toEqual(expect.arrayContaining(["膝", "UNIGYM"]));
    expect(state.cards[0].block.templateLabel).toBe("運動圖總庫 等 2 份範本");

    expect(filterGalleryCategoryCards({ cards: state.cards, activeBodyPart: "膝", search: "" })).toHaveLength(1);
    expect(filterGalleryCategoryCards({ cards: state.cards, activeBodyPart: "UNIGYM", search: "" })).toHaveLength(1);
  });

  it("deduplicates accidental duplicate rows inside a single template while preserving distinct UNIGYM sitting vs standing rows", () => {
    const singleTemplateWithAccidentalDup = [
      makeBlock({
        blockId: "row-1",
        displayName: "坐<> 站",
        extractedText: "坐<> 站 移到椅邊慢慢站起。",
        sourceTemplate: "Custom.docx",
        imageHashes: ["h1"],
      }),
      makeBlock({
        blockId: "row-2",
        displayName: "坐 <> 站",
        extractedText: "坐 <> 站 移到椅邊慢慢站起。",
        sourceTemplate: "Custom.docx",
        imageHashes: ["h1"],
      }),
      makeBlock({
        blockId: "row-3",
        displayName: "膝關節屈伸",
        extractedText: "膝關節屈伸 (大腿後肌訓練/膕繩肌強化(站)) 主機置於地上。",
        sourceTemplate: "Custom.docx",
        imageHashes: ["h2"],
      }),
      makeBlock({
        blockId: "row-4",
        displayName: "膝關節屈伸",
        extractedText: "膝關節屈伸 (踢腿(坐)) 主機置於椅下。",
        sourceTemplate: "Custom.docx",
        imageHashes: ["h3"],
      }),
    ];

    const cleaned = deduplicateWithinSingleTemplate(singleTemplateWithAccidentalDup);
    expect(cleaned).toHaveLength(3);
    expect(cleaned[0].displayName).toBe("坐 <> 站");
  });

  it("verifies real exercise-catalog.json (when present locally) collapses `坐 <> 站` to 1 card and preserves all 4 `電療` sites", () => {
    const catalogPath = path.join(process.cwd(), "data", "local", "exercise-catalog.json");
    if (!fs.existsSync(catalogPath)) return;

    const raw = JSON.parse(fs.readFileSync(catalogPath, "utf8")) as {
      blocks?: Array<
        DeduplicableExerciseBlock & {
          rowIndex: number;
          templateLabel: string;
          lateralitySupport?: boolean;
          images?: Array<{ pixelWidth?: number; pixelHeight?: number; webSupported?: boolean }>;
        }
      >;
    };
    const blocks = raw.blocks ?? [];
    if (blocks.length === 0) return;

    const groups = deduplicateExerciseBlocks(blocks);

    // 1. `坐 <> 站` must appear once in the deduplicated library view
    const sitToStandGroups = groups.filter(
      (g) => normalizeExerciseTitleKey(g.canonical.displayName) === normalizeExerciseTitleKey("坐 <> 站"),
    );
    expect(sitToStandGroups).toHaveLength(1);
    expect(sitToStandGroups[0].canonical.displayName).toBe("坐 <> 站");
    expect(sitToStandGroups[0].memberBlockIds.length).toBeGreaterThan(1);

    // 2. All present `電療(...)` body-site cards in 運動圖總庫.docx must remain separate
    const masterTens = blocks.filter(
      (b) => b.sourceTemplate === "運動圖總庫.docx" && b.displayName.startsWith("電療("),
    );
    if (masterTens.length >= 4) {
      const dedupedTens = groups.filter((g) => g.canonical.displayName.startsWith("電療("));
      expect(dedupedTens.length).toBeGreaterThanOrEqual(4);
    }

    // 3. Every master library block in 運動圖總庫.docx must be preserved (never falsely merged with another master block)
    const masterBlocks = blocks.filter((b) => b.sourceTemplate === "運動圖總庫.docx");
    const canonicalIdsFromMaster = groups.filter((g) => g.canonical.sourceTemplate === "運動圖總庫.docx");
    expect(canonicalIdsFromMaster).toHaveLength(masterBlocks.length);
  });
});
