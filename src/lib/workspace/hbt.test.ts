import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { POST as exercisePlanPost } from "@/app/api/exercise-plan/route";
import { readLocalConfig } from "@/lib/config";
import { progressLabels, skillExampleLines } from "@/lib/docx/progress";
import type { EnvInput } from "@/lib/env/check";
import { planExerciseSheet } from "@/lib/workspace/exercise-plan";
import { emptyFacts } from "@/lib/workspace/facts";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { buildOrderedProgressLabels } from "@/lib/workspace/store";

describe("isHbtRefused detector & SKILL.md HBT refused exercise-skip workflow", () => {
  it("detects English and Cantonese HBT refusal phrases accurately", () => {
    expect(isHbtRefused("HBT refused")).toBe(true);
    expect(isHbtRefused("hbt refused")).toBe(true);
    expect(isHbtRefused("Refused HBT")).toBe(true);
    expect(isHbtRefused("Patient refused HBT; Fall prevention education")).toBe(true);
    expect(isHbtRefused("Pt refuse HBT today")).toBe(true);
    expect(isHbtRefused("declined HBT")).toBe(true);
    expect(isHbtRefused("HBT declined")).toBe(true);
    expect(isHbtRefused("HBT: refused")).toBe(true);
    expect(isHbtRefused("拒絕 HBT")).toBe(true);
    expect(isHbtRefused("病人拒絕HBT")).toBe(true);
    expect(isHbtRefused("長者話唔做 HBT")).toBe(true);
    expect(isHbtRefused("家屬表示唔要 HBT")).toBe(true);
    expect(isHbtRefused("婉拒HBT")).toBe(true);
    expect(isHbtRefused({ note: "長者精神好，但拒絕HBT" })).toBe(true);
    expect(isHbtRefused({ title: "TMH L 26000001S 陳大文 (HBT refused)" })).toBe(true);
    expect(isHbtRefused({ mx: "Fall prevention education; HBT refused" })).toBe(true);
    expect(
      isHbtRefused({
        fields: [
          { label: "Walking", content: "independent with stick" },
          { label: "Mx", content: "Carer education done; Refused HBT" },
        ],
      }),
    ).toBe(true);
  });

  it("does not false-positive on normal HBT sessions or unrelated refusals", () => {
    expect(isHbtRefused("")).toBe(false);
    expect(isHbtRefused("For HBT 6 sessions")).toBe(false);
    expect(isHbtRefused("HBT x 6 sessions")).toBe(false);
    expect(isHbtRefused("Agree HBT")).toBe(false);
    expect(isHbtRefused("Keen for HBT 4 sessions")).toBe(false);
    expect(isHbtRefused("Outdoor: refused walking; Mx: For HBT 6 sessions")).toBe(false);
    expect(isHbtRefused("Refused walking frame; agreed for HBT")).toBe(false);
    expect(
      isHbtRefused({
        note: "Outdoor refused attempt",
        fields: [
          { label: "Outdoor", content: "refused" },
          { label: "Mx", content: "For HBT 6 sessions; Strengthening ex taught" },
        ],
      }),
    ).toBe(false);
  });

  it("skips LLM calls and returns empty items in planExerciseSheet and /api/exercise-plan when HBT refused", async () => {
    let llmCalled = false;
    const env: EnvInput = {
      xaiApiKey: "test-key",
      xaiBaseUrl: "https://api.x.ai/v1",
      xaiModel: "grok-4.7",
    };

    const result = await planExerciseSheet({
      facts: emptyFacts("29.11.2026"),
      note: "Patient refused HBT",
      progressText: "Walking: independent with stick\nMx: HBT refused",
      exercises: ["直腿上舉", "踢腿(坐)"],
      blocks: [{ blockId: "b1", displayName: "踢腿(坐)", sourceTemplate: "knee.docx" }],
      env,
      fetchImpl: async () => {
        llmCalled = true;
        throw new Error("Should not call xAI when HBT refused");
      },
    });

    expect(llmCalled).toBe(false);
    expect(result).toEqual({
      offline: false,
      items: [],
      skippedReason: "hbt_refused",
    });

    const routeRes = await exercisePlanPost(
      new Request("http://127.0.0.1:3847/api/exercise-plan", {
        method: "POST",
        headers: {
          host: "127.0.0.1:3847",
          origin: "http://127.0.0.1:3847",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          facts: emptyFacts("29.11.2026"),
          note: "今日覆診，拒絕HBT",
          progressText: "Mx HBT refused",
        }),
      }),
    );
    expect(routeRes.status).toBe(200);
    const json = (await routeRes.json()) as { items: unknown[]; skippedReason?: string };
    expect(json).toEqual({
      items: [],
      skippedReason: "hbt_refused",
    });
  });

  it("keeps SKILL.md valid with the HBT refused rule marked and zero parser regressions", async () => {
    const skillPath = path.join(process.cwd(), "skills", "physio-writing", "SKILL.md");
    const markdown = await readFile(skillPath, "utf8");

    expect(markdown).toContain("HBT refused");
    expect(markdown).toContain("運動圖");

    const config = readLocalConfig(null);
    const parsedLabels = progressLabels(config, markdown);
    expect(parsedLabels.length).toBeGreaterThanOrEqual(15);
    expect(parsedLabels).toContain("Mx");
    expect(parsedLabels).toContain("MFAC");

    const ordered = buildOrderedProgressLabels(config, markdown);
    expect(ordered).toContain("Mx");
    expect(ordered).toContain("EMS");

    const examples = skillExampleLines(markdown);
    expect(examples.length).toBeGreaterThan(0);
    expect(examples).toContain("HBT refused");
  });
});
