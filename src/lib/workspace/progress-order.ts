export type ProgressFieldMeta = {
  rank: number;
  parentGroup?: string;
};

export function getProgressFieldMeta(label: string): ProgressFieldMeta {
  const norm = label.trim().replace(/\s+/g, " ").toLowerCase();
  if (norm === "居住情況" || norm.startsWith("live")) return { rank: 10 };
  if (norm === "pmhx" || norm === "phx") return { rank: 20 };
  if (norm === "hpi") return { rank: 30 };
  if (norm === "premobid" || norm === "premorbid") return { rank: 40 };
  if (norm === "近半年跌倒" || norm.startsWith("hx of fall")) return { rank: 50 };
  if (norm === "vital sign" || norm === "vital signs" || norm === "vitals" || norm === "bp" || norm === "spo2") {
    return { rank: 60 };
  }
  if (norm === "c/o" || norm.includes("complaint")) return { rank: 70 };
  if (norm === "pain" || norm.startsWith("pain ")) return { rank: 75 };
  if (norm === "rom" || norm === "arom" || norm === "prom") return { rank: 80 };
  if (norm.startsWith("power") || norm === "mmt") return { rank: 90 };

  if (norm === "bed mobility") return { rank: 100 };
  if (norm === "turning") return { rank: 110, parentGroup: "Bed mobility 細項" };
  if (norm === "bridging") return { rank: 120, parentGroup: "Bed mobility 細項" };

  if (norm === "transfer") return { rank: 130 };
  if (/^lying\s*<>\s*sit(?:ting)?$/.test(norm)) return { rank: 140, parentGroup: "Transfer 細項" };
  if (/^bed\s*<>\s*chair$/.test(norm)) return { rank: 150, parentGroup: "Transfer 細項" };
  if (/^sit(?:ting)?\s*<>\s*stand(?:ing)?$/.test(norm)) return { rank: 160, parentGroup: "Transfer 細項" };
  if (norm === "toilet" || norm === "toilet transfer" || norm === "toileting") {
    return { rank: 165, parentGroup: "Transfer 細項" };
  }

  if (norm === "sitting balance") return { rank: 170 };
  if (/^sitting\s+balance\s*[\(\-–—:：]?\s*static\)?$/.test(norm)) {
    return { rank: 171, parentGroup: "Sitting balance 細項" };
  }
  if (/^sitting\s+balance\s*[\(\-–—:：]?\s*dynamic\)?$/.test(norm)) {
    return { rank: 172, parentGroup: "Sitting balance 細項" };
  }

  if (norm === "standing balance") return { rank: 180 };
  if (/^standing\s+balance\s*[\(\-–—:：]?\s*static\)?$/.test(norm)) {
    return { rank: 181, parentGroup: "Standing balance 細項" };
  }
  if (/^standing\s+balance\s*[\(\-–—:：]?\s*dynamic\)?$/.test(norm)) {
    return { rank: 182, parentGroup: "Standing balance 細項" };
  }

  if (norm === "walking") return { rank: 190 };
  if (norm === "indoor") return { rank: 200, parentGroup: "Walking 細項" };
  if (norm === "outdoor") return { rank: 210, parentGroup: "Walking 細項" };
  if (norm === "walking aids suggestion" || norm === "walking aids advice") {
    return { rank: 215, parentGroup: "Walking / Mx 細項" };
  }

  if (norm === "mfac") return { rank: 220 };
  if (norm === "ems") return { rank: 230 };
  if (norm.startsWith("bbs")) return { rank: 235 };

  // Any extra custom or AI-returned clinical fields appear right before Mx
  if (norm === "mx" || norm === "plan" || norm === "treatment") return { rank: 900 };
  return { rank: 500 };
}

export function sortProgressLabels(labels: ReadonlyArray<string>): string[] {
  return labels
    .map((label, index) => ({ label, index, rank: getProgressFieldMeta(label).rank }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.label);
}

export function sortProgressFields<T extends { label: string }>(fields: ReadonlyArray<T>): T[] {
  return fields
    .map((field, index) => ({ field, index, rank: getProgressFieldMeta(field.label).rank }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.field);
}
