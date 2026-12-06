import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { extractTemplateRowMedia, maskTemplateLabel, parseSrcRect, readImageDimensions } from "@/lib/exercise/media";
import { draftProgress } from "@/lib/workspace/draft";
import { emptyFacts } from "@/lib/workspace/facts";
import {
  detectPendingPlaceholders,
  extractSelectedHbtChoice,
  formatHbtSessionsOption,
  getMxOptionGroups,
  getPresetForField,
  HBT_QUICK_OPTIONS,
  isHbtChoice,
  isOptionSelected,
  resolvePlaceholderInText,
  toggleFieldOption,
} from "@/lib/workspace/progress-options";
import { buildProgressDocx } from "@/lib/docx/progress";
import { visibleText } from "@/lib/docx/ooxml";
import { parsePastedProgress } from "@/lib/workspace/paste-progress";
import { suggestEmsFromFields } from "@/lib/workspace/ems";
import type { EnvInput } from "@/lib/env/check";

// 2x4 pixel valid PNG
const PNG_2X4 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAAECAYAAACk7+45AAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("exercise media, srcRect cropping, and template privacy masking", () => {
  it("parses OOXML <a:srcRect> cropping values and clamps invalid bounds", () => {
    expect(parseSrcRect(`<a:blip r:embed="rId5"/><a:srcRect l="30456" t="5582" r="34371"/>`)).toEqual({
      l: 30456,
      t: 5582,
      r: 34371,
      b: 0,
    });

    expect(parseSrcRect(`<a:srcRect l="0" t="0" r="37711" b="0" />`)).toEqual({
      l: 0,
      t: 0,
      r: 37711,
      b: 0,
    });

    // Over-cropped (>100%) safely resets to uncropped
    expect(parseSrcRect(`<a:srcRect l="60000" r="50000" />`)).toEqual({
      l: 0,
      t: 0,
      r: 0,
      b: 0,
    });
  });

  it("extracts PNG dimensions, wp:extent aspect ratio, srcRect crops, multi-step drawings, and default dosage from .docx rows", () => {
    const docx = buildCroppedMultiImageDocx();
    const rowMap = extractTemplateRowMedia(docx);
    expect(rowMap.size).toBe(2);

    const row0 = rowMap.get(0);
    expect(row0).toBeDefined();
    expect(row0?.defaultDose).toBe("每日2次，每次10下");
    expect(row0?.images).toHaveLength(1);
    expect(row0?.images[0]?.meta).toMatchObject({
      index: 0,
      extension: "png",
      contentType: "image/png",
      webSupported: true,
      pixelWidth: 2,
      pixelHeight: 4,
      cx: 1317625,
      cy: 1993265,
      srcRect: { l: 30456, t: 5582, r: 34371, b: 0 },
      hasCrop: true,
    });

    const row1 = rowMap.get(1);
    expect(row1?.images).toHaveLength(2);
    expect(row1?.images[0]?.meta.hasCrop).toBe(false);
    expect(row1?.images[1]?.meta.srcRect.r).toBe(37711);
    expect(row1?.images[1]?.meta.hasCrop).toBe(true);
    expect(readImageDimensions(PNG_2X4, "png")).toEqual({ width: 2, height: 4 });
  });

  it("masks CJK patient name prefixes on template display labels while keeping standard clinical template names intact", () => {
    expect(maskTemplateLabel("LBP active package.docx")).toBe("LBP active package");
    expect(maskTemplateLabel("Good balance ex ver2.docx")).toBe("Good balance ex ver2");
    const masked = maskTemplateLabel("陳大文 Poor balance.docx");
    expect(masked).toBe("個案範本 (Poor balance)");
    expect(masked).not.toContain("陳大文");
  });
});

describe("Progress pending items ([待確認: ...]) MC options and free-text replacement", () => {
  it("detects [待確認: ...], [TODO: ...], and ___ placeholders and generates context-aware clinical MC options", () => {
    const fields = [
      { label: "C/O", content: "Lt knee pain [待確認: NPRS pain score]" },
      { label: "Walking", content: "indoor walking with [待確認: walking aid]" },
      { label: "ROM", content: "___" },
    ];
    const detected = detectPendingPlaceholders(fields);
    expect(detected).toHaveLength(3);

    expect(detected[0]).toMatchObject({
      label: "C/O",
      token: "[待確認: NPRS pain score]",
      topic: "NPRS pain score",
    });
    expect(detected[0]?.options).toContain("2-3/10 mild");

    expect(detected[1]).toMatchObject({
      label: "Walking",
      token: "[待確認: walking aid]",
    });
    expect(detected[1]?.options).toContain("independent with stick");

    expect(detected[2]?.token).toBe("___");
    expect(detected[2]?.options).toContain("full");

    // Resolve placeholder via MC click or custom free-text typing
    const updatedPain = resolvePlaceholderInText(fields[0].content, detected[0]!, "3/10 mild");
    expect(updatedPain).toBe("Lt knee pain 3/10 mild");

    const updatedCustom = resolvePlaceholderInText(fields[1].content, detected[1]!, "quadripod steadily");
    expect(updatedCustom).toBe("indoor walking with quadripod steadily");
  });

  it("supports single-choice and additive multiple-choice toggling on Progress fields", () => {
    const romPreset = getPresetForField("ROM");
    expect(romPreset.additive).toBe(false);
    expect(romPreset.options).toContain("full");

    // Single choice replaces or toggles off
    const step1 = toggleFieldOption("", "full", false);
    expect(step1).toBe("full");
    expect(isOptionSelected(step1, "full", false)).toBe(true);
    const step2 = toggleFieldOption(step1, "functional", false);
    expect(step2).toBe("functional");
    const step3 = toggleFieldOption(step2, "functional", false);
    expect(step3).toBe("");

    // Additive choice (e.g. Mx / PMHx) appends & removes cleanly
    const mxPreset = getPresetForField("Mx");
    expect(mxPreset.additive).toBe(true);
    expect(mxPreset.options).toEqual(expect.arrayContaining([...HBT_QUICK_OPTIONS]));
    const m1 = toggleFieldOption("", "Strengthening ex taught", true);
    const m2 = toggleFieldOption(m1, "Fall prevention education", true);
    expect(m2).toBe("Strengthening ex taught; Fall prevention education");
    expect(isOptionSelected(m2, "Fall prevention education", true)).toBe(true);
    const m3 = toggleFieldOption(m2, "Strengthening ex taught", true);
    expect(m3).toBe("Fall prevention education");
  });

  it("mutually replaces HBT session / refusal choices inside multi-select Mx while keeping general Mx items", () => {
    expect(formatHbtSessionsOption(1)).toBe("For HBT 1 session");
    expect(formatHbtSessionsOption(6)).toBe("For HBT 6 sessions");
    expect(isHbtChoice("For HBT 6 sessions")).toBe(true);
    expect(isHbtChoice("HBT refused")).toBe(true);
    expect(isHbtChoice("Refused HBT")).toBe(true);
    expect(isHbtChoice("Strengthening ex taught")).toBe(false);

    let mx = toggleFieldOption("", "Strengthening ex taught", true);
    mx = toggleFieldOption(mx, "For HBT 6 sessions", true);
    mx = toggleFieldOption(mx, "Fall prevention education", true);
    expect(mx).toBe("Strengthening ex taught; For HBT 6 sessions; Fall prevention education");
    expect(isOptionSelected(mx, "For HBT 6 sessions", true)).toBe(true);
    expect(extractSelectedHbtChoice(mx)).toBe("For HBT 6 sessions");

    // Picking 8 sessions replaces 6 sessions in-place without duplicating
    mx = toggleFieldOption(mx, "For HBT 8 sessions", true);
    expect(mx).toBe("Strengthening ex taught; For HBT 8 sessions; Fall prevention education");
    expect(isOptionSelected(mx, "For HBT 6 sessions", true)).toBe(false);
    expect(isOptionSelected(mx, "For HBT 8 sessions", true)).toBe(true);

    // Picking HBT refused replaces 8 sessions
    mx = toggleFieldOption(mx, "HBT refused", true);
    expect(mx).toBe("Strengthening ex taught; HBT refused; Fall prevention education");
    expect(isOptionSelected(mx, "HBT refused", true)).toBe(true);
    expect(isOptionSelected(mx, "Refused HBT", true)).toBe(true);

    // Clicking the active HBT option toggles it off cleanly while keeping other Mx items
    mx = toggleFieldOption(mx, "HBT refused", true);
    expect(mx).toBe("Strengthening ex taught; Fall prevention education");
    expect(extractSelectedHbtChoice(mx)).toBeNull();

    // Renders semicolon-delimited Mx items cleanly across separate lines in Word export
    const docx = buildProgressDocx({
      date: "29.11.2026",
      fields: [{ label: "Mx", content: "Strengthening ex taught; Fall prevention education; For HBT 6 sessions" }],
    });
    const xml = new PizZip(docx).file("word/document.xml")?.asText() ?? "";
    const text = visibleText(xml);
    expect(text).toContain("Mx:Strengthening ex taught");
    expect(text).toContain("Fall prevention education");
    expect(text).toContain("For HBT 6 sessions");
    expect(xml).not.toContain("Strengthening ex taught; Fall prevention education");
  });

  it("merges AI suggestedOptions with clinical presets in draftProgress while keeping low reasoning effort", async () => {
    let parsedBody: Record<string, unknown> = {};
    const env: EnvInput = { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" };
    const res = await draftProgress({
      facts: emptyFacts("29.11.2026"),
      note: "長者室內用四腳叉行得穩",
      labels: ["Indoor", "ROM"],
      env,
      fetchImpl: async (_url, init) => {
        parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    {
                      label: "Indoor",
                      content: "independent with quad",
                      evidenceSnippet: "室內用四腳叉行得穩",
                      suggestedOptions: ["independent with quad", "SBA with quad"],
                    },
                    {
                      label: "ROM",
                      content: "",
                      evidenceSnippet: "",
                      suggestedOptions: ["full except bil knee 10' lag"],
                    },
                  ],
                }),
              },
            },
          ],
        });
      },
    });

    expect(parsedBody.reasoning_effort).toBe("low");
    expect(res.offline).toBe(false);
    if (res.offline) return;
    const rom = res.fields.find((f) => f.label === "ROM");
    expect(rom?.content).toBe("");
    expect(rom?.suggestedOptions?.[0]).toBe("full except bil knee 10' lag");
    expect(rom?.suggestedOptions).toContain("full");
  });

  it("parses multi-line Sitting/Standing balance Static & Dynamic from pasted Progress and pre-suggests EMS", () => {
    const labels = [
      "Sitting balance (Static)",
      "Sitting balance (Dynamic)",
      "Standing balance (Static)",
      "Standing balance (Dynamic)",
      "Indoor",
    ];
    const pastedText = [
      "Sitting balance:",
      "Static: sat",
      "Dynamic: fair",
      "Standing balance:",
      "Static: fair",
      "Dynamic: poor",
      "Indoor: independent with quad",
    ].join("\n");

    const parsed = parsePastedProgress(pastedText, labels);
    expect(parsed.map((p) => [p.label, p.content])).toEqual([
      ["Sitting balance (Static)", "sat"],
      ["Sitting balance (Dynamic)", "fair"],
      ["Standing balance (Static)", "fair"],
      ["Standing balance (Dynamic)", "poor"],
      ["Indoor", "independent with quad"],
    ]);

    for (const label of labels.slice(0, 4)) {
      expect(getPresetForField(label).options).toEqual(["good", "sat", "fair", "poor"]);
    }

    const emsSuggestion = suggestEmsFromFields([
      { label: "Standing balance (Static)", content: "good" },
      { label: "Standing balance (Dynamic)", content: "sat" },
      { label: "Indoor", content: "independent with stick" },
    ]);
    expect(emsSuggestion.standing).toBe(2);
    expect(emsSuggestion.gait).toBe(3);
  });

  it("organizes Mx into structured HBT (ascending), exercise, education, and AI suggestion groups and keeps clinical grades ordered", () => {
    const baseGroups = getMxOptionGroups();
    expect(baseGroups.hbtSessions.map((item) => item.count)).toEqual([2, 4, 6, 8, 10]);
    expect(baseGroups.hbtSessions.map((item) => item.shortLabel)).toEqual([
      "2 sessions",
      "4 sessions",
      "6 sessions",
      "8 sessions",
      "10 sessions",
    ]);
    expect(baseGroups.hbtSessions.map((item) => item.value)).toEqual([
      "For HBT 2 sessions",
      "For HBT 4 sessions",
      "For HBT 6 sessions",
      "For HBT 8 sessions",
      "For HBT 10 sessions",
    ]);
    expect(baseGroups.hbtRefusedValue).toBe("HBT refused");
    expect(baseGroups.exerciseTraining).toEqual([
      "Strengthening ex taught",
      "Stretching and mobilization ex taught",
      "Balance & gait training",
      "Continue current PT training",
    ]);
    expect(baseGroups.education).toEqual([
      "Fall prevention education",
      "Pain management education",
      "Carer education done",
    ]);
    expect(baseGroups.extraSuggestions).toEqual([]);

    // AI custom Mx suggestions: custom HBT count sorts into ascending HBT sessions, custom clinical Mx goes into extraSuggestions without duplicating base items
    const aiGroups = getMxOptionGroups([
      "For HBT 12 sessions",
      "For HBT 6 sessions",
      "HBT refused",
      "Strengthening ex taught",
      "Chest physio & breathing ex taught",
      "Stair training x 1 flight",
    ]);
    expect(aiGroups.hbtSessions.map((item) => item.count)).toEqual([2, 4, 6, 8, 10, 12]);
    expect(aiGroups.extraSuggestions).toEqual([
      "Chest physio & breathing ex taught",
      "Stair training x 1 flight",
    ]);

    // Clinical progression sanity checks for Power and assistance levels
    expect(getPresetForField("Power").options).toEqual([
      "UL: 5 ; LL: 5",
      "UL: 5 ; LL: 4+",
      "UL: 4+ ; LL: 4+",
      "UL: 4+ ; LL: 4",
      "UL: 4 ; LL: 4",
      "UL: 4 ; LL: 4-",
    ]);
    expect(getPresetForField("Bed mobility").options).toEqual([
      "independent",
      "supervision",
      "SBA",
      "CGA",
      "1 min A",
      "1 mild A",
      "1 mod A",
      "1 max A",
      "2 mod A",
      "dependent",
    ]);
    expect(getPresetForField("Transfer").options).toEqual([
      "independent",
      "independent with frame",
      "supervision",
      "SBA",
      "1 min A",
      "1 mild A",
      "1 mild A with frame",
      "1 mod A",
      "1 mod A with frame",
      "1 max A",
      "2 mod A",
      "2 max A",
      "dependent with hoist",
    ]);
    for (const label of ["Transfer", "Bed mobility", "Turning", "Bridging", "Bed<> Chair", "Sitting<>Standing", "Toilet"]) {
      expect(getPresetForField(label).options).not.toContain("with difficulty");
      expect(getPresetForField(label).options).not.toContain("difficult");
    }
    expect(getPresetForField("Outdoor").options).toEqual([
      "independent without aid",
      "independent with stick",
      "SBA with stick",
      "SBA with quad",
      "WC",
      "no attempt",
    ]);
  });

  it("catches AI-generated vague Transfer text (e.g. 'difficult') in draftProgress and converts it to [待確認] with MC options", async () => {
    const env: EnvInput = { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" };
    const res = await draftProgress({
      facts: emptyFacts("30.11.2026"),
      note: "長者轉移有困難，要人幫手過椅",
      labels: ["Bed mobility", "Transfer", "Mx"],
      env,
      fetchImpl: async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    {
                      label: "Bed mobility",
                      content: "need help",
                      evidenceSnippet: "要人幫手",
                      suggestedOptions: ["difficult", "1 mild A", "1 mod A"],
                    },
                    {
                      label: "Transfer",
                      content: "difficult",
                      evidenceSnippet: "轉移有困難",
                      suggestedOptions: ["difficult", "poor", "1 mild A", "1 mod A with frame"],
                    },
                    {
                      label: "Mx",
                      content: "For HBT 6 sessions",
                      evidenceSnippet: "",
                      suggestedOptions: [],
                    },
                  ],
                }),
              },
            },
          ],
        }),
    });

    expect(res.offline).toBe(false);
    if (res.offline) return;

    const transfer = res.fields.find((f) => f.label === "Transfer");
    const bedMobility = res.fields.find((f) => f.label === "Bed mobility");
    expect(transfer?.content).toBe("[待確認: Transfer 協助人數及程度]");
    expect(bedMobility?.content).toBe("[待確認: 協助人數及程度]");
    // Vague suggested options ("difficult", "poor") are stripped; clinical assistance grades remain
    expect(transfer?.suggestedOptions).not.toContain("difficult");
    expect(transfer?.suggestedOptions).not.toContain("poor");
    expect(transfer?.suggestedOptions).toEqual(
      expect.arrayContaining(["independent", "supervision", "1 mild A", "1 mod A with frame", "2 max A", "dependent with hoist"]),
    );

    const pending = detectPendingPlaceholders(res.fields);
    expect(pending.map((p) => p.label)).toEqual(["Bed mobility", "Transfer"]);
    expect(pending[1]?.options).toEqual(
      expect.arrayContaining(["independent", "supervision", "1 mild A", "1 mod A with frame"]),
    );
  });
});

function buildCroppedMultiImageDocx(): Buffer {
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>
<w:tbl>
  <w:tr>
    <w:tc><w:p><w:r><w:t>次序</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>運動項目</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>次數/時間</w:t></w:r></w:p></w:tc>
  </w:tr>
  <w:tr>
    <w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:drawing><wp:inline><wp:extent cx="1317625" cy="1993265"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId5"/><a:srcRect l="30456" t="5582" r="34371"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:p><w:r><w:t>平衡訓練(站)</w:t></w:r></w:p></w:tc>
    <w:tc><w:p><w:r><w:t>每日2次，每次10下</w:t></w:r></w:p></w:tc>
  </w:tr>
  <w:tr>
    <w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc>
    <w:tc>
      <w:p><w:r><w:drawing><wp:inline><wp:extent cx="1500000" cy="1500000"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
      <w:p><w:r><w:drawing><wp:inline><wp:extent cx="1773580" cy="1719262"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId5"/><a:srcRect l="0" t="0" r="37711" b="0"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
      <w:p><w:r><w:t>手腕關節屈伸</w:t></w:r></w:p>
    </w:tc>
    <w:tc><w:p><w:r><w:t>重覆10次</w:t></w:r></w:p></w:tc>
  </w:tr>
</w:tbl>
</w:body></w:document>`;

  const zip = new PizZip();
  zip.file("word/document.xml", docXml);
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.tmp"/></Relationships>`,
  );
  zip.file("word/media/image1.tmp", PNG_2X4);
  return zip.generate({ type: "nodebuffer" }) as Buffer;
}
