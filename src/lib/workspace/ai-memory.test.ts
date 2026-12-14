import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSettingsImport, serializeSettingsExport } from "@/lib/browser/crypto";
import { defaultBrowserSettings } from "@/lib/browser/settings";
import {
  addAiMemoryExample,
  addAiMemoryRules,
  computeFeedbackDiff,
  emptyAiMemoryStore,
  extractSkillRulesForPrompt,
  mergeAiMemoryStores,
  retrieveMemoryExamplesForExercise,
  sanitizeMemoryText,
} from "@/lib/workspace/ai-memory";
import { draftProgress } from "@/lib/workspace/draft";
import { planExerciseSheet } from "@/lib/workspace/exercise-plan";
import {
  analyzePatientExerciseSafety,
  applyExerciseCapabilityGuard,
  filterCandidateBlocksForSafety,
} from "@/lib/workspace/exercise-safety";
import {
  migrateLegacyBalanceFields,
  splitCombinedBalanceValue,
  templateMismatch,
} from "@/lib/workspace/editor-helpers";
import { emptyFacts } from "@/lib/workspace/facts";
import { extractFeedbackRulesWithAi } from "@/lib/workspace/feedback-learn";

describe("AI writing & exercise memory", () => {
  it("scrubs PII (name, case number, HKID, phone, title) from memory rules and examples", () => {
    const raw = "陳大文 (26001234S) 電話 91234567 住旺角彌敦道100號，陳婆婆中風後企唔穩，唔好派半蹲";
    const scrubbed = sanitizeMemoryText(raw, {
      name: "陳大文",
      caseNumber: "26001234S",
      address: "旺角彌敦道100號",
    });
    expect(scrubbed).not.toContain("陳大文");
    expect(scrubbed).not.toContain("26001234S");
    expect(scrubbed).not.toContain("91234567");
    expect(scrubbed).not.toContain("彌敦道");
    expect(scrubbed).not.toContain("陳婆婆");
    expect(scrubbed).toContain("半蹲");
  });

  it("computes accurate diff for both Progress fields and Exercise items", () => {
    const diff = computeFeedbackDiff({
      baselineFields: [
        { label: "C/O", content: "LL weakness and poor balance", evidenceSnippet: "" },
        { label: "MFAC", content: "V", evidenceSnippet: "" },
      ],
      currentFields: [
        { label: "C/O", content: "LL weakness", evidenceSnippet: "" },
        { label: "MFAC", content: "IV", evidenceSnippet: "" },
      ],
      baselineExercises: [
        { name: "半蹲/四頭肌強化(站)", dose: "10次", blockId: "b_squat" },
        { name: "踢腿(坐)", dose: "左右各10次", blockId: "b_kick" },
      ],
      currentExercises: [
        { name: "踢腿(坐)", dose: "左右各8次", blockId: "b_kick" },
        { name: "提腿(仰卧)", dose: "左右各8次", blockId: "b_supine" },
      ],
    });

    expect(diff.progressChanges).toHaveLength(2);
    expect(diff.exerciseChanges.removed.map((i) => i.name)).toEqual(["半蹲/四頭肌強化(站)"]);
    expect(diff.exerciseChanges.added.map((i) => i.name)).toEqual(["提腿(仰卧)"]);
    expect(diff.exerciseChanges.modified).toHaveLength(1);
    expect(diff.totalChangeCount).toBe(5);
  });

  it("merges multi-PC memory stores without duplicates and round-trips through settings export", async () => {
    const homeStore = addAiMemoryRules(emptyAiMemoryStore(), [
      { scope: "exercise", category: "中風 / Stroke", rule: "中風偏癱企唔穩優先派仰臥與坐位動作" },
    ]);
    const officeStore = addAiMemoryRules(emptyAiMemoryStore(), [
      { scope: "exercise", category: "中風 / Stroke", rule: "中風偏癱企唔穩優先派仰臥與坐位動作" },
      { scope: "progress", category: "Mx", rule: "未提 HBT 堂數不可估堂數" },
    ]);
    const merged = mergeAiMemoryStores(homeStore, officeStore);
    expect(merged.rules).toHaveLength(2);

    const envelope = await serializeSettingsExport({
      settings: defaultBrowserSettings(),
      includeSecrets: false,
      aiMemory: merged,
    });
    const imported = await parseSettingsImport(JSON.stringify(envelope));
    expect(imported.data.aiMemory?.rules).toHaveLength(2);
  });

  it("extracts distilled historical rules from SKILL.md for both Progress and Exercise", () => {
    const skillPath = path.join(process.cwd(), "skills", "physio-writing", "SKILL.md");
    const md = readFileSync(skillPath, "utf8");
    const extracted = extractSkillRulesForPrompt(md);
    expect(extracted.progressRules.length).toBeGreaterThanOrEqual(5);
    expect(extracted.exerciseRules.length).toBeGreaterThanOrEqual(4);
    expect(extracted.exerciseRules.some((r) => r.includes("中風"))).toBe(true);
  });
});

describe("Exercise capability & stroke safety guard", () => {
  const catalogBlocks = [
    { blockId: "b_supine", displayName: "提腿(仰卧)", sourceTemplate: "Bed.docx" },
    { blockId: "b_kick", displayName: "踢腿(坐)", sourceTemplate: "Weak.docx" },
    { blockId: "b_sts", displayName: "坐 <> 站", sourceTemplate: "Weak.docx" },
    { blockId: "b_sts_frame", displayName: "坐 <> 站 (助行架借力)", sourceTemplate: "Weak.docx" },
    { blockId: "b_squat", displayName: "半蹲/四頭肌強化(站)", sourceTemplate: "Fit.docx" },
    { blockId: "b_heel", displayName: "腳尖站立(站)", sourceTemplate: "Fit.docx" },
    { blockId: "b_bal", displayName: "合腳平衡", sourceTemplate: "Fit.docx" },
  ];

  it("blocks standing and seated exercises for bedbound MFAC Lyer patients", () => {
    const profile = analyzePatientExerciseSafety({
      diagnosis: "Old CVA",
      progressText: "MFAC: Lyer\nBed mobility: dependent\nOutdoor: WC",
    });
    expect(profile.tier).toBe("bedbound");
    const guarded = applyExerciseCapabilityGuard(
      [
        { name: "提腿(仰卧)", dose: "左右各8次", blockId: "b_supine" },
        { name: "踢腿(坐)", dose: "左右各8次", blockId: "b_kick" },
        { name: "半蹲/四頭肌強化(站)", dose: "10次", blockId: "b_squat" },
      ],
      profile,
      catalogBlocks,
    );
    expect(guarded.map((i) => i.name)).toEqual(["提腿(仰卧)"]);
  });

  it("blocks high-demand standing exercises and upgrades STS to frame-assisted for weak stroke patients", () => {
    const profile = analyzePatientExerciseSafety({
      diagnosis: "Lt hemiplegia post stroke",
      progressText:
        "Power: LL 2/5\nStanding balance (Static): poor\nStanding balance (Dynamic): poor\nIndoor: 1 mild A with frame\nMFAC: IV",
    });
    expect(profile.isStroke).toBe(true);
    expect(profile.tier).toBe("assisted_weak_walker");
    const guarded = applyExerciseCapabilityGuard(
      [
        { name: "踢腿(坐)", dose: "左右各8次", blockId: "b_kick" },
        { name: "坐 <> 站", dose: "8次", blockId: "b_sts" },
        { name: "半蹲/四頭肌強化(站)", dose: "10次", blockId: "b_squat" },
        { name: "腳尖站立(站)", dose: "10次", blockId: "b_heel" },
        { name: "合腳平衡", dose: "30秒", blockId: "b_bal" },
      ],
      profile,
      catalogBlocks,
    );
    expect(guarded.map((i) => i.name)).toEqual(["踢腿(坐)", "坐 <> 站 (助行架借力)"]);
  });

  it("preserves standing exercises for independent MFAC VII outdoor walkers", () => {
    const profile = analyzePatientExerciseSafety({
      diagnosis: "Mild deconditioning",
      progressText:
        "Standing balance (Static): fair\nStanding balance (Dynamic): fair\nIndoor: independent without aid\nOutdoor: independent with stick\nMFAC: VII",
    });
    expect(profile.tier).toBe("independent_walker");
    const guarded = applyExerciseCapabilityGuard(
      [
        { name: "踢腿(坐)", dose: "左右各10次", blockId: "b_kick" },
        { name: "半蹲/四頭肌強化(站)", dose: "10次", blockId: "b_squat" },
        { name: "腳尖站立(站)", dose: "10次", blockId: "b_heel" },
      ],
      profile,
      catalogBlocks,
    );
    expect(guarded).toHaveLength(3);
  });
});

describe("Prompt injection & feedback rule extraction", () => {
  it("injects memoryRules and skillRules into draftProgress and planExerciseSheet prompts", async () => {
    const capturedBodies: string[] = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      const bodyStr = String(init?.body ?? "");
      capturedBodies.push(bodyStr);
      const isExercise = bodyStr.includes("exercise_blocks");
      const content = isExercise
        ? JSON.stringify({
            items: [
              { blockId: "b_kick", dose: "左右各8次", laterality: "Bilateral" },
              { blockId: "b_squat", dose: "10次", laterality: "" },
            ],
          })
        : JSON.stringify({
            fields: [
              { label: "C/O", content: "LL weakness", evidenceSnippet: "腳無力", suggestedOptions: [] },
            ],
          });
      return new Response(
        JSON.stringify({ choices: [{ message: { content } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const facts = { ...emptyFacts("14.12.2026"), diagnosis: "Stroke" };
    await draftProgress({
      facts,
      note: "中風後腳無力，室內用助行架行",
      labels: ["C/O"],
      skillRules: ["SKILL測試規則：Premobid 優先寫 unaided outdoor walker"],
      memoryRules: ["[中風 / Stroke] 個人記憶規則：標示左右偏癱側"],
      env: { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" },
      fetchImpl: fakeFetch,
    });

    const exStore = addAiMemoryExample(emptyAiMemoryStore(), {
      scope: "exercise",
      tags: ["stroke", "frame"],
      consultSummary: "中風偏癱需助行架",
      exercisesCorrected: [{ name: "踢腿(坐)", dose: "左右各8次", laterality: "Bilateral" }],
      note: "弱中風唔派半蹲",
    });
    const exRes = await planExerciseSheet({
      facts,
      progressText: "Stroke, MFAC: IV, Indoor: 1 mild A with frame, Standing balance: poor",
      exercises: [],
      blocks: [
        { blockId: "b_kick", displayName: "踢腿(坐)", sourceTemplate: "Weak.docx" },
        { blockId: "b_squat", displayName: "半蹲/四頭肌強化(站)", sourceTemplate: "Fit.docx" },
      ],
      skillRules: ["中風分層原則"],
      memoryRules: ["[中風 / Stroke] 企唔穩禁用站立深蹲"],
      memoryExamples: retrieveMemoryExamplesForExercise(exStore, "Stroke frame", 2),
      env: { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" },
      fetchImpl: fakeFetch,
    });

    expect(capturedBodies[0]).toContain("SKILL測試規則");
    expect(capturedBodies[0]).toContain("個人記憶規則");
    expect(capturedBodies[1]).toContain("企唔穩禁用站立深蹲");
    expect(capturedBodies[1]).toContain("弱中風唔派半蹲");
    // Safety guard strips b_squat even though mock AI returned it for MFAC IV stroke!
    expect(exRes.offline).toBe(false);
    if (!exRes.offline) {
      expect(exRes.items.map((i) => i.name)).toEqual(["踢腿(坐)"]);
    }
  });

  it("extracts scrubbed feedback rules with AI while masking patient identity", async () => {
    let sentBody = "";
    const fakeFetch: typeof fetch = async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  proposedRules: [
                    {
                      scope: "exercise",
                      category: "中風 / Stroke",
                      rule: "中風偏癱且站立平衡差時，禁用半蹲(站)，改派坐位及仰臥強化動作。",
                      reason: "治療師刪除半蹲並改派坐位與仰臥動作",
                    },
                  ],
                  suggestedTags: ["stroke", "poor-balance"],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const facts = {
      ...emptyFacts("14.12.2026"),
      name: "張小明",
      caseNumber: "26008888S",
      address: "九龍測試邨1座",
      diagnosis: "Lt CVA",
    };
    const res = await extractFeedbackRulesWithAi({
      facts,
      note: "張小明 26008888S 中風偏癱企唔穩",
      diff: computeFeedbackDiff({
        baselineFields: [],
        currentFields: [],
        baselineExercises: [{ name: "半蹲/四頭肌強化(站)", dose: "10次" }],
        currentExercises: [{ name: "踢腿(坐)", dose: "左右各8次" }],
      }),
      currentFields: [{ label: "MFAC", content: "IV", evidenceSnippet: "" }],
      currentExercises: [{ name: "踢腿(坐)", dose: "左右各8次" }],
      clinicianComment: "張小明呢類中風個案唔好派站立深蹲",
      env: { xaiApiKey: "test-key", xaiBaseUrl: "https://api.x.ai/v1", xaiModel: "grok-4.7" },
      fetchImpl: fakeFetch,
    });

    expect(sentBody).not.toContain("張小明");
    expect(sentBody).not.toContain("26008888S");
    expect(sentBody).not.toContain("九龍測試邨");
    expect(res.offline).toBe(false);
    expect(res.proposedRules).toHaveLength(1);
    expect(res.proposedRules[0]?.scope).toBe("exercise");
  });
});

describe("Safety pre-filtering & extracted workspace editor helpers", () => {
  it("pre-filters unsafe standing blocks out of AI candidates for bedbound and weak stroke cases", () => {
    const blocks = [
      { blockId: "b_supine", displayName: "提腿(仰卧)", sourceTemplate: "Bed.docx" },
      { blockId: "b_kick", displayName: "踢腿(坐)", sourceTemplate: "Weak.docx" },
      { blockId: "b_squat", displayName: "半蹲/四頭肌強化(站)", sourceTemplate: "Fit.docx" },
      { blockId: "b_heel", displayName: "腳尖站立(站)", sourceTemplate: "Fit.docx" },
    ];
    const bedProfile = analyzePatientExerciseSafety({ progressText: "MFAC: Lyer" });
    expect(filterCandidateBlocksForSafety(blocks, bedProfile).map((b) => b.blockId)).toEqual(["b_supine"]);

    const strokeWeak = analyzePatientExerciseSafety({
      diagnosis: "Stroke",
      progressText: "MFAC: IV\nStanding balance (Static): poor",
    });
    expect(filterCandidateBlocksForSafety(blocks, strokeWeak).map((b) => b.blockId)).toEqual([
      "b_supine",
      "b_kick",
    ]);
  });

  it("splits combined balance values, migrates legacy balance fields, and detects template mismatch", () => {
    expect(splitCombinedBalanceValue("fair(static); poor(dynamic)")).toEqual({
      staticVal: "fair",
      dynamicVal: "poor",
    });

    const migrated = migrateLegacyBalanceFields([
      { label: "Sitting balance", content: "sat(static); fair(dynamic)", evidenceSnippet: "坐穩" },
      { label: "Standing balance", content: "poor", evidenceSnippet: "" },
    ]);
    expect(migrated.map((f) => `${f.label}:${f.content}`)).toEqual([
      "Sitting balance (Static):sat",
      "Sitting balance (Dynamic):fair",
      "Standing balance (Static):poor",
      "Standing balance (Dynamic):",
    ]);

    expect(
      templateMismatch("左", "NWB", {
        fileName: "t.docx",
        exercises: [],
        side: "R",
        minWeightBearing: "FWB",
        minPosture: "Standing",
        contraindicationTags: [],
        detectedSideWords: [],
        detectedWeights: [],
        confirmed: true,
        warnings: [],
      }),
    ).toBe(true);
  });
});
