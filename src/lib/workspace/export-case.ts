import type { TemplateMeta } from "@/lib/consistency/check";
import type { BinaryBytes } from "@/lib/docx/bytes";
import { applyExerciseTemplate, exerciseFilename } from "@/lib/docx/exercise";
import { adjustExerciseDocx } from "@/lib/docx/sanitize";
import { buildProgressDocxCore, progressFilename } from "@/lib/docx/progress-core";
import { preflightDocx, type PreflightBlock } from "@/lib/docx/preflight";
import type { LocalConfig } from "@/lib/config";
import type { EquipmentSelection } from "@/lib/exercise/equipment";
import { caseConflicts } from "@/lib/workspace/conflicts";
import type { CaseFacts } from "@/lib/workspace/facts";

export type ExportField = {
  label: string;
  content: string;
};

export type ExportRequest = {
  facts: CaseFacts;
  fields: ExportField[];
  config: LocalConfig;
  skillMarkdown?: string | null;
  logoBytes?: BinaryBytes | null;
  template?: BinaryBytes | null;
  exerciseItems?: Array<{ name: string; dose: string }>;
  equipment?: EquipmentSelection;
  customRemark?: string;
  meta?: TemplateMeta | null;
  phone?: string;
  acknowledgeConflict?: boolean;
  progressOnly?: boolean;
};

export type ExportResult =
  | { ok: true; files: Array<{ filename: string; bytes: Buffer }> }
  | { ok: false; reason: "conflict" | "preflight"; conflicts: string[]; blocks: PreflightBlock[] };

export function exportCaseFiles(input: ExportRequest): ExportResult {
  const conflicts = input.progressOnly ? [] : caseConflicts(input.facts, input.meta);
  if (conflicts.length > 0 && !input.acknowledgeConflict) {
    return { ok: false, reason: "conflict", conflicts: conflicts.map((item) => item.message), blocks: [] };
  }
  const fields = input.fields.map((field) => ({
    label: field.label,
    content: field.content.replaceAll("待治療師填寫", "").trim(),
  }));
  const progress = buildProgressDocxCore({
    config: input.config,
    skillMarkdown: input.skillMarkdown,
    logoBytes: input.logoBytes,
    name: input.facts.name,
    caseNumber: input.facts.caseNumber,
    date: input.facts.date,
    fields,
  });
  const files = [
    {
      filename: progressFilename({ caseNumber: input.facts.caseNumber, name: input.facts.name, date: input.facts.date }),
      bytes: progress,
    },
  ];
  if (!input.progressOnly && input.template) {
    const adjusted = input.exerciseItems?.length ? adjustExerciseDocx(input.template, input.exerciseItems) : input.template;
    const clinicalContext = fields
      .filter((f) => /^(?:pmhx|hpi|c\/o)$/i.test(f.label.trim()))
      .map((f) => f.content)
      .join(" ");
    const exercise = applyExerciseTemplate(adjusted, {
      name: input.facts.name,
      caseNumber: input.facts.caseNumber,
      date: input.facts.date,
      diagnosis: input.facts.diagnosis,
      side: input.facts.side,
      clinicalContext,
      weightBearing: input.facts.weightBearing,
      assistance: input.facts.assistance,
      bandColor: input.equipment?.bandColor,
      sandbagWeight: input.equipment?.sandbagWeight,
      customRemark: input.customRemark,
    });
    files.push({
      filename: exerciseFilename({ caseNumber: input.facts.caseNumber, name: input.facts.name, date: input.facts.date }),
      bytes: exercise,
    });
  }
  const blocks = files.flatMap((file) =>
    preflightDocx(file.bytes, { caseNumber: input.facts.caseNumber, phone: input.phone }).blocks,
  );
  if (blocks.length > 0) return { ok: false, reason: "preflight", conflicts: [], blocks };
  return { ok: true, files };
}
