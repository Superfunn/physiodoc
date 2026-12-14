import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFCheckBox, PDFDocument, PDFTextField } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  assertAssessmentIsolation,
  cloneAssessmentForm,
  purgeCaseFromList,
} from "@/lib/assessment/isolation";
import {
  assessmentPdfFilename,
  mapProgressTextToAssessmentForm,
  parseProgressDocxToAssessment,
} from "@/lib/assessment/parse-progress-docx";
import { generatePtAssessmentPdf, isWinAnsiSafe } from "@/lib/assessment/pdf-generator";
import { buildProgressDocxCore } from "@/lib/docx/progress-core";
import { formatStrokePowerText } from "@/lib/workspace/stroke-power";

describe("PT Assessment Form — Progress Note DOCX parser", () => {
  it("parses a full Progress Note .docx into PT Assessment fields without fabricating missing fields", () => {
    const strokePower = formatStrokePowerText({
      rUl: ["5", "5", "4+"],
      lUl: ["3", "3+", "2+"],
      rLl: ["4+", "4", "4"],
      lLl: ["3-", "3", "2"],
    });

    const docxBuffer = buildProgressDocxCore({
      caseNumber: "HBT-9001",
      name: "陳大文",
      date: "14.12.2026",
      config: { staffSignature: "Wong PT (PT I)" },
      fields: [
        { label: "居住情況", content: "Live with wife" },
        { label: "PMHx", content: "HT, DM, Lt CVA (2026)" },
        { label: "HPI", content: "Adm x CVA" },
        { label: "Premobid", content: "unaided outdoor walker" },
        { label: "近半年跌倒", content: "once" },
        { label: "Vital sign", content: "BP: 128/76 P70, SpO2 96% on LTO2 2L/min" },
        { label: "C/O", content: "LL weakness" },
        { label: "AROM", content: "full except Lt shoulder flex 110 deg" },
        { label: "Power（右／左）", content: strokePower },
        { label: "Turning", content: "independent" },
        { label: "Bridging", content: "1 mild A" },
        { label: "Lying<> Sitting", content: "independent" },
        { label: "Bed<> Chair", content: "1 mild A" },
        { label: "Sitting<>Standing", content: "SBA" },
        { label: "Sitting balance (Static)", content: "sat" },
        { label: "Sitting balance (Dynamic)", content: "fair" },
        { label: "Standing balance (Static)", content: "poor" },
        { label: "Standing balance (Dynamic)", content: "poor" },
        { label: "Indoor", content: "independent with frame" },
        { label: "Outdoor", content: "WC" },
        { label: "MFAC", content: "VI" },
        { label: "EMS", content: "14/20" },
        { label: "BBS", content: "38/56" },
        { label: "Mx", content: "For HBT 6 sessions; Strengthening ex taught" },
      ],
    });

    const parsed = parseProgressDocxToAssessment(
      new Uint8Array(docxBuffer),
      "HBT-9001 陳大文 Progress 14.12.2026.docx",
    );
    const { form } = parsed;

    expect(form.caseNo).toBe("HBT-9001");
    expect(form.name).toBe("陳大文");
    expect(form.date).toBe("14.12.2026");
    expect(form.physiotherapist).toBe("Wong PT");
    expect(form.physiotherapistTitle).toBe("PT I");

    // Clinician defaults & exclusions
    expect(form.assessmentType).toBe("Intake");
    expect(form.sex).toBe("");
    expect(form.dob).toBe("");

    // PMH, C/O, Fall history (half year ONLY)
    expect(form.pmh).toBe("HT, DM, Lt CVA (2026)");
    expect(form.co).toBe("LL weakness");
    expect(form.fallHistory.halfYear).toBe("once");
    expect(form.fallHistory.recentYear).toBe("");
    expect(form.fallHistory.date).toBe("");
    expect(form.fallHistory.place).toBe("");
    expect(form.fallHistory.reason).toBe("");

    // ROM & Stroke MMT 6-joint mapping
    expect(form.romMmt.shoulder.rightArom).toBe("full");
    expect(form.romMmt.shoulder.leftArom).toBe("flex 110 deg");
    expect(form.romMmt.knee.rightArom).toBe("full");
    expect(form.romMmt.shoulder.rightMmt).toBe("5");
    expect(form.romMmt.wristFingers.rightMmt).toBe("4+");
    expect(form.romMmt.shoulder.leftMmt).toBe("3");
    expect(form.romMmt.elbow.leftMmt).toBe("3+");
    expect(form.romMmt.wristFingers.leftMmt).toBe("2+");
    expect(form.romMmt.hip.rightMmt).toBe("4+");
    expect(form.romMmt.hip.leftMmt).toBe("3-");
    expect(form.romMmt.ankleToes.leftMmt).toBe("2");

    // Respiratory: ONLY SpO2 and LTOT
    expect(form.respiratory.spo2).toBe("96");
    expect(form.respiratory.ltot).toBe("2");
    expect(form.respiratory.status).toBe("");
    expect(form.respiratory.pulse).toBe("");
    expect(form.respiratory.rr).toBe("");
    expect(form.respiratory.breathingPattern).toBe("");
    expect(form.respiratory.puff).toBe("");
    expect(form.respiratory.coughEffort).toBe("");
    expect(form.respiratory.sputum).toBe("");
    expect(form.respiratory.color).toBe("");
    expect(form.respiratory.viscosity).toBe("");
    expect(form.respiratory.others).toBe("");

    // Functional Assessment
    expect(form.functional.bedMobility.turning.choice).toBe("I");
    expect(form.functional.bedMobility.bridging).toBe("A");
    expect(form.functional.transfer.lyingToSitting.choice).toBe("I");
    expect(form.functional.transfer.bedToChair.choice).toBe("1A");
    expect(form.functional.transfer.bedToChair.oneAssistText).toBe("mild");
    expect(form.functional.transfer.sitToStand.choice).toBe("S");
    expect(form.functional.sittingBalance.static).toBe("Sat");
    expect(form.functional.sittingBalance.dynamic).toBe("Fair");
    expect(form.functional.standingBalance.static).toBe("Poor");
    expect(form.functional.standingBalance.dynamic).toBe("Poor");
    expect(form.functional.indoor.walkingAid).toBe("Frame");
    expect(form.functional.indoor.assistance.choice).toBe("I");
    expect(form.functional.indoor.stability).toBe("");
    expect(form.functional.outdoor.walkingAid).toBe("WC");
    expect(form.functional.mfac).toBe("VI");

    // Totals ONLY
    expect(form.emsTotal).toBe("14");
    expect(form.bbsTotal).toBe("38");
  });

  it("leaves missing Progress Note fields strictly blank (no fabrication)", () => {
    const docxBuffer = buildProgressDocxCore({
      caseNumber: "HBT-9002",
      name: "Lee Siu Ming",
      date: "14.12.2026",
      fields: [
        { label: "PMHx", content: "HT" },
        { label: "Vital sign", content: "BP: 120/80 P72" },
        { label: "C/O", content: "LL weakness" },
        { label: "PROM", content: "full" },
        { label: "Power（右／左）", content: "UL: 5 ; LL: 4+" },
      ],
    });

    const { form } = parseProgressDocxToAssessment(new Uint8Array(docxBuffer));

    expect(form.sex).toBe("");
    expect(form.dob).toBe("");
    expect(form.respiratory.spo2).toBe("");
    expect(form.respiratory.ltot).toBe("");
    expect(form.respiratory.pulse).toBe("");
    expect(form.fallHistory.halfYear).toBe("");
    expect(form.emsTotal).toBe("");
    expect(form.bbsTotal).toBe("");
    expect(form.functional.mfac).toBe("");
    expect(form.functional.stairs.choice).toBe("");
    expect(form.functional.wheelchair).toBe("");
    expect(form.functional.standingBalance.static).toBe("");
    expect(form.romMmt.shoulder.rightProm).toBe("full");
    expect(form.romMmt.shoulder.rightArom).toBe("");
    expect(form.romMmt.shoulder.rightMmt).toBe("5");
    expect(form.romMmt.knee.leftMmt).toBe("4+");
  });

  it("maps ROM: full to BOTH AROM and PROM, and maps unaided indoor/outdoor walking to unaided", () => {
    const { form } = mapProgressTextToAssessmentForm({
      clinicalLines: [
        "ROM: full",
        "Indoor: independent without aid",
        "Outdoor: independent",
      ],
    });
    expect(form.romMmt.shoulder.rightArom).toBe("full");
    expect(form.romMmt.shoulder.rightProm).toBe("full");
    expect(form.romMmt.shoulder.leftArom).toBe("full");
    expect(form.romMmt.shoulder.leftProm).toBe("full");
    expect(form.romMmt.ankleToes.rightArom).toBe("full");
    expect(form.romMmt.ankleToes.rightProm).toBe("full");
    expect(form.functional.indoor.walkingAid).toBe("unaided");
    expect(form.functional.indoor.assistance.choice).toBe("I");
    expect(form.functional.outdoor.walkingAid).toBe("unaided");
    expect(form.functional.outdoor.assistance.choice).toBe("I");

    const { form: noAttemptForm } = mapProgressTextToAssessmentForm({
      clinicalLines: ["Outdoor: no attempt"],
    });
    expect(noAttemptForm.functional.outdoor.walkingAid).toBe("");
    expect(noAttemptForm.functional.outdoor.assistance.choice).toBe("");
  });

  it("handles SpO2 on RA without filling LTOT", () => {
    const { form } = mapProgressTextToAssessmentForm({
      clinicalLines: [
        "Vital sign: SpO2 98% on RA",
        "Transfer: 2 mod A",
        "Indoor: 1 mod A with quadripod",
      ],
    });
    expect(form.respiratory.spo2).toBe("98");
    expect(form.respiratory.ltot).toBe("");
    expect(form.functional.transfer.bedToChair.choice).toBe("2A");
    expect(form.functional.transfer.bedToChair.twoAssistText).toBe("mod");
    expect(form.functional.indoor.walkingAid).toBe("Quadripod");
    expect(form.functional.indoor.assistance.choice).toBe("1A");
    expect(form.functional.indoor.assistance.oneAssistText).toBe("mod");
  });

  it("sanitizes exported PDF filenames safely", () => {
    expect(
      assessmentPdfFilename({
        caseNo: "../HBT:9001",
        name: "陳大文 (HBT 1st)",
        date: "14.12.2026",
      }),
    ).toBe("-HBT-9001 陳大文 PT Assessment 14.12.2026.pdf");
  });
});

describe("PT Assessment Form — Interactive Fillable PDF generator", () => {
  it("generates a 2-page A4 interactive AcroForm PDF with totals only on EMS/BBS and safe CJK handling", async () => {
    const { form } = mapProgressTextToAssessmentForm({
      caseNo: "HBT-9003",
      patientName: "陳大文",
      date: "14.12.2026",
      signature: "Chan PT (PT)",
      clinicalLines: [
        "PMHx: HT, DM",
        "C/O: LL weakness",
        "Hx of fall in recent half year: nil",
        "Vital sign: SpO2 97% on LTO2 1.5L/min",
        "ROM: full",
        "Power: UL: 5 ; LL: 4",
        "Bed mobility:",
        "Turning: independent",
        "Bridging: independent",
        "Standing balance:",
        "Static: poor",
        "Dynamic: poor",
        "Walking:",
        "Indoor: independent with frame",
        "MFAC: VI",
        "EMS: 15/20",
        "BBS: 41/56",
      ],
    });

    expect(isWinAnsiSafe("HBT-9003")).toBe(true);
    expect(isWinAnsiSafe("陳大文")).toBe(false);

    // 1x1 transparent PNG stub to verify CJK text (patient name) stamps cleanly without an obscuring widget
    const tinyPng = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const renderedUnicodeTexts: string[] = [];

    const pdfBytes = await generatePtAssessmentPdf(form, {
      renderUnicodeTextToPng: async ({ text }) => {
        renderedUnicodeTexts.push(text);
        return tinyPng;
      },
    });
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);
    expect(renderedUnicodeTexts).toContain("陳大文");

    const loaded = await PDFDocument.load(pdfBytes);
    expect(loaded.getPageCount()).toBe(2);

    const acro = loaded.getForm();
    const fields = acro.getFields();

    // Ensure no blank AcroForm widget was placed on top of the stamped Chinese patient name
    expect(fields.some((f) => f.getName().startsWith("patient_name_"))).toBe(false);

    const getTextByPrefix = (prefix: string) => {
      const f = fields.find(
        (field) => field instanceof PDFTextField && field.getName().startsWith(`${prefix}_`),
      ) as PDFTextField | undefined;
      return f?.getText() ?? "";
    };

    const isCheckedByPrefix = (prefix: string) => {
      const f = fields.find(
        (field) => field instanceof PDFCheckBox && field.getName().startsWith(`${prefix}_`),
      ) as PDFCheckBox | undefined;
      return f?.isChecked() ?? false;
    };

    expect(getTextByPrefix("case_no")).toBe("HBT-9003");
    expect(getTextByPrefix("pmh")).toBe("HT, DM");
    expect(getTextByPrefix("co")).toBe("LL weakness");
    expect(getTextByPrefix("fall_half_year")).toBe("nil");
    expect(getTextByPrefix("resp_spo2")).toBe("97");
    expect(getTextByPrefix("resp_ltot")).toBe("1.5");
    expect(getTextByPrefix("mfac")).toBe("VI");
    expect(getTextByPrefix("ems_total")).toBe("15");
    expect(getTextByPrefix("bbs_total")).toBe("41");

    // Intake checked; Sex M/F unchecked
    expect(isCheckedByPrefix("type_Intake")).toBe(true);
    expect(isCheckedByPrefix("type_Review")).toBe(false);
    expect(isCheckedByPrefix("sex_M")).toBe(false);
    expect(isCheckedByPrefix("sex_F")).toBe(false);

    // Every single EMS & BBS sub-item checkbox MUST remain unchecked
    const subItemCheckboxes = fields.filter(
      (f) =>
        f instanceof PDFCheckBox &&
        (f.getName().startsWith("ems_") || f.getName().startsWith("bbs_")),
    ) as PDFCheckBox[];
    expect(subItemCheckboxes.length).toBeGreaterThan(80);
    expect(subItemCheckboxes.every((cb) => !cb.isChecked())).toBe(true);
  });

  it("enforces strict cross-patient isolation across a 4-case batch with real extracted Body Chart PNG and zero-cache purge", async () => {
    const bodyChartBytes = new Uint8Array(
      await readFile(path.join(process.cwd(), "public", "pt-body-chart.png")),
    );
    expect(bodyChartBytes.byteLength).toBeGreaterThan(10_000);

    const specs = [
      { caseNo: "HBT-9101", name: "陳一心", pmh: "HT only", ems: "18/20", bbs: "50/56", indoor: "independent without aid", vitals: "stable" },
      { caseNo: "HBT-9102", name: "李二明", pmh: "DM, COPD", ems: "12/20", bbs: "34/56", indoor: "independent with frame", vitals: "SpO2 93% on LTO2 2L/min" },
      { caseNo: "HBT-9103", name: "張三華", pmh: "Lt CVA", ems: "15/20", bbs: "40/56", indoor: "SBA with quadripod", vitals: "SpO2 98% on RA" },
      { caseNo: "HBT-9104", name: "王四強", pmh: "OA knee", ems: "19/20", bbs: "52/56", indoor: "independent with stick", vitals: "BP: 130/80 P72" },
    ];

    const batchCases = await Promise.all(
      specs.map(async (s, idx) => {
        const buf = buildProgressDocxCore({
          caseNumber: s.caseNo,
          name: s.name,
          date: "14.12.2026",
          fields: [
            { label: "PMHx", content: s.pmh },
            { label: "Vital sign", content: s.vitals },
            { label: "C/O", content: "LL weakness" },
            { label: "ROM", content: "full" },
            { label: "Indoor", content: s.indoor },
            { label: "EMS", content: s.ems },
            { label: "BBS", content: s.bbs },
          ],
        });
        const parsed = parseProgressDocxToAssessment(new Uint8Array(buf), `${s.caseNo}.docx`);
        return {
          id: `case_${idx + 1}`,
          form: cloneAssessmentForm(parsed.form),
        };
      }),
    );

    // Mutate Case 1 and verify Cases 2-4 are completely unaffected
    batchCases[0].form.pmh = "HT only (edited)";
    expect(batchCases[1].form.pmh).toBe("DM, COPD");
    expect(batchCases[2].form.pmh).toBe("Lt CVA");
    expect(batchCases[3].form.pmh).toBe("OA knee");

    // Verify isolation guard passes on clean batch
    for (const c of batchCases) {
      expect(() => assertAssessmentIsolation(c, batchCases)).not.toThrow();
    }

    // Verify isolation guard catches any simulated cross-patient contamination
    const leaked = {
      id: batchCases[0].id,
      form: { ...cloneAssessmentForm(batchCases[0].form), pmh: "DM, HBT-9102 leaked" },
    };
    expect(() => assertAssessmentIsolation(leaked, batchCases)).toThrow(/跨個案隔離檢查攔截/);

    // Verify all 4 generated PDFs with embedded Body Chart PNG stay 100% isolated
    const tinyPng = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    for (let i = 0; i < batchCases.length; i += 1) {
      const pdfBytes = await generatePtAssessmentPdf(batchCases[i].form, {
        bodyChartBytes,
        renderUnicodeTextToPng: async () => tinyPng,
      });
      const loaded = await PDFDocument.load(pdfBytes);
      expect(loaded.getPageCount()).toBe(2);
      const fields = loaded.getForm().getFields();
      const getText = (prefix: string) =>
        (fields.find((f) => f instanceof PDFTextField && f.getName().startsWith(`${prefix}_`)) as PDFTextField | undefined)?.getText() ?? "";
      expect(getText("case_no")).toBe(specs[i].caseNo);
      expect(getText("ems_total")).toBe(specs[i].ems.split("/")[0]);
      expect(getText("bbs_total")).toBe(specs[i].bbs.split("/")[0]);
    }

    // Verify purgeCaseFromList completely removes closed cases leaving zero leftover cache
    let list: typeof batchCases = [...batchCases];
    let active: string | null = list[0].id;
    for (const item of batchCases) {
      const purged: { nextCases: typeof batchCases; nextActiveId: string | null } =
        purgeCaseFromList(list, item.id, active);
      list = purged.nextCases;
      active = purged.nextActiveId;
    }
    expect(list).toHaveLength(0);
    expect(active).toBeNull();
  });
});
