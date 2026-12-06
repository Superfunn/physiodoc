import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { readLocalConfig } from "@/lib/config";
import { sanitizeTemplate } from "@/lib/docx/sanitize";
import { exportCaseFiles } from "@/lib/workspace/export-case";
import { allocateUniqueZipFilename, bundleBatchProductsZip } from "@/lib/batch/bundle";
import { createManualCaseSession } from "@/lib/batch/state";

const TEST_LABELS = ["居住情況", "C/O", "Indoor", "Mx"];

function sampleExerciseDocxBuffer(): Buffer {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>坐姿伸膝運動</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>左右各10次</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>`,
  );
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}

describe("Flat .zip root bundling & duplicate filename protection", () => {
  it("deduplicates colliding .docx filenames cleanly at the flat .zip root (e.g. two untitled manual cases on the same date)", async () => {
    const sanitizedTpl = sanitizeTemplate(sampleExerciseDocxBuffer(), "knee.docx");
    const config = readLocalConfig(JSON.stringify({ staffSignature: "PT Charles" }));

    const manual1 = createManualCaseSession({
      id: "manual:1",
      dottedDate: "30.11.2026",
      labels: TEST_LABELS,
      titleRaw: "",
      note: "第一位未填姓名手動個案",
    });
    manual1.selectedFile = "knee.docx";
    manual1.exercisePlan = {
      fileName: "knee.docx",
      items: [{ name: "坐姿伸膝運動", dose: "左右各10次" }],
    };
    manual1.fields = manual1.fields.map((f) =>
      f.label === "Mx" ? { ...f, content: "Strengthening ex taught; For HBT 6 sessions" } : f,
    );

    const manual2 = createManualCaseSession({
      id: "manual:2",
      dottedDate: "30.11.2026",
      labels: TEST_LABELS,
      titleRaw: "",
      note: "第二位未填姓名手動個案",
    });
    manual2.selectedFile = "knee.docx";
    manual2.exercisePlan = {
      fileName: "knee.docx",
      items: [{ name: "坐姿伸膝運動", dose: "左右各12次" }],
    };
    manual2.fields = manual2.fields.map((f) =>
      f.label === "Mx" ? { ...f, content: "Balance training; For HBT 4 sessions" } : f,
    );

    const mockExportFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        facts: typeof manual1.facts;
        fields: Array<{ label: string; content: string }>;
        exerciseItems?: Array<{ name: string; dose: string }>;
        progressOnly?: boolean;
      };
      const exported = exportCaseFiles({
        facts: body.facts,
        fields: body.fields,
        config,
        template: body.progressOnly ? null : sanitizedTpl.docx,
        exerciseItems: body.exerciseItems,
        acknowledgeConflict: true,
        progressOnly: body.progressOnly,
      });
      if (!exported.ok) {
        return Response.json(exported, { status: 409 });
      }
      return Response.json({
        ok: true,
        files: exported.files.map((f) => ({
          filename: f.filename,
          base64: f.bytes.toString("base64"),
        })),
      });
    };

    const bundle = await bundleBatchProductsZip({
      cases: [manual1, manual2],
      isoDate: "2026-11-30",
      fetchImpl: mockExportFetch,
    });

    expect(bundle.errors).toEqual([]);
    expect(bundle.exportedCaseIds).toEqual(["manual:1", "manual:2"]);

    const archive = new PizZip(Buffer.from(bundle.zipBytes));
    const paths = Object.keys(archive.files).filter((p) => !archive.files[p]?.dir);

    expect(paths.some((p) => p.includes("/"))).toBe(false);
    expect(paths.sort()).toEqual(
      [
        "Progress 30.11.2026.docx",
        "Exercsie 30.11.2026.docx",
        "Progress 30.11.2026 (2).docx",
        "Exercsie 30.11.2026 (2).docx",
      ].sort(),
    );
  });

  it("strips accidental directory prefixes and illegal filename characters in allocateUniqueZipFilename", () => {
    const used = new Set<string>();
    expect(allocateUniqueZipFilename("nested/folder/26001 陳大文:Progress?.docx", used)).toBe(
      "26001 陳大文_Progress_.docx",
    );
    expect(allocateUniqueZipFilename("26001 陳大文_progress_.DOCX", used)).toBe(
      "26001 陳大文_progress_ (2).DOCX",
    );
  });
});
