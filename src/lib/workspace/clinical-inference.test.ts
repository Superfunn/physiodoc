import { describe, expect, it } from "vitest";
import PizZip from "pizzip";
import { countPendingFields } from "@/lib/batch/state";
import { formatCaseProgressText } from "@/lib/batch/bundle";
import { visibleText } from "@/lib/docx/ooxml";
import { buildProgressDocx } from "@/lib/docx/progress";
import { cleanDefaultDose } from "@/lib/exercise/media";
import {
  applyClinicalCommonSense,
  inferMfacFromMobility,
  isParentFieldCoveredBySubitems,
  isSubitemCoveredByParent,
  sanitizeChiefComplaintValue,
  sanitizeVagueTransferValue,
} from "@/lib/workspace/clinical-inference";
import { getPresetForField, toggleFieldOption } from "@/lib/workspace/progress-options";
import { draftProgress } from "@/lib/workspace/draft";
import { emptyFacts } from "@/lib/workspace/facts";
import {
  applyAutoEmsToDraftFields,
  calculateEmsTotal,
  inferEmsFromClinicalProfile,
  interpretEmsScore,
  suggestEmsFromFields,
} from "@/lib/workspace/ems";

describe("physiotherapy clinical common-sense inference & EMS 20-point scorer", () => {
  it("infers MFAC VI and populates Transfer & Bed mobility sub-items (keeping parent headers blank) for Charles's indoor quad walker case", () => {
    const fields = [
      { label: "C/O", content: "left foot swelling and pain" },
      { label: "ROM", content: "" },
      { label: "Power", content: "" },
      { label: "Bed mobility", content: "" },
      { label: "Turning", content: "" },
      { label: "Bridging", content: "" },
      { label: "Transfer", content: "" },
      { label: "Lying<> Sitting", content: "" },
      { label: "Bed<> Chair", content: "" },
      { label: "Sitting<>Standing", content: "sit to stand as usual" },
      { label: "Sitting balance", content: "" },
      { label: "Standing balance", content: "poor" },
      { label: "Walking", content: "" },
      { label: "Indoor", content: "indoor walking with quad" },
      { label: "Outdoor", content: "WC" },
      { label: "MFAC", content: "" },
      { label: "EMS", content: "" },
      { label: "Mx", content: "" },
      { label: "Walking aids suggestion", content: "borrow quad" },
    ];

    const resolved = applyClinicalCommonSense(fields);
    const map = new Map(resolved.map((f) => [f.label, f.content]));

    expect(map.get("MFAC")).toBe("VI");
    expect(map.get("Bed mobility")).toBe("");
    expect(map.get("Turning")).toBe("independent");
    expect(map.get("Bridging")).toBe("independent");
    expect(map.get("Transfer")).toBe("");
    expect(map.get("Lying<> Sitting")).toBe("independent");
    expect(map.get("Bed<> Chair")).toBe("independent");
    expect(map.get("Sitting<>Standing")).toBe("sit to stand as usual");
  });

  it("distinguishes MFAC VII, V, IV, III, Sitter, and Lyer accurately and never overwrites explicit clinician entries", () => {
    expect(
      inferMfacFromMobility([
        { label: "Indoor", content: "independent with stick" },
        { label: "Outdoor", content: "independent with stick" },
      ]),
    ).toBe("VII");

    expect(
      inferMfacFromMobility([
        { label: "Indoor", content: "SBA with quad" },
        { label: "Outdoor", content: "WC" },
      ]),
    ).toBe("V");

    expect(
      inferMfacFromMobility([
        { label: "Indoor", content: "1 mild A with frame" },
        { label: "Outdoor", content: "WC" },
      ]),
    ).toBe("IV");

    expect(
      inferMfacFromMobility([
        { label: "Indoor", content: "1 mod A with frame" },
      ]),
    ).toBe("III");

    expect(
      inferMfacFromMobility([
        { label: "Indoor", content: "non-walker" },
        { label: "Sitting balance", content: "sat" },
      ]),
    ).toBe("Sitter");

    expect(
      inferMfacFromMobility([
        { label: "Bed mobility", content: "bedbound" },
      ]),
    ).toBe("Lyer");

    // Never overwrite clinician's explicit assessment
    const explicit = applyClinicalCommonSense([
      { label: "Bed mobility", content: "1 mild A" },
      { label: "Transfer", content: "SBA" },
      { label: "Indoor", content: "indoor walking with quad" },
      { label: "MFAC", content: "V" },
    ]);
    expect(explicit.find((f) => f.label === "MFAC")?.content).toBe("V");
    expect(explicit.find((f) => f.label === "Transfer")?.content).toBe("SBA");
    expect(explicit.find((f) => f.label === "Bed mobility")?.content).toBe("1 mild A");
  });

  it("calculates 7-item EMS (/20) and pre-suggests all 7 items from Progress fields", () => {
    const suggested = suggestEmsFromFields([
      { label: "Bed mobility", content: "independent" },
      { label: "Sitting<>Standing", content: "sit to stand as usual" },
      { label: "Standing balance", content: "poor" },
      { label: "Indoor", content: "indoor walking with quad" },
    ]);

    expect(suggested).toEqual({
      lyingToSitting: 2,
      sittingToLying: 2,
      sittingToStanding: 2,
      standing: 1,
      gait: 2,
      timedWalk: 2,
      functionalReach: 0,
    });

    const full = calculateEmsTotal({
      ...suggested,
      timedWalk: 2,
      functionalReach: 2,
    });
    expect(full).toEqual({
      total: 13,
      answeredCount: 7,
      isComplete: true,
      formatted: "13/20",
    });
    expect(interpretEmsScore(16)).toContain("14–20");
    expect(interpretEmsScore(13)).toContain("10–13");
    expect(interpretEmsScore(8)).toContain("0–9");
    expect(
      cleanDefaultDose("平衡訓練(站)手扶穩固物，後放椅子，左脚行前半步至一步，後踭貼着右脚脚尖，維持30秒 x 各3次"),
    ).toBe("維持30秒 x 各3次");

    // Split Standing balance (Static) + (Dynamic) clinical mapping to EMS item 4 (0–3)
    expect(
      suggestEmsFromFields([
        { label: "Standing balance (Static)", content: "good" },
        { label: "Standing balance (Dynamic)", content: "good" },
      ]).standing,
    ).toBe(3);

    expect(
      suggestEmsFromFields([
        { label: "Standing balance (Static)", content: "good" },
        { label: "Standing balance (Dynamic)", content: "fair" },
      ]).standing,
    ).toBe(2);

    expect(
      suggestEmsFromFields([
        { label: "Standing balance (Static)", content: "fair" },
        { label: "Standing balance (Dynamic)", content: "poor" },
      ]).standing,
    ).toBe(1);
  });

  it("sanitizes vague Transfer / Bed<>Chair / Sit<>Stand / Toilet / Bed mobility adjectives to [待確認] while preserving valid assistance grades", () => {
    for (const vague of [
      "difficult",
      "with difficulty",
      "very difficult",
      "poor",
      "hard",
      "fair",
      "weak",
      "slow",
      "need help",
      "needs some help",
      "not easy",
      "轉移困難",
      "需協助",
    ]) {
      const out = applyClinicalCommonSense([{ label: "Transfer", content: vague }]);
      expect(out[0]?.content).toBe("[待確認: Transfer 協助人數及程度]");
    }

    const subFields = applyClinicalCommonSense([
      { label: "Bed<> Chair", content: "difficult" },
      { label: "Sitting<>Standing", content: "with difficulty" },
      { label: "Toilet", content: "poor" },
      { label: "Bed mobility", content: "need help" },
    ]);
    expect(subFields.map((f) => [f.label, f.content])).toEqual([
      ["Bed<> Chair", "[待確認: 協助人數及程度]"],
      ["Sitting<>Standing", "[待確認: 協助人數及程度]"],
      ["Toilet", "[待確認: 協助人數及程度]"],
      ["Bed mobility", "[待確認: 協助人數及程度]"],
    ]);

    // Does NOT falsely infer Bed mobility or Transfer as independent when a sub-field or Transfer is pending confirmation
    const withPendingTransfer = applyClinicalCommonSense([
      { label: "Bed mobility", content: "" },
      { label: "Transfer", content: "difficult" },
    ]);
    expect(withPendingTransfer.find((f) => f.label === "Transfer")?.content).toBe(
      "[待確認: Transfer 協助人數及程度]",
    );
    expect(withPendingTransfer.find((f) => f.label === "Bed mobility")?.content).toBe("");

    // Valid clinical assistance levels and independent variants are 100% preserved
    const validGrades = [
      "independent",
      "indep",
      "independent with frame",
      "modified independent with quad",
      "supervision",
      "SBA",
      "CGA",
      "1 min A",
      "1 mild A",
      "1 mild A with frame",
      "1 mod A",
      "1 mod A with frame",
      "1 max A",
      "2 mod A",
      "2 max A",
      "dependent with hoist",
      "dependent with lifter",
    ];
    for (const valid of validGrades) {
      expect(sanitizeVagueTransferValue("Transfer", valid)).toBe(valid);
      const preserved = applyClinicalCommonSense([{ label: "Transfer", content: valid }]);
      expect(preserved[0]?.content).toBe(valid);
    }

    // Balance / C/O fields still keep adjectives like "poor" or "fair" untouched
    const balanceCheck = applyClinicalCommonSense([
      { label: "Standing balance (Static)", content: "poor" },
      { label: "Sitting balance (Dynamic)", content: "fair" },
    ]);
    expect(balanceCheck[0]?.content).toBe("poor");
    expect(balanceCheck[1]?.content).toBe("fair");
  });

  it("unpacks Bed mobility and Transfer shorthand into sub-items by default (~90% rule) while still allowing manual parent-field override (~10% rule) on export", () => {
    // 1. Default ~90% case: AI/draft puts "independent" into Bed mobility & Transfer -> unpack into sub-items & keep parents blank
    const unpackedIndependent = applyClinicalCommonSense([
      { label: "Bed mobility", content: "independent" },
      { label: "Turning", content: "" },
      { label: "Bridging", content: "" },
      { label: "Transfer", content: "independent" },
      { label: "Lying<> Sitting", content: "" },
      { label: "Bed<> Chair", content: "" },
      { label: "Sitting<>Standing", content: "" },
    ]);
    expect(unpackedIndependent.map((f) => [f.label, f.content])).toEqual([
      ["Bed mobility", ""],
      ["Turning", "independent"],
      ["Bridging", "independent"],
      ["Transfer", ""],
      ["Lying<> Sitting", "independent"],
      ["Bed<> Chair", "independent"],
      ["Sitting<>Standing", "independent"],
    ]);
    expect(isParentFieldCoveredBySubitems("Bed mobility", unpackedIndependent)).toBe(true);
    expect(isParentFieldCoveredBySubitems("Transfer", unpackedIndependent)).toBe(true);
    expect(countPendingFields(unpackedIndependent.map((f) => ({ ...f, evidenceSnippet: "" })))).toBe(0);

    const unpackedDocx = buildProgressDocx({
      date: "30.11.2026",
      fields: unpackedIndependent,
    });
    const unpackedDocxText = visibleText(new PizZip(unpackedDocx).file("word/document.xml")?.asText() ?? "");
    expect(unpackedDocxText).toContain("Bed mobility:");
    expect(unpackedDocxText).toContain("Turning: independent");
    expect(unpackedDocxText).toContain("Bridging: independent");
    expect(unpackedDocxText).toContain("Transfer:");
    expect(unpackedDocxText).toContain("Lying<> Sitting: independent");
    expect(unpackedDocxText).toContain("Bed<> Chair: independent");
    expect(unpackedDocxText).toContain("Sitting<>Standing: independent");
    expect(unpackedDocxText).not.toContain("Bed mobility: independent");
    expect(unpackedDocxText).not.toContain("Transfer: independent");

    // 2. Non-independent shorthand & partial override: preserves specific sub-item (e.g. STS: SBA) and unpacks parent grade to remaining sub-items
    const unpackedMixed = applyClinicalCommonSense([
      { label: "Bed mobility", content: "1 mod A" },
      { label: "Turning", content: "1 mild A" },
      { label: "Bridging", content: "" },
      { label: "Transfer", content: "1 mild A" },
      { label: "Lying<> Sitting", content: "" },
      { label: "Bed<> Chair", content: "" },
      { label: "Sitting<>Standing", content: "SBA" },
    ]);
    expect(unpackedMixed.map((f) => [f.label, f.content])).toEqual([
      ["Bed mobility", ""],
      ["Turning", "1 mild A"],
      ["Bridging", "1 mod A"],
      ["Transfer", ""],
      ["Lying<> Sitting", "1 mild A"],
      ["Bed<> Chair", "1 mild A"],
      ["Sitting<>Standing", "SBA"],
    ]);

    // 3. ~10% manual clinician override in UI: when clinician manually fills parent Bed mobility or Transfer before export,
    //    export outputs ONLY the parent field and omits sub-items (mutual exclusion)
    const manualParentOverride = [
      { label: "Bed mobility", content: "independent" },
      { label: "Turning", content: "1 mild A" },
      { label: "Bridging", content: "independent" },
      { label: "Transfer", content: "1 mod A with frame" },
      { label: "Lying<> Sitting", content: "independent" },
      { label: "Bed<> Chair", content: "independent" },
      { label: "Sitting<>Standing", content: "SBA" },
    ];
    expect(isSubitemCoveredByParent("Turning", manualParentOverride)).toBe(true);
    expect(isSubitemCoveredByParent("Bridging", manualParentOverride)).toBe(true);
    expect(isSubitemCoveredByParent("Lying<> Sitting", manualParentOverride)).toBe(true);
    expect(isSubitemCoveredByParent("Bed<> Chair", manualParentOverride)).toBe(true);
    expect(isSubitemCoveredByParent("Sitting<>Standing", manualParentOverride)).toBe(true);
    expect(countPendingFields(manualParentOverride.map((f) => ({ ...f, evidenceSnippet: "" })))).toBe(0);

    const directDocx = buildProgressDocx({
      date: "30.11.2026",
      fields: manualParentOverride,
    });
    const directDocxText = visibleText(new PizZip(directDocx).file("word/document.xml")?.asText() ?? "");
    expect(directDocxText).toContain("Bed mobility: independent");
    expect(directDocxText).not.toContain("Turning");
    expect(directDocxText).not.toContain("Bridging");
    expect(directDocxText).toContain("Transfer: 1 mod A with frame");
    expect(directDocxText).not.toContain("Lying<> Sitting");
    expect(directDocxText).not.toContain("Bed<> Chair");
    expect(directDocxText).not.toContain("Sitting<>Standing");

    const directPlain = formatCaseProgressText({
      facts: { ...emptyFacts("30.11.2026"), name: "陳大文", caseNumber: "26001S" },
      fields: manualParentOverride.map((f) => ({ ...f, evidenceSnippet: "" })),
    });
    expect(directPlain).toContain("Bed mobility: independent");
    expect(directPlain).not.toContain("Turning");
    expect(directPlain).not.toContain("Bridging");
    expect(directPlain).toContain("Transfer: 1 mod A with frame");
    expect(directPlain).not.toContain("Lying<> Sitting");
    expect(directPlain).not.toContain("Sitting<>Standing");

    // 4. Walking inference with sub-items present populates sub-items and leaves parent headers blank
    const fromWalkingWithSubs = applyClinicalCommonSense([
      { label: "Bed mobility", content: "" },
      { label: "Turning", content: "" },
      { label: "Bridging", content: "" },
      { label: "Transfer", content: "" },
      { label: "Lying<> Sitting", content: "" },
      { label: "Bed<> Chair", content: "" },
      { label: "Sitting<>Standing", content: "" },
      { label: "Indoor", content: "independent with stick" },
    ]);
    expect(fromWalkingWithSubs.find((f) => f.label === "Bed mobility")?.content).toBe("");
    expect(fromWalkingWithSubs.find((f) => f.label === "Turning")?.content).toBe("independent");
    expect(fromWalkingWithSubs.find((f) => f.label === "Bridging")?.content).toBe("independent");
    expect(fromWalkingWithSubs.find((f) => f.label === "Transfer")?.content).toBe("");
    expect(fromWalkingWithSubs.find((f) => f.label === "Lying<> Sitting")?.content).toBe("independent");
    expect(fromWalkingWithSubs.find((f) => f.label === "Bed<> Chair")?.content).toBe("independent");
    expect(fromWalkingWithSubs.find((f) => f.label === "Sitting<>Standing")?.content).toBe("independent");

    const subitemsPlain = formatCaseProgressText({
      facts: { ...emptyFacts("30.11.2026"), name: "陳大文", caseNumber: "26001S" },
      fields: fromWalkingWithSubs.map((f) => ({ ...f, evidenceSnippet: "" })),
    });
    expect(subitemsPlain).toContain("Bed mobility:\nTurning: independent\nBridging: independent");
    expect(subitemsPlain).toContain("Transfer:\n  Lying<> Sitting: independent\n  Bed<> Chair: independent\n  Sitting<>Standing: independent");

    // 5. Completely blank Bed mobility + blank sub-items still outputs "Bed mobility:" + "Turning:" + "Bridging:"
    const allBlankBedDocx = buildProgressDocx({
      date: "30.11.2026",
      fields: [
        { label: "Bed mobility", content: "" },
        { label: "Turning", content: "" },
        { label: "Bridging", content: "" },
      ],
    });
    const allBlankBedText = visibleText(new PizZip(allBlankBedDocx).file("word/document.xml")?.asText() ?? "");
    expect(allBlankBedText).toContain("Bed mobility:");
    expect(allBlankBedText).toContain("Turning:");
    expect(allBlankBedText).toContain("Bridging:");
  });

  it("condenses multi-clause C/O to a single primary complaint (preferring LL weakness), routes pain scores to Pain, and configures C/O MC as single-select replace with LL weakness first", () => {
    // 1. C/O MC config is single-select (additive: false, mode: "replace") with "LL weakness" first
    const coPreset = getPresetForField("C/O");
    expect(coPreset.additive).toBe(false);
    expect(coPreset.mode).toBe("replace");
    expect(coPreset.options[0]).toBe("LL weakness");
    expect(coPreset.options).toEqual(
      expect.arrayContaining([
        "LL weakness",
        "generalized weakness",
        "poor balance",
        "LBP",
        "knee pain",
        "shoulder pain",
        "neck pain",
        "nil",
      ]),
    );

    // Single-select toggle replaces instead of appending with semicolons
    const picked1 = toggleFieldOption("", "LL weakness", coPreset.additive);
    expect(picked1).toBe("LL weakness");
    const picked2 = toggleFieldOption(picked1, "LBP", coPreset.additive);
    expect(picked2).toBe("LBP");

    // 2. Deterministic sanitizer condenses multi-clause laundry list to "LL weakness" and preserves pain scores in Pain
    const rawMultiClause = "LL weakness; knee pain (Lt 6/10, Rt 3/10); worried about fall at home";
    expect(sanitizeChiefComplaintValue(rawMultiClause)).toEqual({
      primaryComplaint: "LL weakness",
      extractedPain: "knee pain (Lt 6/10, Rt 3/10)",
    });

    // When Pain field exists and is empty, displaced pain info fills Pain
    const withEmptyPain = applyClinicalCommonSense([
      { label: "C/O", content: rawMultiClause, evidenceSnippet: "雙腳無力，左膝痛6分右膝3分" },
      { label: "Pain", content: "" },
      { label: "ROM", content: "full" },
    ]);
    expect(withEmptyPain.find((f) => f.label === "C/O")?.content).toBe("LL weakness");
    expect(withEmptyPain.find((f) => f.label === "Pain")?.content).toBe("knee pain (Lt 6/10, Rt 3/10)");

    // When Pain field was not in the initial array, displaced pain info is preserved in a new Pain field right after C/O
    const withoutPainField = applyClinicalCommonSense([
      { label: "C/O", content: rawMultiClause },
      { label: "ROM", content: "full" },
    ]);
    expect(withoutPainField.find((f) => f.label === "C/O")?.content).toBe("LL weakness");
    expect(withoutPainField.find((f) => f.label === "Pain")?.content).toBe("knee pain (Lt 6/10, Rt 3/10)");

    // Single primary pain complaint with inline/parenthetical VAS strips score from C/O into Pain
    const singlePainWithScore = applyClinicalCommonSense([
      { label: "C/O", content: "Rt knee pain (VAS 6/10); worried about stairs" },
      { label: "Pain", content: "" },
    ]);
    expect(singlePainWithScore.find((f) => f.label === "C/O")?.content).toBe("Rt knee pain");
    expect(singlePainWithScore.find((f) => f.label === "Pain")?.content).toBe("Rt knee pain (VAS 6/10)");

    // 3. Whenever LL weakness is present with connectors/modifiers ("and", "&", "+", "with", "on walking"), condense cleanly to "LL weakness"
    expect(sanitizeChiefComplaintValue("LL weakness and poor balance").primaryComplaint).toBe("LL weakness");
    expect(sanitizeChiefComplaintValue("poor balance & lower limb weakness").primaryComplaint).toBe("LL weakness");
    expect(sanitizeChiefComplaintValue("LL weakness + unsteady gait").primaryComplaint).toBe("LL weakness");
    expect(sanitizeChiefComplaintValue("mild bilateral LL weakness with fatigue on walking").primaryComplaint).toBe("LL weakness");
    expect(sanitizeChiefComplaintValue("Rt LL weakness").primaryComplaint).toBe("Rt LL weakness");
  });

  it("enforces Standing balance = poor whenever patient walks with a frame or rollator", () => {
    const withRollator = applyClinicalCommonSense([
      { label: "Indoor", content: "independent with rollator" },
      { label: "Standing balance (Static)", content: "fair" },
      { label: "Standing balance (Dynamic)", content: "" },
    ]);
    expect(withRollator.find((f) => f.label === "Standing balance (Static)")?.content).toBe("poor");
    expect(withRollator.find((f) => f.label === "Standing balance (Dynamic)")?.content).toBe("poor");

    const withFrame = applyClinicalCommonSense([
      { label: "Walking", content: "1 mild A with walking frame" },
      { label: "Standing balance (Static)", content: "" },
      { label: "Standing balance (Dynamic)", content: "sat" },
    ]);
    expect(withFrame.find((f) => f.label === "Standing balance (Static)")?.content).toBe("poor");
    expect(withFrame.find((f) => f.label === "Standing balance (Dynamic)")?.content).toBe("poor");

    // Walking with stick does NOT force Standing balance to poor
    const withStick = applyClinicalCommonSense([
      { label: "Indoor", content: "independent with stick" },
      { label: "Standing balance (Static)", content: "fair" },
      { label: "Standing balance (Dynamic)", content: "fair" },
    ]);
    expect(withStick.find((f) => f.label === "Standing balance (Static)")?.content).toBe("fair");
    expect(withStick.find((f) => f.label === "Standing balance (Dynamic)")?.content).toBe("fair");

    // Walking is a topic header when Indoor/Outdoor exist: no MC options, and direct Walking text unpacks to Indoor
    expect(getPresetForField("Walking").options).toEqual([]);
    expect(getPresetForField("Indoor").options).toContain("independent with stick");
    const unpackedWalking = applyClinicalCommonSense([
      { label: "Walking", content: "independent with stick" },
      { label: "Indoor", content: "" },
      { label: "Outdoor", content: "WC" },
    ]);
    expect(unpackedWalking.find((f) => f.label === "Walking")?.content).toBe("");
    expect(unpackedWalking.find((f) => f.label === "Indoor")?.content).toBe("independent with stick");
    expect(unpackedWalking.find((f) => f.label === "Outdoor")?.content).toBe("WC");
  });

  it("syncs Outdoor independent walking to Indoor, scores all EMS mobility tiers accurately, and overrides AI low-EMS hallucinations", async () => {
    // 1. Unaided outdoor walker ("病人識得自己行出街") without weakness -> 20/20; with LL weakness -> 18/20
    const unaidedOutdoorHealthy = applyAutoEmsToDraftFields(
      applyClinicalCommonSense([
        { label: "Indoor", content: "" },
        { label: "Outdoor", content: "independent without aid" },
        { label: "MFAC", content: "" },
        { label: "EMS", content: "" },
      ]),
    );
    expect(unaidedOutdoorHealthy.find((f) => f.label === "Indoor")?.content).toBe("independent without aid");
    expect(unaidedOutdoorHealthy.find((f) => f.label === "MFAC")?.content).toBe("VII");
    expect(unaidedOutdoorHealthy.find((f) => f.label === "EMS")?.content).toBe("20/20");

    const unaidedOutdoorWeakness = applyAutoEmsToDraftFields(
      applyClinicalCommonSense([
        { label: "C/O", content: "LL weakness" },
        { label: "Turning", content: "" },
        { label: "Bridging", content: "" },
        { label: "Lying<> Sitting", content: "" },
        { label: "Bed<> Chair", content: "" },
        { label: "Sitting<>Standing", content: "" },
        { label: "Indoor", content: "" },
        { label: "Outdoor", content: "independent without aid" },
        { label: "MFAC", content: "" },
        { label: "EMS", content: "11/20" },
      ]),
    );
    expect(unaidedOutdoorWeakness.find((f) => f.label === "Indoor")?.content).toBe("independent without aid");
    expect(unaidedOutdoorWeakness.find((f) => f.label === "EMS")?.content).toBe("18/20");

    // 2. Stick outdoor walker -> 17–18/20, and Outdoor stick syncs to Indoor stick
    const stickOutdoor = applyAutoEmsToDraftFields(
      applyClinicalCommonSense([
        { label: "C/O", content: "LL weakness" },
        { label: "Indoor", content: "" },
        { label: "Outdoor", content: "independent with stick" },
        { label: "EMS", content: "" },
      ]),
    );
    expect(stickOutdoor.find((f) => f.label === "Indoor")?.content).toBe("independent with stick");
    expect(stickOutdoor.find((f) => f.label === "EMS")?.content).toBe("18/20");

    // 3. Indoor stick (15/20), Indoor quad (14/20), Indoor frame (11/20), SBA (8/20), 1 mild A (4/20), bedbound (0/20)
    const scoreFor = (fields: Array<{ label: string; content: string }>, note?: string) =>
      calculateEmsTotal(inferEmsFromClinicalProfile(applyClinicalCommonSense(fields), { note }).breakdown).total;

    expect(
      scoreFor([
        { label: "Indoor", content: "independent with stick" },
        { label: "Outdoor", content: "WC" },
      ]),
    ).toBe(15);

    expect(
      scoreFor([
        { label: "Indoor", content: "independent with quad" },
        { label: "Outdoor", content: "WC" },
      ]),
    ).toBe(14);

    expect(
      scoreFor([
        { label: "Indoor", content: "independent with frame" },
        { label: "Standing balance (Static)", content: "" },
        { label: "Standing balance (Dynamic)", content: "" },
      ]),
    ).toBe(11);

    expect(
      scoreFor([
        { label: "Indoor", content: "SBA with quad" },
      ]),
    ).toBe(8);

    expect(
      scoreFor([
        { label: "Indoor", content: "1 mild A with frame" },
      ]),
    ).toBe(4);

    expect(
      scoreFor([
        { label: "Bed mobility", content: "bedbound" },
      ]),
    ).toBe(0);

    // 4. Explicit measurements in consult note mark items as "direct" and override tier defaults; explicit EMS in note is respected
    const withNoteMeasurements = inferEmsFromClinicalProfile(
      applyClinicalCommonSense([{ label: "Indoor", content: "independent with quad" }]),
      { note: "室內四腳叉行得穩，6m walk 13s，FR 22cm，STS <3s" },
    );
    expect(withNoteMeasurements.breakdown.sittingToStanding).toBe(3);
    expect(withNoteMeasurements.sources.sittingToStanding).toBe("direct");
    expect(withNoteMeasurements.breakdown.timedWalk).toBe(3);
    expect(withNoteMeasurements.sources.timedWalk).toBe("direct");
    expect(withNoteMeasurements.breakdown.functionalReach).toBe(4);
    expect(withNoteMeasurements.sources.functionalReach).toBe("direct");

    const withExplicitNoteEms = applyAutoEmsToDraftFields(
      applyClinicalCommonSense([
        { label: "Indoor", content: "independent with stick" },
        { label: "EMS", content: "12/20" },
      ]),
      "今日覆診室內用拐杖行，EMS: 16/20",
    );
    expect(withExplicitNoteEms.find((f) => f.label === "EMS")?.content).toBe("16/20");

    // 5. Full draftProgress pipeline: even if LLM hallucinates Standing balance: poor & EMS: 11/20 for "病人腳軟無力，識得自己行出街",
    //    draftProgress strips ungrounded poor balance, syncs Indoor, and outputs EMS 18/20!
    const drafted = await draftProgress({
      facts: emptyFacts("12.12.2026"),
      note: "病人腳軟無力，平日識得自己行出街買餸，For HBT 6 sessions",
      labels: [
        "C/O",
        "Turning",
        "Bridging",
        "Lying<> Sitting",
        "Bed<> Chair",
        "Sitting<>Standing",
        "Standing balance (Static)",
        "Standing balance (Dynamic)",
        "Indoor",
        "Outdoor",
        "MFAC",
        "EMS",
        "Mx",
      ],
      env: {
        xaiApiKey: "test-key",
        xaiBaseUrl: "https://api.x.ai/v1",
        xaiModel: "grok-4.7",
      },
      fetchImpl: async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    { label: "C/O", content: "LL weakness", evidenceSnippet: "腳軟無力", suggestedOptions: [] },
                    { label: "Standing balance (Static)", content: "poor", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "Standing balance (Dynamic)", content: "poor", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "Indoor", content: "", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "Outdoor", content: "independent without aid", evidenceSnippet: "識得自己行出街", suggestedOptions: [] },
                    { label: "EMS", content: "11/20", evidenceSnippet: "", suggestedOptions: ["11/20", "10/20"] },
                    { label: "Mx", content: "For HBT 6 sessions", evidenceSnippet: "For HBT 6 sessions", suggestedOptions: [] },
                  ],
                }),
              },
            },
          ],
        }),
    });

    expect(drafted.offline).toBe(false);
    if (!drafted.offline) {
      const byLabel = new Map(drafted.fields.map((f) => [f.label, f.content]));
      expect(byLabel.get("Indoor")).toBe("independent without aid");
      expect(byLabel.get("Outdoor")).toBe("independent without aid");
      expect(byLabel.get("Standing balance (Static)")).toBe("");
      expect(byLabel.get("Standing balance (Dynamic)")).toBe("");
      expect(byLabel.get("MFAC")).toBe("VII");
      expect(byLabel.get("EMS")).toBe("18/20");
    }
  });
});
