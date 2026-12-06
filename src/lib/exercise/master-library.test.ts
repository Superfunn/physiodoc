import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { applyExerciseTemplate } from "@/lib/docx/exercise";
import { visibleText } from "@/lib/docx/ooxml";
import { preflightDocx } from "@/lib/docx/preflight";
import { assembleExerciseDocx } from "@/lib/exercise/assemble";
import { blocksInDocx } from "@/lib/exercise/blocks";
import {
  buildStandardTemplateFromReferenceDocx,
  extractDoseFromInstruction,
  inferBodyPartFromHeadingOrTitle,
  MASTER_LIBRARY_TEMPLATE_NAME,
  normalizeReferenceText,
} from "@/lib/exercise/master-library";
import { extractTemplateRowMedia, maskTemplateLabel } from "@/lib/exercise/media";

const SAMPLE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("master reference library (運動.docx) ingestion and export", () => {
  it("normalizes Wingdings arrows and CJK compatibility characters cleanly", () => {
    expect(normalizeReferenceText("坐骨\u00e0膝蓋，兩手握緊")).toBe("坐骨 -> 膝蓋，兩手握緊");
  });

  it("extracts default doses and maps headings to body parts accurately", () => {
    expect(
      extractDoseFromInstruction([
        "收下巴強化運動(仰臥)",
        "仰臥在床上，收起下巴，頭向後壓著枕頭，維持5-10秒，放鬆，重覆10次。",
      ]),
    ).toBe("維持5-10秒，重覆10次");

    expect(
      extractDoseFromInstruction([
        "肩部旋轉運動(坐)",
        "雙手垂放在身體兩邊，慢慢把肩部向後打圈，重覆20次，再向前打打圈，重覆20次，前後做3組。",
      ]),
    ).toBe("重覆20次，前後做3組");

    expect(
      extractDoseFromInstruction([
        "電療",
        "把4塊電極貼貼在腰背痛的部位，調節度數至案主感到舒服，時間:20 min",
      ]),
    ).toBe("20分鐘");

    expect(
      extractDoseFromInstruction([
        "步行訓練",
        "持助行架步行15分鐘，做2次。",
      ]),
    ).toBe("步行15分鐘，做2次");

    expect(inferBodyPartFromHeadingOrTitle("頸部運動", "收下巴強化運動(仰臥)", "")).toBe("頸");
    expect(inferBodyPartFromHeadingOrTitle("胸肺運動", "呼吸運動(坐)", "")).toBe("胸肺");
    expect(inferBodyPartFromHeadingOrTitle("止痛", "熱敷", "")).toBe("止痛");
    expect(inferBodyPartFromHeadingOrTitle("臀部/下肢運動", "梨狀肌伸展運動", "")).toBe("髖");
    expect(maskTemplateLabel(MASTER_LIBRARY_TEMPLATE_NAME)).toBe("運動圖總庫");
  });

  it("converts 2-column 運動.docx sections (including multi-image and text-only rows) into a 4-column standard template that exports valid Word sheets", () => {
    const refXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<w:body>
<w:p><w:r><w:t>運動目錄</w:t></w:r></w:p>
<w:p><w:r><w:t>頸部運動</w:t></w:r></w:p>
<w:tbl>
  <w:tr>
    <w:tc>
      <w:p><w:r><w:t>收下巴強化運動(仰臥)</w:t></w:r></w:p>
      <w:p><w:r><w:t>仰臥在床上，收起下巴，維持5-10秒，放鬆，重覆10次。</w:t></w:r></w:p>
    </w:tc>
    <w:tc>
      <w:p><w:r><w:drawing><wp:extent cx="1800000" cy="1400000"/><a:blip r:embed="rIdImg1"/><a:srcRect l="10000" t="0" r="0" b="0"/></w:drawing></w:r></w:p>
    </w:tc>
  </w:tr>
</w:tbl>
<w:p><w:r><w:t>平衡訓練</w:t></w:r></w:p>
<w:tbl>
  <w:tr>
    <w:tc>
      <w:p><w:r><w:t>平衡訓練(站)</w:t></w:r></w:p>
      <w:p><w:r><w:t>練單腳站立 x 5-10秒 x 5 每邊提起腳後再慢慢鬆手計時</w:t></w:r></w:p>
    </w:tc>
    <w:tc><w:p/></w:tc>
  </w:tr>
</w:tbl>
</w:body>
</w:document>`;

    const refZip = new PizZip();
    refZip.file("word/document.xml", refXml);
    refZip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/neck1.tmp"/></Relationships>`,
    );
    refZip.file("word/media/neck1.tmp", SAMPLE_PNG);
    const refBytes = refZip.generate({ type: "nodebuffer" }) as Buffer;

    const built = buildStandardTemplateFromReferenceDocx(refBytes);
    expect(built).not.toBeNull();
    if (!built) return;

    expect(built.entries).toHaveLength(2);
    expect(built.entries[0].title).toBe("收下巴強化運動(仰臥)");
    expect(built.entries[0].bodyPart).toBe("頸");
    expect(built.entries[0].defaultDose).toBe("維持5-10秒，重覆10次");
    expect(built.entries[1].title).toBe("平衡訓練(站)");
    expect(built.entries[1].bodyPart).toBe("平衡");
    expect(built.entries[1].defaultDose).toBe("5-10秒 x 5 每邊");
    expect(built.templateMeta.confirmed).toBe(true);
    expect(built.templateMeta.exercises).toEqual(["收下巴強化運動(仰臥)", "平衡訓練(站)"]);

    const blocks = blocksInDocx(built.templateBytes, built.templateFileName);
    expect(blocks).toHaveLength(2);

    const rowMedia = extractTemplateRowMedia(built.templateBytes);
    expect(rowMedia.get(0)?.images).toHaveLength(1);
    expect(rowMedia.get(0)?.images[0].meta.extension).toBe("png");
    expect(rowMedia.get(0)?.images[0].meta.hasCrop).toBe(true);
    expect(rowMedia.get(0)?.defaultDose).toBe("維持5-10秒，重覆10次");
    expect(rowMedia.get(1)?.images).toHaveLength(0);

    const assembled = assembleExerciseDocx({
      templates: [{ fileName: built.templateFileName, bytes: built.templateBytes }],
      blocks,
      items: [
        { blockId: blocks[0].blockId, dose: "維持5-10秒，重覆10次", laterality: "" },
        { blockId: blocks[1].blockId, dose: "左右各5次", laterality: "" },
      ],
      equipment: { bandColor: "none", sandbagWeight: "none" },
    });

    const rendered = applyExerciseTemplate(assembled, {
      name: "陳大文",
      caseNumber: "26000001S",
      date: "29.11.2026",
      bandColor: "none",
      sandbagWeight: "none",
    });

    expect(preflightDocx(rendered, { caseNumber: "26000001S" }).ok).toBe(true);
    const outText = visibleText(new PizZip(rendered).file("word/document.xml")?.asText() ?? "");
    expect(outText).toContain("收下巴強化運動(仰臥)");
    expect(outText).toContain("平衡訓練(站)");
    expect(outText).toContain("不用橡筋；無沙包");
  });

  it("splits multi-diagram 電療() row into 4 separate single-image cards with site-specific titles and instructions", () => {
    const pngVariant = (seed: number) => Buffer.concat([SAMPLE_PNG, Buffer.from([seed])]);

    const refXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<w:body>
<w:p><w:r><w:t>止痛</w:t></w:r></w:p>
<w:tbl>
  <w:tr>
    <w:tc>
      <w:p><w:r><w:t>電療()</w:t></w:r></w:p>
      <w:p><w:r><w:t>把4塊電極貼貼在腰背痛的部位，調節度數至案主感到舒服，時間:20 min</w:t></w:r></w:p>
    </w:tc>
    <w:tc>
      <w:p><w:r><w:drawing><wp:extent cx="1500000" cy="1500000"/><a:blip r:embed="rIdT1"/></w:drawing></w:r></w:p>
      <w:p><w:r><w:drawing><wp:extent cx="1500000" cy="1500000"/><a:blip r:embed="rIdT2"/></w:drawing></w:r></w:p>
      <w:p><w:r><w:drawing><wp:extent cx="1500000" cy="1500000"/><a:blip r:embed="rIdT3"/></w:drawing></w:r></w:p>
      <w:p><w:r><w:drawing><wp:extent cx="1500000" cy="1500000"/><a:blip r:embed="rIdT4"/></w:drawing></w:r></w:p>
    </w:tc>
  </w:tr>
</w:tbl>
</w:body>
</w:document>`;

    const refZip = new PizZip();
    refZip.file("word/document.xml", refXml);
    refZip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rIdT1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/t1.png"/>` +
        `<Relationship Id="rIdT2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/t2.png"/>` +
        `<Relationship Id="rIdT3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/t3.png"/>` +
        `<Relationship Id="rIdT4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/t4.png"/>` +
        `</Relationships>`,
    );
    refZip.file("word/media/t1.png", pngVariant(1));
    refZip.file("word/media/t2.png", pngVariant(2));
    refZip.file("word/media/t3.png", pngVariant(3));
    refZip.file("word/media/t4.png", pngVariant(4));

    const built = buildStandardTemplateFromReferenceDocx(refZip.generate({ type: "nodebuffer" }) as Buffer);
    expect(built).not.toBeNull();
    if (!built) return;

    expect(built.entries).toHaveLength(4);
    expect(built.entries.map((e) => e.title)).toEqual([
      "電療(腰背)",
      "電療(膝部)",
      "電療(單肩)",
      "電療(頸肩/雙肩)",
    ]);
    expect(built.entries.every((e) => e.bodyPart === "止痛")).toBe(true);
    expect(built.entries.every((e) => e.defaultDose === "20分鐘")).toBe(true);
    expect(built.entries.every((e) => e.imageHashes.length === 1)).toBe(true);
    expect(built.entries[0].extractedText).toContain("腰背痛的部位");
    expect(built.entries[1].extractedText).toContain("膝痛的部位");
    expect(built.entries[2].extractedText).toContain("肩痛的部位");
    expect(built.entries[3].extractedText).toContain("頸肩痛的部位");

    const blocks = blocksInDocx(built.templateBytes, built.templateFileName);
    expect(blocks).toHaveLength(4);
    expect(blocks.every((b) => b.imageHashes.length === 1)).toBe(true);

    const rowMedia = extractTemplateRowMedia(built.templateBytes);
    for (let i = 0; i < 4; i += 1) {
      expect(rowMedia.get(i)?.images).toHaveLength(1);
    }
  });
});
