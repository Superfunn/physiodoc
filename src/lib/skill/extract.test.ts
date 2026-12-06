import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import PizZip from "pizzip";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_PROGRESS_LABELS } from "@/lib/docx/progress";
import { buildSkillDraft, type CorpusDocument } from "@/lib/skill/extract";
import { recencyWeight, resolveDocumentDate } from "@/lib/skill/dates";
import { loadCorpus } from "@/lib/skill/read-corpus";
import { runExtractSkill } from "@/lib/skill/run";

const mtime = new Date("2019-01-01T00:00:00Z");
const temps: string[] = [];

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("recency and retired wording", () => {
  it("lets 2026 headings outrank 2023 headings when every file has the same mtime", () => {
    const documents = [
      ...Array.from({ length: 8 }, (_, index) =>
        note(`2301000${index + 1}`, `舊${index + 1}`, "15.03.2023", ["主訴", "現病史"]),
      ),
      ...Array.from({ length: 6 }, (_, index) =>
        note(`2601000${index + 1}`, `近${index + 1}`, `${String(index + 10).padStart(2, "0")}.10.2026`, [...DEFAULT_PROGRESS_LABELS]),
      ),
    ];
    const draft = buildSkillDraft(documents);
    expect(skeleton(draft.markdown)).toEqual([...DEFAULT_PROGRESS_LABELS]);
    expect(draft.markdown).not.toContain("主訴");
    expect(draft.markdown).not.toContain("現病史");
    expect(draft.markdown).not.toContain("跟進節數");
    expect(draft.markdown).not.toContain("共8次");
    expect(draft.markdown).not.toContain("每星期2次");
    expect(draft.markdown).not.toContain("2/wk");
    expect(draft.markdown).not.toContain("Vitals stable");
    expect(draft.markdown).not.toContain("無跌倒");
    expect(draft.progressClusters).toBe(14);
  });

  it("masks a phone when the note has no name, and skips angles and years", () => {
    const draft = buildSkillDraft([
      {
        category: "progress",
        filename: "walk.txt",
        text: "ROM 180\n2024年步行\n聯絡 91234567\n住沙田第一苑\n檔號 120024",
      },
    ]);
    expect(draft.flaggedTerms).not.toContain("91234567");
    expect(draft.flaggedTerms).not.toContain("180");
    expect(draft.flaggedTerms).not.toContain("2024");
    expect(draft.flaggedTerms).toContain("120024");
    expect(draft.flaggedTerms).toContain("沙田第一苑");
    expect(draft.markdown).not.toContain("91234567");
  });

  it("reads the filename date before the header date and mtime", () => {
    const resolved = resolveDocumentDate({
      filename: "26010001 甲一 Progress 02.11.2026.txt",
      text: "01.01.2010\n內文",
      mtime,
    });
    expect(resolved.source).toBe("filename");
    expect(resolved.date?.toISOString()).toBe("2026-11-02T00:00:00.000Z");
    if (!resolved.date) throw new Error("檔名日期沒有讀到");
    expect(recencyWeight(null, resolved.date)).toBe(0.4);
    expect(recencyWeight(resolved.date, resolved.date)).toBe(1);
    const halfYear = new Date(resolved.date.getTime() - 180 * 24 * 60 * 60 * 1000);
    expect(recencyWeight(halfYear, resolved.date)).toBeCloseTo(0.5, 5);
    expect(recencyWeight(new Date(Date.UTC(2020, 0, 1)), resolved.date)).toBe(0.15);
  });

  it("clusters by case number, then name and region, then overlapping text", () => {
    const sameCase = buildSkillDraft([
      note("26010001", "甲一", "02.11.2026", ["居住情況"]),
      note("26010001", "甲一", "03.11.2026", ["居住情況"]),
    ]);
    expect(sameCase.progressClusters).toBe(1);

    const shared = "由椅子站起時需要雙手推動扶手，步行距離短，上落三級樓梯要中途休息，轉向時步伐變小，完成後返回座椅。";
    const overlapped = buildSkillDraft([
      { category: "progress", filename: "a.txt", text: shared, mtime },
      { category: "progress", filename: "b.txt", text: `${shared}今日步伐相近。`, mtime },
      { category: "progress", filename: "c.txt", text: "肩關節外展角度較少，手舉到耳側便停，疼痛在晚間較明顯，睡姿需要墊枕。", mtime },
    ]);
    expect(overlapped.progressClusters).toBe(2);
  });
});

describe("loadCorpus", () => {
  it("reads txt, docx, pdf and zip, and skips a damaged file", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "progress"), { recursive: true });
    await mkdir(path.join(root, "exercsie"), { recursive: true });
    await writeFile(path.join(root, "progress", "26010001 甲一 Progress 02.11.2026.txt"), "居住情況\n獨居", "utf8");
    await writeFile(path.join(root, "progress", "broken.docx"), Buffer.from("this is not a zip"));
    await writeFile(path.join(root, "exercsie", "pack.zip"), zipText("inside.txt", "直腿上舉"));
    await writeFile(path.join(root, "exercsie", "scan.pdf"), simplePdf("Exercise note"));

    const loaded = await loadCorpus(root);
    expect(loaded.errors).toHaveLength(1);
    expect(loaded.errors[0]).toContain("broken.docx");
    expect(loaded.documents.map((doc) => doc.text).join("\n")).toContain("居住情況");
    expect(loaded.documents.map((doc) => doc.text).join("\n")).toContain("直腿上舉");
    expect(loaded.documents.map((doc) => doc.text).join("\n")).toContain("Exercise note");

    const output = await tempDir();
    const result = await runExtractSkill(root, output);
    expect(result.errors).toHaveLength(1);
    const draft = await readFile(path.join(output, "SKILL.md.draft"), "utf8");
    expect(draft).toContain("樣本不足");
  });

  it("reads the body when the internal path differs in case, or another part uses an unsupported compression", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "progress"), { recursive: true });
    await mkdir(path.join(root, "exercsie"), { recursive: true });
    const body = (sentence: string) =>
      `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${sentence}</w:t></w:r></w:p></w:body></w:document>`;
    await writeFile(path.join(root, "progress", "capital.docx"), packageWithParts([["Word/Document.xml", Buffer.from(body("居住情況獨居")), 0]]));
    await writeFile(
      path.join(root, "progress", "sibling.docx"),
      packageWithParts([
        ["word/document.xml", Buffer.from(body("與家人同住")), 8],
        ["word/media/clip.bin", Buffer.from("not-deflate"), 9],
      ]),
    );
    const loaded = await loadCorpus(root);
    expect(loaded.errors).toEqual([]);
    const text = loaded.documents.map((doc) => doc.text).join("\n");
    expect(text).toContain("獨居");
    expect(text).toContain("與家人同住");
  });

  it("keeps the note when Word uses a self-closing empty paragraph", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "progress"), { recursive: true });
    await mkdir(path.join(root, "exercsie"), { recursive: true });
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p w:rsidR="00AB"/>
<w:p><w:r><w:t>居住情況獨居</w:t></w:r></w:p>
</w:body></w:document>`;
    const zip = new PizZip();
    zip.file("word/document.xml", xml);
    await writeFile(path.join(root, "progress", "empty-para.docx"), zip.generate({ type: "nodebuffer" }));
    const loaded = await loadCorpus(root);
    expect(loaded.errors).toEqual([]);
    expect(loaded.documents.map((doc) => doc.text).join("\n")).toContain("獨居");
  });
});

function note(caseNumber: string, name: string, date: string, labels: string[]): CorpusDocument {
  return {
    category: "progress",
    filename: `${caseNumber} ${name} Progress ${date}.txt`,
    mtime,
    text: ["01.01.2010", `姓名：${name}`, ...labels, "跟進節數", "共8次", "每星期2次", "2/wk", "Vitals stable", "行走正常", "無跌倒"].join("\n"),
  };
}

function skeleton(markdown: string): string[] {
  const progress = markdown.split("## Progress")[1]?.split("## Exercsie")[0] ?? "";
  const block = progress.split("### 主標題骨架")[1]?.split("\n### ")[0] ?? "";
  return [...block.matchAll(/^\d+\.\s+(.+)$/gm)].map((match) => match[1].trim());
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "physiodoc-"));
  temps.push(dir);
  return dir;
}

function packageWithParts(parts: Array<[string, Buffer, number]>): Buffer {
  const entries = parts.map(([name, data, method]) => {
    const stored = method === 8 ? deflateRawSync(data) : data;
    return { name, stored, method, crc: crc32(data), uncompressed: data.length };
  });
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.method, 8);
    local.writeUInt32LE(entry.crc, 14);
    local.writeUInt32LE(entry.stored.length, 18);
    local.writeUInt32LE(entry.uncompressed, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    locals.push(local, entry.stored);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.method, 10);
    central.writeUInt32LE(entry.crc, 16);
    central.writeUInt32LE(entry.stored.length, 20);
    central.writeUInt32LE(entry.uncompressed, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + entry.stored.length;
  }
  const central = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, eocd]);
}

function zipText(name: string, text: string): Buffer {
  const zip = new PizZip();
  zip.file(name, text);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}

function simplePdf(text: string): Buffer {
  const stream = `BT /F1 24 Tf 50 700 Td (${text}) Tj ET`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += object;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += "xref\n0 6\n0000000000 65535 f \n";
  for (let index = 1; index <= 5; index += 1) pdf += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}
