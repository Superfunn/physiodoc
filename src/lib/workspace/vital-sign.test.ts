import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { formatCaseProgressText } from "@/lib/batch/bundle";
import { createManualCaseSession } from "@/lib/batch/state";
import { visibleText } from "@/lib/docx/ooxml";
import { buildProgressDocx } from "@/lib/docx/progress";
import type { EnvInput } from "@/lib/env/check";
import { draftProgress } from "@/lib/workspace/draft";
import { emptyFacts } from "@/lib/workspace/facts";
import { getPresetForField } from "@/lib/workspace/progress-options";
import {
  applyAutoVitalSignToDraftFields,
  extractVitalSignFromNote,
  normalizeVitalSignShorthand,
} from "@/lib/workspace/vital-sign";

describe("Vital sign extraction, formatting, AI draft integration, and export", () => {
  it("defaults to 'stable' when consult note has no BP, pulse, or SpO2 readings (and ignores dates/EMS/pain/power ratios)", () => {
    expect(extractVitalSignFromNote("病人今日腳軟無力，室內用四腳叉行得穩")).toMatchObject({
      formatted: "stable",
      hasExplicitReadings: false,
    });
    expect(
      extractVitalSignFromNote("12/12/2026 家訪，Pain 4/10，Power 4/5，EMS 16/20，68歲"),
    ).toMatchObject({
      formatted: "stable",
      hasExplicitReadings: false,
    });
  });

  it("extracts fullwidth and halfwidth BP + pulse shorthand into 'BP: SYS/DIA PXX'", () => {
    expect(extractVitalSignFromNote("今日家訪 １０３／７５　６８，精神尚可")).toMatchObject({
      formatted: "BP: 103/75 P68",
      hasExplicitReadings: true,
      bp: { systolic: 103, diastolic: 75 },
      pulse: 68,
    });

    expect(extractVitalSignFromNote("BP 138/84 mmHg, HR 76/min")).toMatchObject({
      formatted: "BP: 138/84 P76",
      hasExplicitReadings: true,
    });

    expect(extractVitalSignFromNote("血壓126/74")).toMatchObject({
      formatted: "BP: 126/74",
      hasExplicitReadings: true,
    });

    // Must NOT misread age "68歲" right after BP as pulse
    expect(extractVitalSignFromNote("128/76 68歲獨居")).toMatchObject({
      formatted: "BP: 128/76",
      hasExplicitReadings: true,
    });
  });

  it("extracts SpO2 with RA / LTO2 oxygen mode and combines with BP + pulse cleanly", () => {
    expect(extractVitalSignFromNote("SpO2 98%")).toMatchObject({
      formatted: "SpO2 98% on RA",
      hasExplicitReadings: true,
      spo2: { percent: 98, oxygenMode: "RA" },
    });

    expect(extractVitalSignFromNote("ＳＰＯ２　９６％　ｏｎ　ＲＡ")).toMatchObject({
      formatted: "SpO2 96% on RA",
      hasExplicitReadings: true,
      spo2: { percent: 96, oxygenMode: "RA" },
    });

    expect(extractVitalSignFromNote("SpO2 94% on LTO2")).toMatchObject({
      formatted: "SpO2 94% on LTO2",
      hasExplicitReadings: true,
      spo2: { percent: 94, oxygenMode: "LTO2" },
    });

    expect(extractVitalSignFromNote("長者家居用緊氧氣機，血氧 95%")).toMatchObject({
      formatted: "SpO2 95% on LTO2",
      hasExplicitReadings: true,
      spo2: { percent: 95, oxygenMode: "LTO2" },
    });

    expect(extractVitalSignFromNote("１０３／７５　６８，ＳＰＯ２　９５％　ＬＴＯ２")).toMatchObject({
      formatted: "BP: 103/75 P68, SpO2 95% on LTO2",
      hasExplicitReadings: true,
    });

    expect(extractVitalSignFromNote("103/75 68, SpO2 98% RA")).toMatchObject({
      formatted: "BP: 103/75 P68, SpO2 98% on RA",
      hasExplicitReadings: true,
    });
  });

  it("formats manual shorthand on blur while preserving custom free-text clinical remarks", () => {
    expect(normalizeVitalSignShorthand("１０３／７５　６８")).toBe("BP: 103/75 P68");
    expect(normalizeVitalSignShorthand("spo2 97 ra")).toBe("SpO2 97% on RA");
    expect(normalizeVitalSignShorthand("118/72 70 spo2 94 lto2")).toBe("BP: 118/72 P70, SpO2 94% on LTO2");
    expect(normalizeVitalSignShorthand("vitals stable")).toBe("stable");
    expect(normalizeVitalSignShorthand("BP 165/95 initially, rest 10min -> 142/82")).toBe(
      "BP 165/95 initially, rest 10min -> 142/82",
    );
  });

  it("populates Vital sign deterministically in draftProgress and exports cleanly to Word DOCX and plain text", async () => {
    const env: EnvInput = {
      xaiApiKey: "test-key",
      xaiBaseUrl: "https://api.x.ai/v1",
      xaiModel: "grok-4.7",
    };

    // Case A: no vitals in note -> defaults to "stable" even if LLM omits it
    const draftedStable = await draftProgress({
      facts: emptyFacts("12.12.2026"),
      note: "長者腳軟無力，室內用四腳叉行得穩",
      labels: ["近半年跌倒", "Vital sign", "C/O", "Indoor"],
      env,
      fetchImpl: async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    { label: "Vital sign", content: "", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "C/O", content: "LL weakness", evidenceSnippet: "腳軟無力", suggestedOptions: [] },
                    { label: "Indoor", content: "independent with quad", evidenceSnippet: "室內用四腳叉", suggestedOptions: [] },
                  ],
                }),
              },
            },
          ],
        }),
    });
    expect(draftedStable.offline).toBe(false);
    if (!draftedStable.offline) {
      expect(draftedStable.fields.find((f) => f.label === "Vital sign")?.content).toBe("stable");
    }

    // Case B: BP + pulse + SpO2 LTO2 in note -> deterministically formatted
    const draftedReadings = await draftProgress({
      facts: emptyFacts("12.12.2026"),
      note: "COPD 長期氧氣機，今日量度 １０３／７５　６８，SpO2 95%",
      labels: ["近半年跌倒", "Vital sign", "C/O"],
      env,
      fetchImpl: async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    { label: "Vital sign", content: "103/75 68, SpO2 95%", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "C/O", content: "LL weakness", evidenceSnippet: "", suggestedOptions: [] },
                  ],
                }),
              },
            },
          ],
        }),
    });
    expect(draftedReadings.offline).toBe(false);
    if (!draftedReadings.offline) {
      const vitalVal = draftedReadings.fields.find((f) => f.label === "Vital sign")?.content;
      expect(vitalVal).toBe("BP: 103/75 P68, SpO2 95% on LTO2");

      // Word DOCX export includes "Vital sign: BP: 103/75 P68, SpO2 95% on LTO2" between Hx of fall and C/O
      const docx = buildProgressDocx({
        date: "12.12.2026",
        name: "陳甲一",
        caseNumber: "26001001S",
        fields: draftedReadings.fields,
      });
      const text = visibleText(new PizZip(docx).file("word/document.xml")?.asText() ?? "");
      expect(text).toContain("Vital sign: BP: 103/75 P68, SpO2 95% on LTO2");
      expect(text.indexOf("Hx of fall")).toBeLessThan(text.indexOf("Vital sign:"));
      expect(text.indexOf("Vital sign:")).toBeLessThan(text.indexOf("C/O:"));

      // Plain-text copy also formats cleanly
      const sess = createManualCaseSession({
        dottedDate: "12.12.2026",
        labels: ["近半年跌倒", "Vital sign", "C/O"],
      });
      sess.fields = draftedReadings.fields;
      const plain = formatCaseProgressText(sess);
      expect(plain).toContain("Vital sign: BP: 103/75 P68, SpO2 95% on LTO2");
    }

    // MC presets include stable, BP, RA, LTO2
    const preset = getPresetForField("Vital sign");
    expect(preset.options).toContain("stable");
    expect(preset.options).toContain("SpO2 98% on RA");
    expect(preset.options).toContain("SpO2 95% on LTO2");

    // preserveExistingContent keeps pasted explicit vital sign while normalizing shorthand
    const pasted = applyAutoVitalSignToDraftFields(
      [{ label: "Vital sign", content: "103/75 68", evidenceSnippet: "" }],
      "",
      { preserveExistingContent: true },
    );
    expect(pasted[0]?.content).toBe("BP: 103/75 P68");
  });
});
