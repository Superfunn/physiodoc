import type { LocalConfig } from "@/lib/config";
import { progressLabels } from "@/lib/docx/progress-core";
import { sortProgressLabels } from "@/lib/workspace/progress-order";
import { isVitalSignLabel } from "@/lib/workspace/vital-sign";

export function buildOrderedProgressLabels(config: LocalConfig, skillMarkdown?: string | null): string[] {
  const base = progressLabels(config, skillMarkdown);
  const collected: string[] = [];

  const hasEquivalent = (target: string) => {
    const tNorm = target.trim().replace(/\s+/g, " ").toLowerCase();
    return collected.some((existing) => {
      const eNorm = existing.trim().replace(/\s+/g, " ").toLowerCase();
      if (eNorm === tNorm) return true;
      if ((tNorm === "居住情況" || tNorm.startsWith("live")) && (eNorm === "居住情況" || eNorm.startsWith("live"))) {
        return true;
      }
      if ((tNorm === "premobid" || tNorm === "premorbid") && (eNorm === "premobid" || eNorm === "premorbid")) {
        return true;
      }
      if (
        (tNorm === "近半年跌倒" || tNorm.startsWith("hx of fall")) &&
        (eNorm === "近半年跌倒" || eNorm.startsWith("hx of fall"))
      ) {
        return true;
      }
      if ((tNorm.startsWith("power") || tNorm === "mmt") && (eNorm.startsWith("power") || eNorm === "mmt")) {
        return true;
      }
      if (/^(?:a|p)?rom$/.test(tNorm) && /^(?:a|p)?rom$/.test(eNorm)) {
        return true;
      }
      if (isVitalSignLabel(tNorm) && isVitalSignLabel(eNorm)) {
        return true;
      }
      return false;
    });
  };

  for (const raw of base) {
    const norm = raw.trim().replace(/\s+/g, " ").toLowerCase();
    if (norm === "static" || norm === "dynamic") {
      continue;
    }
    if (norm === "sitting balance") {
      if (!hasEquivalent("Sitting balance (Static)")) collected.push("Sitting balance (Static)");
      if (!hasEquivalent("Sitting balance (Dynamic)")) collected.push("Sitting balance (Dynamic)");
      continue;
    }
    if (norm === "standing balance") {
      if (!hasEquivalent("Standing balance (Static)")) collected.push("Standing balance (Static)");
      if (!hasEquivalent("Standing balance (Dynamic)")) collected.push("Standing balance (Dynamic)");
      continue;
    }
    const normalizedLabel =
      norm === "premobid" || norm === "premorbid"
        ? config.premorbidSpelling
        : isVitalSignLabel(norm)
          ? "Vital sign"
          : raw.trim();
    if (normalizedLabel && !hasEquivalent(normalizedLabel)) {
      collected.push(normalizedLabel);
    }
  }

  const requiredDefaults = [
    "居住情況",
    "PMHx",
    "HPI",
    config.premorbidSpelling,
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
    "MFAC",
    "EMS",
    "Mx",
  ];

  const hasAnyBedSub = collected.some((l) => /^(?:turning|bridging)$/i.test(l.trim()));
  if (hasAnyBedSub) {
    if (!hasEquivalent("Turning")) collected.push("Turning");
    if (!hasEquivalent("Bridging")) collected.push("Bridging");
  }

  const hasAnyTransferSub = collected.some((l) =>
    /^(?:lying\s*<>\s*sitting|bed\s*<>\s*chair|sitting\s*<>\s*standing)$/i.test(l.trim()),
  );
  if (hasAnyTransferSub) {
    if (!hasEquivalent("Lying<> Sitting")) collected.push("Lying<> Sitting");
    if (!hasEquivalent("Bed<> Chair")) collected.push("Bed<> Chair");
    if (!hasEquivalent("Sitting<>Standing")) collected.push("Sitting<>Standing");
  }

  for (const req of requiredDefaults) {
    if (!hasEquivalent(req)) {
      collected.push(req);
    }
  }

  return sortProgressLabels(collected);
}
