import type { AssetsPackInfo } from "@/lib/browser/assets-db";
import type { CaseSession } from "@/lib/batch/state";
import type { parseCalendarTitle } from "@/lib/calendar/title";
import type { LocalConfig } from "@/lib/config";
import type { TemplateMetaFile } from "@/lib/docx/sanitize";
import {
  applyEquipmentToInstructionText,
  type BandColorChoice,
  type SandbagWeightChoice,
} from "@/lib/exercise/equipment";
import type { CaseFacts } from "@/lib/workspace/facts";
import type { PastedField } from "@/lib/workspace/paste-progress";

export type WorkspaceStatus = {
  aiReady: boolean;
  calendarConfigured: boolean;
  skill: "ready" | "draft" | "missing";
  labels: string[];
  config: LocalConfig;
  staticMode?: boolean;
  assetsInfo?: AssetsPackInfo | null;
};

export type CatalogPair = {
  a: string;
  b: string;
  count: number;
  sameTemplate: boolean;
};

export function isActiveSessionEditorEqual(
  existing: CaseSession | undefined,
  next: CaseSession,
): boolean {
  if (!existing) return false;
  return (
    existing.id === next.id &&
    existing.facts === next.facts &&
    existing.titleRaw === next.titleRaw &&
    existing.note === next.note &&
    existing.uncertain === next.uncertain &&
    existing.fields === next.fields &&
    existing.emsManualScores === next.emsManualScores &&
    existing.emsClearedKeys === next.emsClearedKeys &&
    Boolean(existing.emsCustomTotal) === Boolean(next.emsCustomTotal) &&
    existing.customHbtCount === next.customHbtCount &&
    existing.customPendingText === next.customPendingText &&
    existing.resolvedHistory === next.resolvedHistory &&
    existing.expandedMcLabels === next.expandedMcLabels &&
    existing.selectedFile === next.selectedFile &&
    existing.exercisePlan === next.exercisePlan &&
    existing.replaceIndex === next.replaceIndex &&
    existing.bandColor === next.bandColor &&
    existing.sandbagWeight === next.sandbagWeight &&
    (existing.exerciseRemark ?? "") === (next.exerciseRemark ?? "") &&
    existing.pasted === next.pasted &&
    existing.dirty === next.dirty &&
    existing.conflictAck === next.conflictAck &&
    existing.exportError === next.exportError &&
    existing.blocks === next.blocks
  );
}

export function formatDefaultEditableDescription(
  title: string,
  rawExtractedText: string,
  equipment: { bandColor: BandColorChoice; sandbagWeight: SandbagWeightChoice },
): string {
  const cleanTitle = title.trim();
  const adjusted = applyEquipmentToInstructionText(rawExtractedText.trim(), equipment).trim();
  if (!adjusted) return cleanTitle;
  if (!cleanTitle || adjusted === cleanTitle) return adjusted;
  if (adjusted.startsWith(cleanTitle)) {
    const rest = adjusted.slice(cleanTitle.length).trim();
    return rest ? `${cleanTitle}\n${rest}` : cleanTitle;
  }
  return `${cleanTitle}\n${adjusted}`;
}

export function templateMismatch(
  side: CaseFacts["side"],
  weight: CaseFacts["weightBearing"],
  template: TemplateMetaFile,
): boolean {
  if (side === "左" && template.side === "R") return true;
  if (side === "右" && template.side === "L") return true;
  if (weight !== "未指定" && template.minWeightBearing !== "未指定") {
    const order = ["NWB", "TDWB", "PWB", "FWB"];
    if (order.indexOf(weight) < order.indexOf(template.minWeightBearing)) return true;
  }
  return false;
}

export function uncertainLabels(parsed: ReturnType<typeof parseCalendarTitle>): string[] {
  const pairs: Array<[string, { uncertain: boolean }]> = [
    ["機構", parsed.orgCode],
    ["類別", parsed.categoryLetter],
    ["編號", parsed.caseNumber],
    ["姓名", parsed.name],
    ["地址", parsed.address],
  ];
  return pairs.filter(([, field]) => field.uncertain).map(([label]) => label);
}

export function hongKongTime(iso: string): string {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

export function splitCombinedBalanceValue(raw: string): { staticVal: string; dynamicVal: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { staticVal: "", dynamicVal: "" };
  const staticMatch = trimmed.match(/([a-z0-9+\-/ ]+?)\s*\(\s*static\s*\)/i);
  const dynamicMatch = trimmed.match(/([a-z0-9+\-/ ]+?)\s*\(\s*dynamic\s*\)/i);
  if (staticMatch || dynamicMatch) {
    return {
      staticVal: (staticMatch?.[1] ?? "").replace(/^[;,\s]+/, "").trim(),
      dynamicVal: (dynamicMatch?.[1] ?? "").replace(/^[;,\s]+/, "").trim(),
    };
  }
  const colonStatic = trimmed.match(/static\s*[:：]\s*([^;\n]+)/i);
  const colonDynamic = trimmed.match(/dynamic\s*[:：]\s*([^;\n]+)/i);
  if (colonStatic || colonDynamic) {
    return {
      staticVal: (colonStatic?.[1] ?? "").trim(),
      dynamicVal: (colonDynamic?.[1] ?? "").trim(),
    };
  }
  return { staticVal: trimmed, dynamicVal: "" };
}

export function migrateLegacyBalanceFields(fields: PastedField[]): PastedField[] {
  const hasLegacy = fields.some((f) => {
    const n = f.label.trim().toLowerCase();
    return n === "sitting balance" || n === "standing balance" || n === "static" || n === "dynamic";
  });
  if (!hasLegacy) return fields;

  const byNorm = new Map(fields.map((f) => [f.label.trim().toLowerCase(), f]));
  const legacyStatic = byNorm.get("static")?.content?.trim() ?? "";
  const legacyDynamic = byNorm.get("dynamic")?.content?.trim() ?? "";
  const sitSplit = splitCombinedBalanceValue(byNorm.get("sitting balance")?.content ?? "");
  const standSplit = splitCombinedBalanceValue(byNorm.get("standing balance")?.content ?? "");

  const sitStaticVal = byNorm.get("sitting balance (static)")?.content || sitSplit.staticVal;
  const sitDynamicVal = byNorm.get("sitting balance (dynamic)")?.content || sitSplit.dynamicVal;
  const standStaticVal =
    byNorm.get("standing balance (static)")?.content || standSplit.staticVal || legacyStatic;
  const standDynamicVal =
    byNorm.get("standing balance (dynamic)")?.content || standSplit.dynamicVal || legacyDynamic;

  const out: PastedField[] = [];
  let insertedSit = false;
  let insertedStand = false;

  for (const field of fields) {
    const n = field.label.trim().toLowerCase();
    if (n === "static" || n === "dynamic") continue;
    if (n === "sitting balance" || n === "sitting balance (static)" || n === "sitting balance (dynamic)") {
      if (!insertedSit) {
        const sitEv = byNorm.get("sitting balance")?.evidenceSnippet ?? field.evidenceSnippet;
        out.push(
          { label: "Sitting balance (Static)", content: sitStaticVal, evidenceSnippet: sitEv },
          { label: "Sitting balance (Dynamic)", content: sitDynamicVal, evidenceSnippet: sitEv },
        );
        insertedSit = true;
      }
      continue;
    }
    if (n === "standing balance" || n === "standing balance (static)" || n === "standing balance (dynamic)") {
      if (!insertedStand) {
        const standEv = byNorm.get("standing balance")?.evidenceSnippet ?? field.evidenceSnippet;
        out.push(
          { label: "Standing balance (Static)", content: standStaticVal, evidenceSnippet: standEv },
          { label: "Standing balance (Dynamic)", content: standDynamicVal, evidenceSnippet: standEv },
        );
        insertedStand = true;
      }
      continue;
    }
    out.push(field);
  }
  return out;
}
