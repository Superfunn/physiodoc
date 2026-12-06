import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { applyExerciseTemplate, buildStructuredRemarks } from "@/lib/docx/exercise";
import { visibleText } from "@/lib/docx/ooxml";
import { assembleExerciseDocx } from "@/lib/exercise/assemble";
import {
  applyEquipmentToInstructionText,
  BAND_COLOR_OPTIONS,
  buildEquipmentRemarkSegments,
  normalizeSandbagWeight,
  SANDBAG_WEIGHT_OPTIONS,
  sanitizeBandColorChoice,
  sanitizeSandbagWeightChoice,
} from "@/lib/exercise/equipment";
import { maskTemplateLabel } from "@/lib/exercise/media";
import type { ExerciseBlock } from "@/lib/exercise/types";

describe("equipment remarks, row substitution, and template label preservation", () => {
  it("exposes strictly the valid band colors (無／不用橡筋 + 黃色, 紅色, 藍色) and sandbag weights (無／無沙包 + 2LBS, 3LBS, 4LBS)", () => {
    expect(BAND_COLOR_OPTIONS.map((opt) => opt.value)).toEqual([
      "none",
      "黃色",
      "紅色",
      "藍色",
    ]);
    expect(SANDBAG_WEIGHT_OPTIONS.map((opt) => opt.value)).toEqual([
      "none",
      "2LBS",
      "3LBS",
      "4LBS",
    ]);

    // Sanitizers accept valid options and safely reset obsolete/invalid stored values
    expect(sanitizeBandColorChoice("黃色")).toBe("黃色");
    expect(sanitizeBandColorChoice("紅")).toBe("紅色");
    expect(sanitizeBandColorChoice("藍色橡筋帶")).toBe("藍色");
    expect(sanitizeBandColorChoice("none")).toBe("none");
    expect(sanitizeBandColorChoice("無")).toBe("none");
    expect(sanitizeBandColorChoice("綠色")).toBe("");
    expect(sanitizeBandColorChoice("黑色")).toBe("");
    expect(sanitizeBandColorChoice("銀色")).toBe("");

    expect(sanitizeSandbagWeightChoice("2LBS")).toBe("2LBS");
    expect(sanitizeSandbagWeightChoice("3 lbs")).toBe("3LBS");
    expect(sanitizeSandbagWeightChoice("4lbs")).toBe("4LBS");
    expect(sanitizeSandbagWeightChoice("none")).toBe("none");
    expect(sanitizeSandbagWeightChoice("無")).toBe("none");
    expect(sanitizeSandbagWeightChoice("1kg")).toBe("");
    expect(sanitizeSandbagWeightChoice("1.5kg")).toBe("");
    expect(sanitizeSandbagWeightChoice("1LBS")).toBe("");
  });

  it("preserves safe clinical Chinese template names like 沙包 Poor balance.docx while masking patient-name templates", () => {
    expect(maskTemplateLabel("沙包 Poor balance.docx")).toBe("沙包 Poor balance");
    expect(maskTemplateLabel("沙包 ex.docx")).toBe("沙包 ex");
    expect(maskTemplateLabel("陳大文 hip ex.docx")).toBe("個案範本 (hip ex)");
  });

  it("formats band-only, sandbag-only, both, and none remarks cleanly", () => {
    // Band only, no sandbag
    expect(
      buildEquipmentRemarkSegments({ bandColor: "黃色", sandbagWeight: "none" }),
    ).toEqual(["黃色橡筋", "無沙包"]);

    // Sandbag only, no band
    expect(
      buildEquipmentRemarkSegments({ bandColor: "none", sandbagWeight: "3LBS" }),
    ).toEqual(["不用橡筋", "3LBS 沙包"]);

    // Both band and sandbag
    expect(
      buildEquipmentRemarkSegments({ bandColor: "紅色", sandbagWeight: "2LBS" }),
    ).toEqual(["紅色橡筋", "2LBS 沙包"]);

    // Structured remarks combined with clinical facts:
    // Non-stroke / non-fracture general fall/balance cases omit `患側...`
    expect(
      buildStructuredRemarks({
        diagnosis: "跌倒後平衡差",
        side: "未指定",
        bandColor: "黃色",
        sandbagWeight: "none",
      }),
    ).toBe("跌倒後平衡差；黃色橡筋；無沙包");

    expect(
      buildStructuredRemarks({
        diagnosis: "COPD 氣促",
        side: "雙側",
        bandColor: "黃色",
        sandbagWeight: "none",
      }),
    ).toBe("COPD 氣促；黃色橡筋；無沙包");

    // Stroke or fracture cases WITH a specified side DO show `患側...` (and NEVER `患側未指定`)
    expect(
      buildStructuredRemarks({
        diagnosis: "右腦中風 (R CVA)",
        side: "左",
        bandColor: "黃色",
        sandbagWeight: "none",
      }),
    ).toBe("右腦中風 (R CVA)，患側左；黃色橡筋；無沙包");

    expect(
      buildStructuredRemarks({
        diagnosis: "左股骨頸骨折 (#NOF)",
        side: "未指定",
        bandColor: "黃色",
        sandbagWeight: "none",
      }),
    ).toBe("左股骨頸骨折 (#NOF)；黃色橡筋；無沙包");
  });

  it("normalizes sandbag weights and substitutes row instruction text cleanly across template variations", () => {
    expect(normalizeSandbagWeight("2 lbs")).toBe("2LBS");
    expect(normalizeSandbagWeight("3lbs")).toBe("3LBS");
    expect(normalizeSandbagWeight("4 LBS")).toBe("4LBS");
    expect(normalizeSandbagWeight("無")).toBe("");

    const bandCue = "二頭肌強化(坐)坐在黃色橡筋帶上，雙手拿著橡筋帶，屈起手肘，維持10秒。";
    expect(applyEquipmentToInstructionText(bandCue, { bandColor: "紅色" })).toContain(
      "坐在紅色橡筋帶上",
    );
    expect(applyEquipmentToInstructionText(bandCue, { bandColor: "紅色" })).not.toContain("黃色");
    expect(applyEquipmentToInstructionText("雙手拉紅色橡筋如圖", { bandColor: "藍色" })).toContain(
      "雙手拉藍色橡筋如圖",
    );

    const sandbagCue = "踢腿(坐)用沙包綁腳腕位置，左膝頭慢慢盡量伸直，維持10秒。";
    expect(applyEquipmentToInstructionText(sandbagCue, { sandbagWeight: "2LBS" })).toContain(
      "用2LBS沙包綁腳腕位置",
    );
    const existingWeightCue = "踢腿(坐)用3LBS沙包綁腳腕位置，左膝頭慢慢盡量伸直。";
    expect(applyEquipmentToInstructionText(existingWeightCue, { sandbagWeight: "4LBS" })).toContain(
      "用4LBS沙包綁腳腕位置",
    );
    expect(applyEquipmentToInstructionText("用2kg沙包綁腳腕位置", { sandbagWeight: "3LBS" })).toContain(
      "用3LBS沙包綁腳腕位置",
    );
  });

  it("renders band & sandbag remarks and updated instructions into assembled Exercise .docx", () => {
    const sampleDocXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc></w:tr>
<w:tr>
<w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
<w:tc><w:p/></w:tc>
<w:tc><w:p><w:r><w:t>二頭肌強化(坐)</w:t></w:r></w:p><w:p><w:r><w:t>坐在黃色橡筋帶上，雙手拿著橡筋帶，屈起手肘。</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>重覆10次</w:t></w:r></w:p></w:tc>
</w:tr>
<w:tr>
<w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc>
<w:tc><w:p/></w:tc>
<w:tc><w:p><w:r><w:t>踢腿(坐)</w:t></w:r></w:p><w:p><w:r><w:t>用沙包綁腳腕位置，左膝頭慢慢盡量伸直。</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>左右做10次</w:t></w:r></w:p></w:tc>
</w:tr>
</w:tbl>
</w:body>
</w:document>`;

    const tplZip = new PizZip();
    tplZip.file("word/document.xml", sampleDocXml);
    tplZip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`);
    const tplBytes = tplZip.generate({ type: "nodebuffer" }) as Buffer;

    const blocks: ExerciseBlock[] = [
      {
        blockId: "0000000000000001",
        displayName: "二頭肌強化(坐)",
        extractedText: "二頭肌強化(坐)坐在黃色橡筋帶上，雙手拿著橡筋帶，屈起手肘。",
        sourceTemplate: "沙包 Poor balance.docx",
        rowIndex: 0,
        imageHashes: [],
        bodyPart: "肘",
        lateralitySupport: false,
      },
      {
        blockId: "0000000000000002",
        displayName: "踢腿(坐)",
        extractedText: "踢腿(坐)用沙包綁腳腕位置，左膝頭慢慢盡量伸直。",
        sourceTemplate: "沙包 Poor balance.docx",
        rowIndex: 1,
        imageHashes: [],
        bodyPart: "膝",
        lateralitySupport: true,
      },
    ];

    const assembled = assembleExerciseDocx({
      templates: [{ fileName: "沙包 Poor balance.docx", bytes: tplBytes }],
      blocks,
      items: [
        { blockId: "0000000000000001", dose: "重覆10次", laterality: "" },
        { blockId: "0000000000000002", dose: "左右做10次", laterality: "" },
      ],
      equipment: { bandColor: "藍色", sandbagWeight: "3LBS" },
    });

    const rendered = applyExerciseTemplate(assembled, {
      name: "測試長者",
      caseNumber: "26000001S",
      date: "29.11.2026",
      bandColor: "藍色",
      sandbagWeight: "3LBS",
    });

    const finalText = visibleText(new PizZip(rendered).file("word/document.xml")?.asText() ?? "");
    expect(finalText).toContain("備註： 藍色橡筋；3LBS 沙包；");
    expect(finalText).toContain("坐在藍色橡筋帶上");
    expect(finalText).toContain("用3LBS沙包綁腳腕位置");
    expect(finalText).not.toContain("黃色橡筋");
  });
});
