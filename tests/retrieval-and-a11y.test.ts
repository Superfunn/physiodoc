import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { PairedCase } from "@/lib/history/pair";
import {
  buildClinicalConceptVector,
  cosineWeightedScore,
  retrieveSimilarCases,
} from "@/lib/workspace/retrieve";

describe("Semantic concept vector caching & retrieval quality", () => {
  it("ranks stroke + weak frame cases ahead of unrelated outdoor walkers", () => {
    const cases: PairedCase[] = [
      {
        consult: "膝蓋退化，出街徒手行到，MFAC VII",
        progress: {
          "C/O": "LL weakness",
          Indoor: "independent without aid",
          Outdoor: "independent without aid",
          MFAC: "VII",
        },
        exercises: [],
      },
      {
        consult: "中風偏癱，企唔穩，室內用助行架需協助，MFAC IV",
        progress: {
          "C/O": "LL weakness",
          Indoor: "1 mild A with frame",
          "Standing balance": "poor",
          MFAC: "IV",
        },
        exercises: [],
      },
      {
        consult: "長期臥床，未能坐起，MFAC Lyer",
        progress: {
          "Bed mobility": "dependent",
          MFAC: "Lyer",
        },
        exercises: [],
      },
    ];

    const strokeRanked = retrieveSimilarCases(
      "Lt hemiplegia post stroke, poor standing balance, walking frame, MFAC IV",
      cases,
      2,
    );
    expect(strokeRanked[0]?.progress.MFAC).toBe("IV");

    const bedRanked = retrieveSimilarCases("Bedbound Lyer 長期臥床", cases, 2);
    expect(bedRanked[0]?.progress.MFAC).toBe("Lyer");
  });

  it("caches case vectors cleanly and runs sub-50ms over 1,200 cases", () => {
    const synthetic: PairedCase[] = Array.from({ length: 1200 }, (_, i) => ({
      consult:
        i % 3 === 0
          ? "中風偏癱 助行架 平衡差 MFAC IV"
          : i % 3 === 1
            ? "骨折 #NOF NWB 輪椅"
            : "退化 徒手出街 MFAC VII",
      progress: { MFAC: i % 3 === 0 ? "IV" : i % 3 === 1 ? "Sitter" : "VII" },
      exercises: [],
    }));

    // Warm cache + measure cached query
    retrieveSimilarCases("stroke frame poor balance", synthetic, 5);
    const start = performance.now();
    const res = retrieveSimilarCases("stroke frame poor balance", synthetic, 5);
    const elapsedMs = performance.now() - start;

    expect(res).toHaveLength(5);
    expect(res[0]?.progress.MFAC).toBe("IV");
    expect(elapsedMs).toBeLessThan(50);

    const v1 = buildClinicalConceptVector("stroke frame");
    const v2 = buildClinicalConceptVector("stroke frame");
    expect(cosineWeightedScore(v1, v2)).toBeGreaterThan(10);
  });
});

describe("Automated UI accessibility checks", () => {
  it("verifies DialogContent defines accessible Title and clean aria-describedby", () => {
    const dialogSrc = readFileSync(
      path.join(process.cwd(), "src", "components", "ui", "dialog.tsx"),
      "utf8",
    );
    expect(dialogSrc).toContain("DialogPrimitive.Title");
    expect(dialogSrc).toContain("DialogPrimitive.Description");
    expect(dialogSrc).toContain("aria-describedby");
  });

  it("verifies AiMemoryDialog exposes accessible tabs, icon labels, filter states, and live regions", () => {
    const src = readFileSync(
      path.join(process.cwd(), "src", "components", "workspace", "ai-memory-dialog.tsx"),
      "utf8",
    );
    expect(src).toContain('role="tablist"');
    expect(src).toContain('role="tab"');
    expect(src).toContain("aria-selected=");
    expect(src).toContain("aria-pressed=");
    expect(src).toContain('role="alert"');
    expect(src).toContain('role="status"');
    expect(src).toContain('aria-live="polite"');
    expect(src).toContain("aria-label=");
  });
});
