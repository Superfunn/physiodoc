import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkConsistency, type CaseFacts, type TemplateMeta } from "@/lib/consistency/check";

describe("checkConsistency", () => {
  it("flags NWB against a template that requires FWB, without inferring side from 左右", () => {
    const sample = loadSample("set-a");
    const conflicts = checkConsistency(sample.facts, sample.meta);
    expect(conflicts.map((conflict) => conflict.code)).toEqual(["weight", "posture"]);
    expect(sample.meta.exercises.join(" ")).toContain("左右各10次");
  });

  it("stays quiet when the confirmed meta matches and the template text says 左右", () => {
    const sample = loadSample("set-b");
    expect(checkConsistency(sample.facts, sample.meta)).toEqual([]);
  });

  it("flags only a strict side mismatch", () => {
    const left = checkConsistency(
      { side: "左", weightBearing: "未指定" },
      template({ side: "R", minWeightBearing: "未指定" }),
    );
    expect(left.map((conflict) => conflict.code)).toEqual(["side"]);

    const right = checkConsistency(
      { side: "右", weightBearing: "FWB" },
      template({ side: "L" }),
    );
    expect(right.map((conflict) => conflict.code)).toEqual(["side"]);

    const unspecified = checkConsistency(
      { side: "未指定", weightBearing: "PWB" },
      template({ side: "L", minWeightBearing: "TDWB" }),
    );
    expect(unspecified).toEqual([]);
  });
});

function template(overrides: Partial<TemplateMeta>): TemplateMeta {
  return {
    fileName: "example.docx",
    exercises: ["左右各10次"],
    side: "Any",
    minWeightBearing: "FWB",
    minPosture: "Sitting",
    contraindicationTags: [],
    ...overrides,
  };
}

function loadSample(name: string): { facts: CaseFacts; meta: TemplateMeta } {
  return JSON.parse(
    readFileSync(new URL(`../../../test-fixtures/${name}/consistency.json`, import.meta.url), "utf8"),
  ) as { facts: CaseFacts; meta: TemplateMeta };
}
