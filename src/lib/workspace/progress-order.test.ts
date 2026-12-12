import { describe, expect, it } from "vitest";
import { readLocalConfig } from "@/lib/config";
import { activeLabels, buildOrderedProgressLabels } from "@/lib/workspace/store";
import { getProgressFieldMeta, sortProgressFields, sortProgressLabels } from "@/lib/workspace/progress-order";

describe("Charles's canonical Progress clinical writing sequence", () => {
  it("outputs activeLabels in exact top-to-bottom clinical assessment order matching SKILL.md & progress.ts", async () => {
    const config = readLocalConfig(null);
    const labels = await activeLabels(config);

    // 1. Subjective / History at the very top, followed by C/O
    const idxLiving = labels.indexOf("居住情況");
    const idxPmhx = labels.indexOf("PMHx");
    const idxHpi = labels.indexOf("HPI");
    const idxPremobid = labels.indexOf("Premobid");
    const idxFall = labels.indexOf("近半年跌倒");
    const idxVital = labels.indexOf("Vital sign");
    const idxCo = labels.indexOf("C/O");

    expect(idxLiving).toBe(0);
    expect(idxLiving).toBeLessThan(idxPmhx);
    expect(idxPmhx).toBeLessThan(idxHpi);
    expect(idxHpi).toBeLessThan(idxPremobid);
    expect(idxPremobid).toBeLessThan(idxFall);
    expect(idxFall).toBeLessThan(idxVital);
    expect(idxVital).toBeLessThan(idxCo);

    // 2. Physical exam: ROM & Power together right after C/O
    const idxRom = labels.indexOf("ROM");
    const idxPower = labels.indexOf("Power");
    expect(idxRom).toBe(idxCo + 1);
    expect(idxPower).toBe(idxRom + 1);

    // 3. Bed mobility followed immediately by Turning & Bridging
    const idxBed = labels.indexOf("Bed mobility");
    const idxTurning = labels.indexOf("Turning");
    const idxBridging = labels.indexOf("Bridging");
    expect(idxBed).toBe(idxPower + 1);
    expect(idxTurning).toBe(idxBed + 1);
    expect(idxBridging).toBe(idxTurning + 1);

    // 4. Transfer followed immediately by Lying<> Sitting, Bed<> Chair, Sitting<>Standing
    const idxTransfer = labels.indexOf("Transfer");
    const idxLyingSit = labels.indexOf("Lying<> Sitting");
    const idxBedChair = labels.indexOf("Bed<> Chair");
    const idxSitStand = labels.indexOf("Sitting<>Standing");
    expect(idxTransfer).toBe(idxBridging + 1);
    expect(idxLyingSit).toBe(idxTransfer + 1);
    expect(idxBedChair).toBe(idxLyingSit + 1);
    expect(idxSitStand).toBe(idxBedChair + 1);

    // 5. Sitting balance (Static/Dynamic) then Standing balance (Static/Dynamic)
    const idxSitStat = labels.indexOf("Sitting balance (Static)");
    const idxSitDyn = labels.indexOf("Sitting balance (Dynamic)");
    const idxStandStat = labels.indexOf("Standing balance (Static)");
    const idxStandDyn = labels.indexOf("Standing balance (Dynamic)");
    expect(idxSitStat).toBe(idxSitStand + 1);
    expect(idxSitDyn).toBe(idxSitStat + 1);
    expect(idxStandStat).toBe(idxSitDyn + 1);
    expect(idxStandDyn).toBe(idxStandStat + 1);

    // 6. Walking followed immediately by Indoor, Outdoor, Walking aids suggestion
    const idxWalking = labels.indexOf("Walking");
    const idxIndoor = labels.indexOf("Indoor");
    const idxOutdoor = labels.indexOf("Outdoor");
    const idxAidSuggestion = labels.indexOf("Walking aids suggestion");
    expect(idxWalking).toBe(idxStandDyn + 1);
    expect(idxIndoor).toBe(idxWalking + 1);
    expect(idxOutdoor).toBe(idxIndoor + 1);
    expect(idxAidSuggestion).toBe(idxOutdoor + 1);

    // 7. Outcome scales MFAC & EMS before Mx, and Mx strictly last
    const idxMfac = labels.indexOf("MFAC");
    const idxEms = labels.indexOf("EMS");
    const idxMx = labels.indexOf("Mx");
    expect(idxMfac).toBe(idxAidSuggestion + 1);
    expect(idxEms).toBe(idxMfac + 1);
    expect(idxMx).toBe(labels.length - 1);
    expect(idxEms).toBeLessThan(idxMx);
  });

  it("re-sorts scrambled frequency-ranked SKILL.md headings into canonical clinical order", () => {
    const scrambledSkillMd = [
      "## Progress",
      "### 主標題骨架",
      "1. Walking:",
      "2. ROM: full",
      "3. Transfer:",
      "4. Bed mobility:",
      "5. Sitting balance:",
      "6. Standing balance:",
      "7. Turning: independent",
      "8. Bridging: independent",
      "9. C/O: LL weakness",
      "10. MFAC: VI",
      "11. Bed<> Chair: independent",
      "12. Outdoor: WC",
      "13. Mx:",
      "14. Walking aids suggestion",
      "15. Power:",
      "16. Sitting<>Standing: SBA",
      "17. EMS:",
      "18. Indoor:",
    ].join("\n");

    const config = readLocalConfig(JSON.stringify({ premorbidSpelling: "Premorbid" }));
    const ordered = buildOrderedProgressLabels(config, scrambledSkillMd);

    expect(ordered).toEqual([
      "居住情況",
      "PMHx",
      "HPI",
      "Premorbid",
      "近半年跌倒",
      "Vital sign",
      "C/O",
      "ROM",
      "Power",
      "Bed mobility",
      "Turning",
      "Bridging",
      "Transfer",
      "Lying<> Sitting",
      "Bed<> Chair",
      "Sitting<>Standing",
      "Sitting balance (Static)",
      "Sitting balance (Dynamic)",
      "Standing balance (Static)",
      "Standing balance (Dynamic)",
      "Walking",
      "Indoor",
      "Outdoor",
      "Walking aids suggestion",
      "MFAC",
      "EMS",
      "Mx",
    ]);
  });

  it("places extra custom or AI-returned clinical fields before Mx and attaches subtle sub-item group hints", () => {
    const sorted = sortProgressLabels(["Mx", "Endurance", "C/O", "BBS", "MFAC", "EMS", "Special test"]);
    expect(sorted).toEqual(["C/O", "MFAC", "EMS", "BBS", "Endurance", "Special test", "Mx"]);

    const sortedFields = sortProgressFields([
      { label: "Mx", content: "For HBT 6 sessions" },
      { label: "Gait pattern", content: "antalgic gait" },
      { label: "ROM", content: "full" },
    ]);
    expect(sortedFields.map((f) => f.label)).toEqual(["ROM", "Gait pattern", "Mx"]);

    expect(getProgressFieldMeta("Turning").parentGroup).toBe("Bed mobility 細項");
    expect(getProgressFieldMeta("Bed<> Chair").parentGroup).toBe("Transfer 細項");
    expect(getProgressFieldMeta("Indoor").parentGroup).toBe("Walking 細項");
    expect(getProgressFieldMeta("C/O").parentGroup).toBeUndefined();
  });
});
