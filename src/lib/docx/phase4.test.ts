import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import PizZip from "pizzip";
import { afterEach, describe, expect, it } from "vitest";
import { applyExerciseTemplate, buildStructuredRemarks, exerciseFilename } from "@/lib/docx/exercise";
import { buildProgressDocx, DEFAULT_PROGRESS_LABELS, progressFilename, progressLabels } from "@/lib/docx/progress";
import { preflightDocx } from "@/lib/docx/preflight";
import { runSanitizeTemplates } from "@/lib/docx/run";
import { sanitizeTemplate } from "@/lib/docx/sanitize";
import { directBlocks, visibleText } from "@/lib/docx/ooxml";
import { readLocalConfig } from "@/lib/config";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const temps: string[] = [];

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("template sanitize and both Word exports", () => {
  it("clears the old header, keeps the dose and image, then blocks a dirty export", async () => {
    const dirty = dirtyExerciseDocx();
    const sanitized = sanitizeTemplate(dirty, "hip example.docx");
    const xml = new PizZip(sanitized.docx).file("word/document.xml")?.asText() ?? "";
    const text = visibleText(xml);
    expect(text).not.toContain("陳大文");
    expect(text).not.toContain("共8次");
    expect(text).not.toContain("每星期2次");
    expect(text).not.toContain("舊名");
    expect(text).toContain("{{NAME}}");
    expect(text).toContain("{{DATE}}");
    expect(text).toContain("左右各10次");
    expect(xml).toContain('r:embed="rId5"');
    expect(new PizZip(sanitized.docx).file("word/media/image1.png")).toBeTruthy();
    expect(new PizZip(sanitized.docx).file("word/comments.xml")).toBeNull();
    expect(new PizZip(sanitized.docx).file("docProps/core.xml")?.asText()).not.toContain("Old Author");
    const header = new PizZip(sanitized.docx).file("word/header1.xml")?.asText() ?? "";
    expect(visibleText(header)).toContain("頁首保留");
    expect(visibleText(header)).not.toContain("舊名");
    expect(sanitized.meta.exercises).toEqual(["直腿上舉"]);
    expect(sanitized.meta.side).toBe("Any");
    expect(sanitized.meta.warnings.join(" ")).toContain("裁切");
    expect(sanitized.meta.confirmed).toBe(false);

    const remarks = buildStructuredRemarks({ diagnosis: "髖部骨折", side: "左", weightBearing: "NWB", assistance: "一人協助" });
    expect(remarks).toBe("髖部骨折，患側左，NWB，一人協助");
    expect(remarks).not.toMatch(/每星期|共\d+次|\/wk/);

    const exercise = applyExerciseTemplate(sanitized.docx, {
      name: "陳大文",
      caseNumber: "26000001S",
      date: "16.11.2026",
      diagnosis: "髖部骨折",
      side: "左",
      weightBearing: "NWB",
      assistance: "一人協助",
    });
    const exerciseText = visibleText(new PizZip(exercise).file("word/document.xml")?.asText() ?? "");
    expect(exerciseText).toContain("陳大文");
    expect(exerciseText).toContain("26000001S");
    expect(exerciseText).toContain("左右各10次");
    expect(exerciseText).not.toContain("{{");
    expect(preflightDocx(exercise, { caseNumber: "26000001S", phone: "91234567" }).ok).toBe(true);

    const progress = buildProgressDocx({
      config: { progressTitle: "物理治療紀錄", staffSignature: "治療師甲" },
      name: "陳大文",
      caseNumber: "26000001S",
      date: "16.11.2026",
      fields: DEFAULT_PROGRESS_LABELS.map((label) => ({ label, content: label === "居住情況" ? "獨居" : "" })),
    });
    const progressText = visibleText(new PizZip(progress).file("word/document.xml")?.asText() ?? "");
    expect(progressLabels(readLocalConfig(null), null)).toEqual([...DEFAULT_PROGRESS_LABELS]);
    expect(
      progressLabels(
        readLocalConfig(null),
        ["### 主標題骨架", "1. 日期", "2. Charles Wong", "3. Walking:", "4. ROM: full", "5. MFAC: VI", "6. Live alone", "7. Transfer:"].join("\n"),
      ),
    ).toEqual(["Walking", "ROM", "MFAC", "Transfer"]);
    expect(progressText).toContain("物理治療紀錄");
    expect(progressText).toContain("獨居");
    expect(progressText).not.toContain("待治療師填寫");
    expect(progressText).not.toContain("跟進節數");
    expect(DEFAULT_PROGRESS_LABELS).toHaveLength(15);
    expect(preflightDocx(progress, { caseNumber: "26000001S" }).ok).toBe(true);
    expect(progressFilename({ caseNumber: "26000001S", name: "陳大文", date: "16.11.2026" })).toBe(
      "26000001S 陳大文 Progress 16.11.2026.docx",
    );
    expect(progressFilename({ date: "16.11.2026" })).toBe("Progress 16.11.2026.docx");
    expect(exerciseFilename({ date: "16.11.2026" })).toBe("Exercsie 16.11.2026.docx");

    expect(preflightDocx(inject(exercise, "{{ICM}}"), { caseNumber: "26000001S" }).blocks.map((block) => block.rule)).toContain(
      "placeholder",
    );
    expect(preflightDocx(inject(progress, "[病人]"), { caseNumber: "26000001S" }).blocks.map((block) => block.rule)).toContain("mask");
    expect(preflightDocx(inject(progress, "[稱謂_2]"), { caseNumber: "26000001S" }).blocks.map((block) => block.rule)).toContain(
      "mask",
    );
    expect(preflightDocx(inject(progress, "待治療師填寫"), { caseNumber: "26000001S" }).blocks.map((block) => block.rule)).toContain(
      "prompt",
    );
    expect(
      preflightDocx(inject(exercise, "98765432"), { caseNumber: "26000001S", phone: "91234567" }).blocks.map((block) => block.rule),
    ).toContain("phone");
    expect(preflightDocx(inject(progress, "19999999S"), { caseNumber: "26000001S" }).blocks.map((block) => block.rule)).toContain(
      "case-number",
    );

    const dir = await mkdtemp(path.join(tmpdir(), "physiodoc-templates-"));
    temps.push(dir);
    const source = path.join(dir, "in");
    const output = path.join(dir, "out");
    await import("node:fs/promises").then((fs) => fs.mkdir(source));
    await import("node:fs/promises").then((fs) => fs.writeFile(path.join(source, "hip example.docx"), dirty));
    const written = await runSanitizeTemplates(source, output);
    expect(written.written).toEqual(["hip example.docx"]);
    const meta = JSON.parse(await readFile(path.join(output, "hip example.meta.json"), "utf8")) as { exercises: string[] };
    expect(meta.exercises).toEqual(["直腿上舉"]);
  });

  it("moves an old merged name row out of the exercise table", () => {
    const result = sanitizeTemplate(mergedBannerDocx(), "merged.docx");
    const text = visibleText(new PizZip(result.docx).file("word/document.xml")?.asText() ?? "");
    expect(text).not.toContain("共8次");
    expect(text).toContain("左右各10次");
    expect(result.meta.warnings.join(" ")).toContain("合併列");
    expect(result.meta.exercises).toEqual(["直腿上舉"]);
  });

  it("renders Progress with ELCHK 3-column table layout, org header, and strict Word Online XML compliance", () => {
    const progress = buildProgressDocx({
      config: {
        progressTitle: "基 督 教 香 港 信 義 會 長 者 病 人 出 院 家 居 支 援 計 劃   ELCHK, Home Support Team",
        staffSignature: "治療師甲",
        premorbidSpelling: "Premobid",
      },
      name: "陳大文",
      caseNumber: "26000001S",
      date: "16.11.2026",
      logoBytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      fields: [
        { label: "Walking", content: "indoor walking with quad" },
        { label: "Outdoor", content: "WC" },
        { label: "ROM", content: "full" },
        { label: "Transfer", content: "" },
        { label: "Bed<> Chair", content: "independent" },
        { label: "Sitting<>Standing", content: "independent" },
        { label: "Bed mobility", content: "" },
        { label: "Turning", content: "independent" },
        { label: "Bridging", content: "independent" },
        { label: "Sitting balance", content: "" },
        { label: "Static", content: "sat" },
        { label: "Dynamic", content: "sat" },
        { label: "Standing balance", content: "" },
        { label: "C/O", content: "LL weakness" },
        { label: "MFAC", content: "V" },
        { label: "Power", content: "UL: 4+ ; LL: 4" },
        { label: "Mx", content: "Fall prevention education" },
        { label: "Walking aids suggestion", content: "quad" },
        { label: "Live with husband", content: "Live with wife" },
      ],
    });

    assertWordOnlineValidDocx(progress);
    const zip = new PizZip(progress);
    const docXml = zip.file("word/document.xml")?.asText() ?? "";
    const hdrXml = zip.file("word/header1.xml")?.asText() ?? "";

    // Verify ELCHK header (and NEVER 康柏物理治療中心)
    expect(visibleText(hdrXml)).toContain("基 督 教 香 港 信 義 會 長 者 病 人 出 院 家 居 支 援 計 劃");
    expect(visibleText(hdrXml)).toContain("ELCHK, Home Support Team of The Integrated Discharge Support Program for Elderly Patients");
    expect(visibleText(hdrXml)).not.toContain("康柏");
    expect(visibleText(docXml)).not.toContain("康柏");

    // Verify body title & underlined patient info line
    expect(visibleText(docXml)).toContain("個案記錄表 (物理治療)");
    expect(visibleText(docXml)).toContain("服務使用者姓名");
    expect(visibleText(docXml)).toContain("陳大文");
    expect(visibleText(docXml)).toContain("檔案編號");
    expect(visibleText(docXml)).toContain("26000001S");

    // Verify exact 3-column table grid (1358, 6600, 1386) and rows
    expect(docXml).toContain('<w:gridCol w:w="1358"/>');
    expect(docXml).toContain('<w:gridCol w:w="6600"/>');
    expect(docXml).toContain('<w:gridCol w:w="1386"/>');
    const rows = directBlocks(docXml, "tr");
    expect(rows).toHaveLength(2);
    const headerCells = directBlocks(rows[0], "tc").map((tc) => visibleText(tc).trim());
    expect(headerCells).toEqual(["日期", "", "職員簽名"]);
    const bodyCells = directBlocks(rows[1], "tc");
    expect(bodyCells).toHaveLength(3);
    expect(visibleText(bodyCells[0]).trim()).toBe("16.11.2026");
    expect(visibleText(bodyCells[2]).trim()).toBe("治療師甲");

    // Verify clinical assessment ordering inside center column
    const centerLines = directBlocks(bodyCells[1], "p")
      .map((p) => visibleText(p).trim())
      .filter(Boolean);
    expect(centerLines.indexOf("Live with wife")).toBeLessThan(centerLines.indexOf("C/O: LL weakness"));
    expect(centerLines.indexOf("C/O: LL weakness")).toBeLessThan(centerLines.indexOf("ROM: full"));
    expect(centerLines.indexOf("ROM: full")).toBeLessThan(centerLines.indexOf("Power: UL: 4+ ; LL: 4"));
    expect(centerLines).toContain("Turning: independent");
    expect(centerLines).toContain("Sitting<>Standing: independent");
    expect(centerLines).toContain("Indoor: indoor walking with quad");
    expect(centerLines).toContain("Outdoor: WC");
    expect(centerLines).toContain("MFAC: V");
    expect(centerLines).toContain("Mx:Fall prevention education");

    expect(preflightDocx(progress, { caseNumber: "26000001S" }).ok).toBe(true);
  });

  it("renders separate Static and Dynamic lines under both Sitting balance and Standing balance", () => {
    const progress = buildProgressDocx({
      config: { staffSignature: "Charles Wong" },
      name: "陳大文",
      caseNumber: "26000001S",
      date: "29.11.2026",
      fields: [
        { label: "Sitting balance (Static)", content: "sat" },
        { label: "Sitting balance (Dynamic)", content: "fair" },
        { label: "Standing balance (Static)", content: "fair" },
        { label: "Standing balance (Dynamic)", content: "poor" },
      ],
    });
    const docXml = new PizZip(progress).file("word/document.xml")?.asText() ?? "";
    const bodyCells = directBlocks(directBlocks(docXml, "tr")[1], "tc");
    const centerLines = directBlocks(bodyCells[1], "p")
      .map((p) => visibleText(p).trim())
      .filter(Boolean);
    expect(centerLines).toEqual([
      "Sitting balance:",
      "Static: sat",
      "Dynamic: fair",
      "Standing balance:",
      "Static: fair",
      "Dynamic: poor",
    ]);
  });

  it("does not concatenate adjacent empty-row numbers into a false-positive case-number in preflight", () => {
    const rows = [1, 2, 3, 4, 5, 6, 7]
      .map((n) => `<w:tr><w:tc><w:p><w:r><w:t>${n}</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr>`)
      .join("");
    const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tblGrid><w:gridCol w:w="500"/><w:gridCol w:w="500"/></w:tblGrid>${rows}</w:tbl></w:body></w:document>`;
    const zip = new PizZip();
    zip.file("word/document.xml", doc);
    const buffer = zip.generate({ type: "nodebuffer" }) as Buffer;
    expect(preflightDocx(buffer, { caseNumber: "26000001S" })).toEqual({ ok: true, blocks: [] });
  });
});

function assertWordOnlineValidDocx(buffer: Buffer): void {
  const zip = new PizZip(buffer);
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name];
    if (entry.dir) continue;
    expect(name.endsWith(".tmp")).toBe(false);
    if (/\.(?:xml|rels)$/i.test(name)) {
      const text = entry.asText();
      expect(text.charCodeAt(0)).not.toBe(0xfeff);
      const errors: string[] = [];
      new DOMParser({
        onError: (level, msg) => errors.push(`${level}: ${msg}`),
      }).parseFromString(text, "text/xml");
      expect(errors, `XML errors in ${name}`).toEqual([]);
    }
  }
  const ct = zip.file("[Content_Types].xml")?.asText() ?? "";
  expect(ct).not.toContain('Extension="tmp"');
}

function dirtyExerciseDocx(): Buffer {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<w:body>
<w:p><w:r><w:t>陳</w:t></w:r><w:r><w:t>大文</w:t></w:r><w:r><w:commentReference w:id="1"/></w:r></w:p>
<w:p><w:r><w:t>共8次　每星期2次</w:t></w:r></w:p>
<w:p><w:del w:author="Old"><w:r><w:delText>舊名陳大文</w:delText></w:r></w:del></w:p>
<w:tbl><w:tr>
<w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
</w:tr><w:tr>
<w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>直腿上舉</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="rId5"/><a:srcRect l="1000"/></w:drawing></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>左右各10次</w:t></w:r></w:p></w:tc>
</w:tr></w:tbl>
<w:sectPr/>
</w:body></w:document>`;
  return packageDocx(document, true);
}

function mergedBannerDocx(): Buffer {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:tbl>
<w:tr><w:tc><w:tcPr><w:gridSpan w:val="3"/></w:tcPr><w:p><w:r><w:t>姓名 陳大文 共8次 每星期2次</w:t></w:r></w:p></w:tc></w:tr>
<w:tr>
<w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
</w:tr>
<w:tr>
<w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>直腿上舉</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>左右各10次</w:t></w:r></w:p></w:tc>
</w:tr>
</w:tbl><w:sectPr/></w:body></w:document>`;
  return packageDocx(document, false);
}

function packageDocx(document: string, extras: boolean): Buffer {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>
<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
</Types>`,
  );
  zip.file("word/document.xml", document);
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>
<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`,
  );
  zip.file(
    "word/header1.xml",
    `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>頁首保留</w:t></w:r><w:del w:author="Old"><w:r><w:delText>舊名</w:delText></w:r></w:del></w:p></w:hdr>`,
  );
  zip.file(
    "word/comments.xml",
    `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="1" w:author="Old Author"><w:p><w:r><w:t>舊備註</w:t></w:r></w:p></w:comment></w:comments>`,
  );
  zip.file(
    "docProps/core.xml",
    `<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dcterms="http://purl.org/dc/terms/"><dc:creator>Old Author</dc:creator><cp:lastModifiedBy>Old Author</cp:lastModifiedBy><dcterms:modified>2023-03-15T00:00:00Z</dcterms:modified></cp:coreProperties>`,
  );
  if (extras) zip.file("word/media/image1.png", PNG);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}

function inject(buffer: Buffer, text: string): Buffer {
  const zip = new PizZip(buffer);
  const xml = zip.file("word/document.xml")?.asText() ?? "";
  zip.file("word/document.xml", xml.replace("</w:body>", `<w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body>`));
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}
