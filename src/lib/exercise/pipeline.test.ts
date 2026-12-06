import { DOMParser } from "@xmldom/xmldom";
import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { applyExerciseTemplate } from "@/lib/docx/exercise";
import { visibleText } from "@/lib/docx/ooxml";
import { blocksInDocx, relationshipTargets } from "@/lib/exercise/blocks";
import { assembleExerciseDocx } from "@/lib/exercise/assemble";
import { catalogHtml, cooccurrence } from "@/lib/exercise/catalog";
import { caseIdFromFilename, pairHistory } from "@/lib/history/pair";
import { blocksForDraft } from "@/lib/workspace/exercise-plan";
import { retrieveSimilarCases } from "@/lib/workspace/retrieve";

const PNG_A = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const PNG_B = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

describe("cross-template exercise assembly and history pairing", () => {
  it("copies rows and pictures from two templates into one sheet", () => {
    const kick = sheetDocx("踢腿(坐)", "左右各10次", PNG_A, "rId5");
    const raise = sheetDocx("直腿上舉", "左右各10次", PNG_B, "rId5");
    const blocks = [...blocksInDocx(kick, "kick.docx"), ...blocksInDocx(raise, "raise.docx")];
    expect(blocks.map((block) => block.extractedText)).toEqual(["踢腿(坐)", "直腿上舉"]);
    const assembled = assembleExerciseDocx({
      templates: [
        { fileName: "kick.docx", bytes: kick },
        { fileName: "raise.docx", bytes: raise },
      ],
      blocks,
      items: [
        { blockId: blocks[0].blockId, dose: "左腳 8 次", laterality: "L" },
        { blockId: blocks[1].blockId, dose: "左右各 8 次", laterality: "" },
      ],
    });
    const zip = new PizZip(assembled);
    const xml = zip.file("word/document.xml")?.asText() ?? "";
    const text = visibleText(xml);
    expect(text).toContain("踢腿(坐)");
    expect(text).toContain("直腿上舉");
    expect(text).toContain("左側 左腳 8 次");
    expect(text).toContain("左右各 8 次");
    expect(xml.match(/r:embed="rId\d+"/g)?.length).toBe(2);
    expect(Object.keys(zip.files).filter((name) => name.startsWith("word/media/"))).toHaveLength(2);
    expect(zip.file("[Content_Types].xml")?.asText()).toContain("image/png");
  });

  it("keeps similar-case exercises ahead of the rest of the catalog", () => {
    const blocks = [
      { blockId: "a", displayName: "踢腿", sourceTemplate: "knee.docx" },
      { blockId: "b", displayName: "", sourceTemplate: "knee.docx" },
      { blockId: "c", displayName: "直腿上舉", sourceTemplate: "hip.docx" },
    ];
    const picked = blocksForDraft(blocks, [{ a: "c", b: "a" }], [{ exercises: [{ blockId: "c" }] }], 2);
    expect(picked.map((block) => block.blockId)).toEqual(["c", "a"]);
  });

  it("leaves extractedText blank when an exercise cell has only an image and dose is in the last column", () => {
    const imageOnly = sheetDocx("", "每日2次，左右各10次", PNG_A, "rId5");
    const found = blocksInDocx(imageOnly, "image-only.docx");
    expect(found).toHaveLength(1);
    expect(found[0].extractedText).toBe("");
    expect(found[0].displayName).toBe("");
  });

  it("writes a small naming page that points at the local app", () => {
    const html = catalogHtml();
    expect(html).toContain("http://127.0.0.1:3847/catalog");
    expect(html).not.toContain("data:image");
    expect(html.length).toBeLessThan(1000);
  });

  it("pairs a calendar note with progress and exercise by the leading case id", () => {
    const kick = sheetDocx("踢腿(坐)", "左右各10次", PNG_A, "rId5");
    const blocks = blocksInDocx(kick, "kick.docx");
    const progress = textDocx("Walking: indoor with stick\nC/O: LL weakness\n共8次\n姓名：陳大文");
    const result = pairHistory({
      calendars: [
        `BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:one@example.test\nDTSTART:20261116T020000Z\nSUMMARY:TMH L 26000001S 陳大文\nDESCRIPTION:陳大文左膝無力，室內扶拐行走\nEND:VEVENT\nEND:VCALENDAR`,
      ],
      progress: [{ filename: "26000001S 陳大文 Progress 16.11.2026.docx", bytes: progress, mtime: null }],
      exercise: [{ filename: "26000001S 陳大文 Exercsie 16.11.2026.docx", bytes: kick, mtime: null }],
      blocks,
    });
    expect(caseIdFromFilename("26000001S 陳大文 Progress 16.11.2026.docx")).toBe("26000001S");
    expect(result.report.triples).toBe(1);
    expect(result.cases[0].consult).not.toContain("陳大文");
    expect(result.cases[0].progress.Walking).toBe("indoor with stick");
    expect(result.cases[0].progress["共8次"]).toBeUndefined();
    expect(JSON.stringify(result.cases)).not.toContain("26000001S");
    expect(result.cases[0].exercises.map((item) => item.blockId)).toEqual([blocks[0].blockId]);
    const graph = cooccurrence(blocks, [result.cases[0].exercises]);
    expect(graph.doses[0]?.dose).toContain("10");
    const similar = retrieveSimilarCases("indoor stick walking", result.cases);
    expect(similar).toHaveLength(1);
    expect(retrieveSimilarCases("shoulder pain only", result.cases)).toEqual([]);
  });

  it("produces Office 365 Word Online compliant OOXML when rows use a14:useLocalDpi, .tmp media, 4 columns, and duplicate docPr IDs", () => {
    const tpl1 = fourColSheetWithA14AndTmp("踢腿(坐)", "左右各10次", PNG_A, "rId11", "media/image6.tmp");
    const tpl2 = fourColSheetWithA14AndTmp("半蹲(站)", "重覆10次", PNG_B, "rId11", "media/image7.tmp");
    const blocks = [...blocksInDocx(tpl1, "tpl1.docx"), ...blocksInDocx(tpl2, "tpl2.docx")];
    expect(blocks).toHaveLength(2);

    const assembled = assembleExerciseDocx({
      templates: [
        { fileName: "tpl1.docx", bytes: tpl1 },
        { fileName: "tpl2.docx", bytes: tpl2 },
      ],
      blocks,
      items: [
        { blockId: blocks[0].blockId, dose: "左腳 10 次", laterality: "L" },
        { blockId: blocks[1].blockId, dose: "10 次", laterality: "" },
      ],
    });

    const rendered = applyExerciseTemplate(assembled, {
      name: "陳大文",
      caseNumber: "26000001S",
      date: "26.11.2026",
      diagnosis: "左膝無力",
    });

    const zip = new PizZip(rendered);
    // 1. Strict XML parse on all .xml and .rels files with zero errors/warnings and no BOM
    for (const name of Object.keys(zip.files)) {
      const entry = zip.files[name];
      if (entry.dir) continue;
      expect(name.endsWith(".tmp")).toBe(false);
      if (/\.(?:xml|rels)$/i.test(name)) {
        const raw = entry.asText();
        expect(raw.charCodeAt(0)).not.toBe(0xfeff);
        const errs: string[] = [];
        new DOMParser({
          onError: (level, msg) => errs.push(`${level}: ${msg}`),
        }).parseFromString(raw, "text/xml");
        expect(errs, `XML error in ${name}`).toEqual([]);
      }
    }

    // 2. Content_Types has png and never tmp
    const ct = zip.file("[Content_Types].xml")?.asText() ?? "";
    expect(ct).toContain('Extension="png"');
    expect(ct).not.toContain('Extension="tmp"');

    // 3. ELCHK header present, never 康柏物理治療中心
    const hdr = visibleText(zip.file("word/header1.xml")?.asText() ?? "");
    expect(hdr).toContain("基督教香港信義會");
    expect(hdr).toContain("離院支援計劃");
    expect(hdr).toContain("物理治療家居運動");
    expect(hdr).not.toContain("康柏");

    // 4. tblGrid has 4 columns matching header gridSpan=2 + 2 cells
    const docXml = zip.file("word/document.xml")?.asText() ?? "";
    expect(docXml).toContain("<w:tblGrid>");
    expect(docXml.match(/<w:gridCol\b/g)?.length).toBe(4);
    expect(docXml).not.toContain("w14:paraId");
    expect(docXml).not.toContain("w14:textId");

    // 5. Unique wp:docPr IDs and every r:embed / r:id resolves in document.xml.rels and zip
    const docPrIds = [...docXml.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)].map((m) => m[1]);
    expect(docPrIds.length).toBe(2);
    expect(new Set(docPrIds).size).toBe(docPrIds.length);

    const rels = relationshipTargets(zip.file("word/_rels/document.xml.rels")?.asText() ?? "");
    for (const m of docXml.matchAll(/\br:(?:embed|id)="([^"]+)"/g)) {
      const target = rels.get(m[1]);
      expect(target, `missing rel ${m[1]}`).toBeTruthy();
      expect(zip.file(`word/${target}`), `missing zip target word/${target}`).toBeTruthy();
    }

    // 6. Standard Word package parts & zero OPC-illegal directory entries (attr 0x10 / trailing slash)
    expect(zip.file("word/settings.xml")).toBeTruthy();
    expect(zip.file("word/webSettings.xml")).toBeTruthy();
    expect(zip.file("word/fontTable.xml")).toBeTruthy();
    expect(zip.file("docProps/core.xml")).toBeTruthy();
    expect(zip.file("docProps/app.xml")).toBeTruthy();
    expect(docXml).not.toMatch(/mc:Ignorable="[^"]*\ba14\b/);

    let eocd = -1;
    for (let i = rendered.length - 22; i >= 0; i -= 1) {
      if (rendered.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    expect(eocd).toBeGreaterThan(0);
    const cdCount = rendered.readUInt16LE(eocd + 10);
    let ptr = rendered.readUInt32LE(eocd + 16);
    for (let c = 0; c < cdCount; c += 1) {
      const nameLen = rendered.readUInt16LE(ptr + 28);
      const extraLen = rendered.readUInt16LE(ptr + 30);
      const commentLen = rendered.readUInt16LE(ptr + 32);
      const extAttr = rendered.readUInt32LE(ptr + 38);
      const entryName = rendered.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
      expect(entryName.endsWith("/"), `OPC folder entry ${entryName} is forbidden`).toBe(false);
      expect(extAttr & 0x10, `DOS directory attr on ${entryName}`).toBe(0);
      ptr += 46 + nameLen + extraLen + commentLen;
    }
  });
});

function fourColSheetWithA14AndTmp(name: string, dose: string, png: Buffer, relId: string, target: string): Buffer {
  const document = `\uFEFF<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" mc:Ignorable="w14 wp14 a14"><w:body>
<w:tbl><w:tblGrid><w:gridCol w:w="792"/><w:gridCol w:w="4165"/><w:gridCol w:w="3039"/><w:gridCol w:w="1714"/></w:tblGrid>
<w:tr w14:paraId="11111111" w14:textId="77777777">
<w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
<w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
</w:tr>
<w:tr w14:paraId="22222222" w14:textId="77777777">
<w:tc><w:p w14:paraId="33333333"><w:r><w:t>1</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:drawing><wp:inline><wp:docPr id="99" name="Pic"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="Pic"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relId}"><a:extLst><a:ext uri="{28A0092B-C50C-407E-A947-70E740481C1C}"><a14:useLocalDpi val="0"/></a:ext></a:extLst></a:blip></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>${name}</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>${dose}</w:t></w:r></w:p></w:tc>
</w:tr></w:tbl></w:body></w:document>`;
  const zip = new PizZip();
  zip.file("word/document.xml", document);
  zip.file(
    "word/_rels/document.xml.rels",
    `\uFEFF<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target}"/></Relationships>`,
  );
  zip.file(`word/${target}`, png);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}

function sheetDocx(name: string, dose: string, png: Buffer, relationshipId: string): Buffer {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>
<w:tbl><w:tr>
<w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
</w:tr><w:tr>
<w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>${name}</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="${relationshipId}"/></w:drawing></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>${dose}</w:t></w:r></w:p></w:tc>
</w:tr></w:tbl></w:body></w:document>`;
  const zip = new PizZip();
  zip.file("word/document.xml", document);
  zip.file(
    "word/_rels/document.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>`,
  );
  zip.file("word/media/image1.png", png);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}

function textDocx(text: string): Buffer {
  const paragraphs = text
    .split("\n")
    .map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`)
    .join("");
  const zip = new PizZip();
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`,
  );
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}
