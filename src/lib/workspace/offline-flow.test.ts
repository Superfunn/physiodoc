import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { parseCalendarTitle } from "@/lib/calendar/title";
import { readLocalConfig } from "@/lib/config";
import { visibleText } from "@/lib/docx/ooxml";
import { sanitizeTemplate } from "@/lib/docx/sanitize";
import { GET as calendarGet } from "@/app/api/calendar/route";
import { draftProgress } from "@/lib/workspace/draft";
import { emptyFacts } from "@/lib/workspace/facts";
import { caseConflicts } from "@/lib/workspace/conflicts";
import { exportCaseFiles } from "@/lib/workspace/export-case";
import { guardLocal } from "@/lib/http/local-request";
import { listCalendarEvents } from "@/lib/workspace/calendar-list";
import { parsePastedProgress } from "@/lib/workspace/paste-progress";
import type { EnvInput } from "@/lib/env/check";

const labels = ["居住情況", "PMHx", "HPI", "Premobid", "近半年跌倒", "Vitals", "C/O", "ROM", "Power（右／左）", "Bed mobility", "Transfer", "Sitting balance", "MFAC", "EMS", "Mx"];

describe("offline case flow", () => {
  it("goes from a pasted title to two Word files, and can clear a weight conflict", () => {
    const title = parseCalendarTitle("TMH L 26000001S 陳大文 新界屯門示例苑1座1樓A室");
    expect(title.name).toEqual({ value: "陳大文", uncertain: false });

    const facts = {
      ...emptyFacts("16.11.2026"),
      orgCode: title.orgCode.value,
      categoryLetter: title.categoryLetter.value,
      caseNumber: title.caseNumber.value,
      name: title.name.value,
      address: title.address.value,
      diagnosis: "髖部骨折",
      side: "左" as const,
      weightBearing: "NWB" as const,
      assistance: "一人協助",
    };
    const template = sanitizeTemplate(sampleExerciseDocx(), "hip example.docx");
    const heavy = { ...template.meta, minWeightBearing: "FWB" as const, side: "L" as const, minPosture: "Sitting" as const };
    expect(caseConflicts(facts, heavy).map((item) => item.code)).toContain("weight");

    const cleared = { ...facts, weightBearing: "FWB" as const };
    expect(caseConflicts(cleared, heavy)).toEqual([]);

    const pasted = parsePastedProgress("居住情況：獨居\nPMHx：高血壓", labels);
    expect(pasted.find((field) => field.label === "居住情況")?.content).toBe("獨居");
    expect(pasted.find((field) => field.label === "HPI")?.content).toBe("");

    const exported = exportCaseFiles({
      facts: cleared,
      fields: pasted,
      config: readLocalConfig(JSON.stringify({ progressTitle: "物理治療紀錄", staffSignature: "治療師甲" })),
      template: template.docx,
      meta: heavy,
      progressOnly: false,
    });
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.files.map((file) => file.filename)).toEqual([
      "26000001S 陳大文 Progress 16.11.2026.docx",
      "26000001S 陳大文 Exercsie 16.11.2026.docx",
    ]);
    const progressText = visibleText(new PizZip(exported.files[0].bytes).file("word/document.xml")?.asText() ?? "");
    const exerciseText = visibleText(new PizZip(exported.files[1].bytes).file("word/document.xml")?.asText() ?? "");
    expect(progressText).toContain("獨居");
    expect(progressText).not.toContain("待治療師填寫");
    expect(exerciseText).toContain("陳大文");
    expect(exerciseText).toContain("左右各10次");
    expect(exerciseText).not.toContain("共8次");
  });

  it("rejects a cross-site call and hides the calendar address", async () => {
    const denied = guardLocal(new Request("http://evil.example/api/calendar", { headers: { host: "evil.example", origin: "http://evil.example" } }));
    expect(denied?.status).toBe(403);
    const response = await calendarGet(new Request("http://127.0.0.1:3847/api/calendar", { headers: { host: "evil.example" } }));
    expect(response.status).toBe(403);

    const secret = "https://calendar.example.test/secret-feed.ics";
    const env: EnvInput = { xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7", icsUrl: secret };
    const listed = await listCalendarEvents("2026-11-16", env, async () => {
      throw new Error(`failed ${secret}`);
    });
    expect(listed.error).toContain("[REDACTED]");
    expect(listed.error).not.toContain(secret);
    expect(await draftProgress({ facts: emptyFacts(), note: "", labels, env })).toEqual({ offline: true });
  });

  it("asks the model to write Progress fields in English", async () => {
    let sent = "";
    const env: EnvInput = { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" };
    const result = await draftProgress({
      facts: emptyFacts(),
      note: "左膝無力，室內扶拐行走",
      labels: ["Walking", "C/O"],
      examples: ["C/O: LL weakness"],
      env,
      fetchImpl: async (_url, init) => {
        sent = String(init?.body ?? "");
        return Response.json({
          choices: [{ message: { content: JSON.stringify({ fields: [{ label: "Walking", content: "indoor walking with stick", evidenceSnippet: "室內扶拐行走" }] }) } }],
        });
      },
    });
    expect(sent).toContain("必須用英文");
    expect(sent).toContain("C/O: LL weakness");
    expect(sent).toContain("MMT");
    expect(sent).toContain("UL: 4+ ; LL: 4+");
    expect(result).toMatchObject({
      offline: false,
      fields: [
        { label: "Walking", content: "indoor walking with stick", evidenceSnippet: "室內扶拐行走" },
        { label: "C/O", content: "", evidenceSnippet: "" },
      ],
    });
  });

  it("keeps an MMT grade in Power and drops a weakness phrase", async () => {
    const env: EnvInput = { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" };
    const result = await draftProgress({
      facts: emptyFacts(),
      note: "左膝 4+",
      labels: ["Power", "C/O"],
      env,
      fetchImpl: async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    { label: "Power", content: "LL weakness", evidenceSnippet: "無力" },
                    { label: "C/O", content: "LL weakness", evidenceSnippet: "無力" },
                  ],
                }),
              },
            },
          ],
        }),
    });
    const graded = await draftProgress({
      facts: emptyFacts(),
      note: "左膝 4+",
      labels: ["Power"],
      env,
      fetchImpl: async () =>
        Response.json({
          choices: [{ message: { content: JSON.stringify({ fields: [{ label: "Power", content: "LL: 4+", evidenceSnippet: "4+" }] }) } }],
        }),
    });
    expect(result).toMatchObject({ offline: false, fields: [{ label: "Power", content: "" }, { label: "C/O", content: "LL weakness" }] });
    expect(graded).toMatchObject({ offline: false, fields: [{ label: "Power", content: "LL: 4+" }] });
  });
});

function sampleExerciseDocx(): Buffer {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>共8次 每星期2次</w:t></w:r></w:p>
<w:tbl><w:tr>
<w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
</w:tr><w:tr>
<w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>直腿上舉</w:t></w:r></w:p></w:tc>
<w:tc><w:p><w:r><w:t>左右各10次</w:t></w:r></w:p></w:tc>
</w:tr></w:tbl><w:sectPr/></w:body></w:document>`;
  const zip = new PizZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("word/document.xml", document);
  zip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}
