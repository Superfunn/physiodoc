import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import {
  BODY_PART_ORDER,
  buildGalleryCategoryState,
  filterGalleryCategoryCards,
  type GalleryCatalogBlock,
} from "@/components/exercise/template-exercise-gallery";
import { blocksInDocx, inferBodyPart, isUnigymExerciseBlock, UNIGYM_CATEGORY } from "@/lib/exercise/blocks";
import { mergeCatalog } from "@/lib/exercise/catalog";
import {
  buildStandardTemplateFromReferenceDocx,
  inferBodyPartFromHeadingOrTitle,
  UNIGYM_LIBRARY_TEMPLATE_NAME,
} from "@/lib/exercise/master-library";
import { extractTemplateRowMedia } from "@/lib/exercise/media";

const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("UNIGYM exercise extraction, categorization, and gallery filtering", () => {
  it("categorizes exercises extracted from UNIGYM templates or mentioning UNIGYM / 主機置於 as UNIGYM", () => {
    expect(isUnigymExerciseBlock({ sourceTemplate: "UNIGYM1.docx" })).toBe(true);
    expect(isUnigymExerciseBlock({ sourceTemplate: "UNIGYM2.docx" })).toBe(true);
    expect(isUnigymExerciseBlock({ sourceTemplate: UNIGYM_LIBRARY_TEMPLATE_NAME })).toBe(true);
    expect(isUnigymExerciseBlock({ sourceTemplate: "Uni Gym 運動圖.docx" })).toBe(true);
    expect(isUnigymExerciseBlock({ extractedText: "坐姿划船 主機置於胸前高度" })).toBe(true);
    expect(isUnigymExerciseBlock({ sourceTemplate: "LBP package 2.docx", displayName: "腰部旋轉運動(坐)" })).toBe(false);

    expect(inferBodyPart("手搖車運動 主機置於胸前高度")).toBe(UNIGYM_CATEGORY);
    expect(
      inferBodyPartFromHeadingOrTitle("上肢運動", "手關節屈伸", "手關節屈伸", UNIGYM_LIBRARY_TEMPLATE_NAME),
    ).toBe(UNIGYM_CATEGORY);
  });

  it("extracts blocks from standard UNIGYM templates with bodyPart = UNIGYM and preserves UNIGYM across mergeCatalog", () => {
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<w:body>
<w:tbl>
  <w:tr>
    <w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
  </w:tr>
  <w:tr>
    <w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
    <w:tc>
      <w:p><w:r><w:drawing><wp:extent cx="1500000" cy="1500000"/><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>
      <w:p><w:r><w:t>坐姿划船</w:t></w:r></w:p>
      <w:p><w:r><w:t>主機置於胸前高度，慢慢向後拉，左右做10次。</w:t></w:r></w:p>
    </w:tc>
    <w:tc><w:p><w:r><w:t>左右做10次</w:t></w:r></w:p></w:tc>
  </w:tr>
</w:tbl>
</w:body>
</w:document>`;

    const zip = new PizZip();
    zip.file("word/document.xml", docXml);
    zip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/row1.png"/></Relationships>`,
    );
    zip.file("word/media/row1.png", SAMPLE_PNG);
    const bytes = zip.generate({ type: "nodebuffer" }) as Buffer;

    const extracted = blocksInDocx(bytes, "UNIGYM1.docx");
    expect(extracted).toHaveLength(1);
    expect(extracted[0].bodyPart).toBe(UNIGYM_CATEGORY);

    // Even if a stale previous catalog saved an old bodyPart ("上肢") for that blockId/hash, mergeCatalog keeps UNIGYM
    const merged = mergeCatalog(
      {
        blocks: [{ ...extracted[0], bodyPart: "上肢" }],
        pairs: [],
        doses: [],
      },
      extracted,
    );
    expect(merged[0].bodyPart).toBe(UNIGYM_CATEGORY);
  });

  it("converts 4-column Uni Gym 運動圖.docx reference tables cleanly (skipping header rows, stripping machine parameter columns, merging subtitle qualifiers, and keeping cropped game rows distinct)", () => {
    const pngVariant = (seed: number) => Buffer.concat([SAMPLE_PNG, Buffer.from([seed])]);

    const refXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<w:body>
<w:p><w:r><w:t>運動目錄</w:t></w:r></w:p>
<w:p><w:r><w:t>TOC \\o "1-3" 上肢運動 PAGEREF _Toc1 \\h 1</w:t></w:r></w:p>
<w:p><w:r><w:t>上肢運動</w:t></w:r></w:p>
<w:tbl>
  <w:tr>
    <w:tc><w:p><w:r><w:t>項目</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>模式</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>參數</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>圖片</w:t></w:r></w:p></w:tc>
  </w:tr>
  <w:tr>
    <w:tc>
      <w:p><w:r><w:t>肘關節屈伸</w:t></w:r></w:p>
      <w:p><w:r><w:t>(二頭肌強化)</w:t></w:r></w:p>
      <w:p><w:r><w:t>主機置於胸前高度，向自己屈起，定5-10秒，左右做10次</w:t></w:r></w:p>
    </w:tc>
    <w:tc><w:p><w:r><w:t>抗阻</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>時間</w:t></w:r></w:p><w:p><w:r><w:t>阻力2-10KG</w:t></w:r></w:p></w:tc>
    <w:tc>
      <w:p><w:r><w:drawing><wp:extent cx="1600000" cy="1400000"/><a:blip r:embed="rIdBiceps"/><a:srcRect l="16462" t="-5359" r="16582"/></w:drawing></w:r></w:p>
    </w:tc>
  </w:tr>
</w:tbl>
<w:p><w:r><w:t>遊戲</w:t></w:r></w:p>
<w:tbl>
  <w:tr>
    <w:tc><w:p><w:r><w:t>3D賽車</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>阻力 低/中/高</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>時間</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:drawing><wp:extent cx="1500000" cy="1200000"/><a:blip r:embed="rIdGame"/><a:srcRect l="30979" t="4391" r="34077" b="70042"/></w:drawing></w:r></w:p></w:tc>
  </w:tr>
  <w:tr>
    <w:tc><w:p><w:r><w:t>雙人彈球</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>阻力 低/中/高</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>時間</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:drawing><wp:extent cx="1500000" cy="1200000"/><a:blip r:embed="rIdGame"/><a:srcRect l="3417" t="36646" r="4500" b="32961"/></w:drawing></w:r></w:p></w:tc>
  </w:tr>
</w:tbl>
</w:body>
</w:document>`;

    const zip = new PizZip();
    zip.file("word/document.xml", refXml);
    zip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rIdBiceps" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/biceps.png"/>` +
        `<Relationship Id="rIdGame" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/games.jpeg"/>` +
        `</Relationships>`,
    );
    zip.file("word/media/biceps.png", pngVariant(1));
    zip.file("word/media/games.jpeg", pngVariant(2));

    const built = buildStandardTemplateFromReferenceDocx(
      zip.generate({ type: "nodebuffer" }) as Buffer,
      UNIGYM_LIBRARY_TEMPLATE_NAME,
    );
    expect(built).not.toBeNull();
    if (!built) return;

    expect(built.entries).toHaveLength(3);
    expect(built.entries.map((e) => e.title)).toEqual([
      "肘關節屈伸(二頭肌強化)",
      "3D賽車",
      "雙人彈球",
    ]);
    expect(built.entries.every((e) => e.bodyPart === UNIGYM_CATEGORY)).toBe(true);
    expect(built.entries[0].extractedText).not.toContain("阻力2-10KG");
    expect(built.entries[0].defaultDose).toBe("定5-10秒，左右做10次");

    // Negative srcRect attribute t="-5359" is safely stripped while valid positive crops remain intact
    const rowMedia = extractTemplateRowMedia(built.templateBytes);
    expect(rowMedia.get(0)?.images[0]?.meta.srcRect).toEqual({ l: 16462, t: 0, r: 16582, b: 0 });
    expect(rowMedia.get(1)?.images[0]?.meta.hasCrop).toBe(true);
    expect(rowMedia.get(2)?.images[0]?.meta.hasCrop).toBe(true);
  });

  it("places UNIGYM chip cleanly in BODY_PART_ORDER and retains 100% of UNIGYM exercises even when deduplicated with 運動圖總庫.docx", () => {
    expect(BODY_PART_ORDER[0]).toBe("全部");
    expect(BODY_PART_ORDER[1]).toBe("UNIGYM");

    const sampleBlocks: GalleryCatalogBlock[] = [
      // Canonical master library exercise sharing an image with UNIGYM1.docx
      {
        blockId: "master_squat_001",
        imageKey: "shared_squat_hash",
        displayName: "半蹲/四頭肌強化(站)",
        extractedText: "半蹲/四頭肌強化(站) 手扶穩固物，慢慢屈曲雙膝，停10秒，重覆10次。",
        sourceTemplate: "運動圖總庫.docx",
        templateLabel: "運動圖總庫",
        rowIndex: 0,
        bodyPart: "膝",
        lateralitySupport: true,
        defaultDose: "停10秒，重覆10次",
        images: [],
      },
      // Same warm-up exercise inside UNIGYM1.docx
      {
        blockId: "unigym1_squat_05",
        imageKey: "shared_squat_hash",
        displayName: "半蹲/四頭肌強化(站)",
        extractedText: "半蹲/四頭肌強化(站) 手扶穩固物，慢慢屈曲雙膝，停10秒，重覆10次。",
        sourceTemplate: "UNIGYM1.docx",
        templateLabel: "UNIGYM1",
        rowIndex: 5,
        bodyPart: "UNIGYM",
        lateralitySupport: true,
        defaultDose: "重覆10次",
        images: [],
      },
      // Dedicated UNIGYM machine exercise in UNIGYM運動圖庫.docx + UNIGYM2.docx
      {
        blockId: "unigym_lib_row12",
        imageKey: "unigym_lib_row_hash",
        displayName: "坐姿划船(拉背)",
        extractedText: "坐姿划船(拉背) 主機置於胸前高度 手伸直握手把，坐直，慢慢向後拉，定5-10秒，左右做10次。",
        sourceTemplate: UNIGYM_LIBRARY_TEMPLATE_NAME,
        templateLabel: "UNIGYM運動圖庫",
        rowIndex: 12,
        bodyPart: "UNIGYM",
        lateralitySupport: true,
        defaultDose: "定5-10秒，左右做10次",
        images: [],
      },
      {
        blockId: "unigym2_row02",
        imageKey: "unigym2_row_hash",
        displayName: "坐姿划船",
        extractedText: "坐姿划船 (拉背) 4KG 主機置於胸前高度 手伸直握手把，坐直，慢慢向後拉，定5-10秒，左右做10次。",
        sourceTemplate: "UNIGYM2.docx",
        templateLabel: "UNIGYM2",
        rowIndex: 2,
        bodyPart: "UNIGYM",
        lateralitySupport: true,
        defaultDose: "左右做10次",
        images: [],
      },
      // Distinct UNIGYM game rows sharing one cropped screenshot in UNIGYM運動圖庫.docx
      {
        blockId: "unigym_game_1",
        imageKey: "shared_game_sheet_hash",
        displayName: "3D賽車",
        extractedText: "3D賽車",
        sourceTemplate: UNIGYM_LIBRARY_TEMPLATE_NAME,
        templateLabel: "UNIGYM運動圖庫",
        rowIndex: 23,
        bodyPart: "UNIGYM",
        lateralitySupport: true,
        defaultDose: "",
        images: [],
      },
      {
        blockId: "unigym_game_2",
        imageKey: "shared_game_sheet_hash",
        displayName: "雙人彈球",
        extractedText: "雙人彈球",
        sourceTemplate: UNIGYM_LIBRARY_TEMPLATE_NAME,
        templateLabel: "UNIGYM運動圖庫",
        rowIndex: 24,
        bodyPart: "UNIGYM",
        lateralitySupport: true,
        defaultDose: "",
        images: [],
      },
    ];

    const state = buildGalleryCategoryState(sampleBlocks);
    // 6 raw blocks collapse into 4 unique gallery cards (squat merged, rowing merged, 2 distinct games preserved)
    expect(state.cards).toHaveLength(4);
    expect(state.orderedCategories).toEqual(["全部", "UNIGYM", "膝"]);
    expect(state.categoryCounts.get("UNIGYM")).toBe(4);
    expect(state.categoryCounts.get("膝")).toBe(1);

    const unigymFiltered = filterGalleryCategoryCards({
      cards: state.cards,
      activeBodyPart: "UNIGYM",
      search: "",
    });
    expect(unigymFiltered.map((b) => b.displayName)).toEqual([
      "半蹲/四頭肌強化(站)",
      "坐姿划船(拉背)",
      "3D賽車",
      "雙人彈球",
    ]);
    expect(unigymFiltered.every((b) => b.bodyPart === "UNIGYM")).toBe(true);

    // Squat still appears under 膝 as well
    const kneeFiltered = filterGalleryCategoryCards({
      cards: state.cards,
      activeBodyPart: "膝",
      search: "",
    });
    expect(kneeFiltered.map((b) => b.displayName)).toEqual(["半蹲/四頭肌強化(站)"]);
  });
});
