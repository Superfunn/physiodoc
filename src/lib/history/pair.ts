import path from "node:path";
import { allOccurrences } from "@/lib/calendar/events";
import { parseCalendarTitle } from "@/lib/calendar/title";
import { readZipEntry } from "@/lib/docx/zip-xml";
import { directBlocks, visibleText } from "@/lib/docx/ooxml";
import { usesInDocx } from "@/lib/exercise/blocks";
import type { ExerciseBlock } from "@/lib/exercise/types";
import { isDroppedStyleLine, sectionLabel } from "@/lib/skill/filter";
import { resolveDocumentDate } from "@/lib/skill/dates";
import { maskForModel } from "@/lib/pii/mask";

export type CorpusFile = {
  filename: string;
  bytes: Buffer;
  mtime: Date | null;
};

export type PairReport = {
  triples: number;
  progressPairs: number;
  unmatchedCalendar: number;
  unmatchedProgress: number;
  unmatchedExercise: number;
  recognizedExerciseFiles: number;
  exerciseFiles: number;
  warnings: number;
};

export type PairedCase = {
  consult: string;
  progress: Record<string, string>;
  exercises: Array<{ blockId: string; dose: string }>;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function caseIdFromFilename(filename: string): string | null {
  const base = path.basename(filename).replace(/\.[^.]+$/, "");
  if (!base.includes(" ")) return null;
  const token = base.split(" ")[0]?.trim() ?? "";
  return token ? token.toUpperCase() : null;
}

export function pairHistory(input: {
  calendars: string[];
  progress: CorpusFile[];
  exercise: CorpusFile[];
  blocks: ExerciseBlock[];
}): { report: PairReport; cases: PairedCase[] } {
  const events = input.calendars.flatMap((ics) =>
    allOccurrences(ics).flatMap((event) => {
      const parsed = parseCalendarTitle(event.title);
      if (!parsed.caseNumber.value || parsed.caseNumber.uncertain) return [];
      if (!event.description.trim()) return [];
      return [{ caseId: parsed.caseNumber.value.toUpperCase(), date: event.start, description: event.description, name: parsed.name.value, address: parsed.address.value }];
    }),
  );
  const progress = input.progress.flatMap((file) => datedFile(file, "progress"));
  const exercise = input.exercise.flatMap((file) => datedFile(file, "exercise"));
  const caseIds = new Set([...events.map((item) => item.caseId), ...progress.map((item) => item.caseId), ...exercise.map((item) => item.caseId)]);
  const cases: PairedCase[] = [];
  let triples = 0;
  let progressPairs = 0;
  let unmatchedCalendar = 0;
  let unmatchedProgress = 0;
  let unmatchedExercise = 0;
  let warnings = 0;
  const usedProgress = new Set<CorpusFile>();
  const usedExercise = new Set<CorpusFile>();

  for (const caseId of caseIds) {
    const groupEvents = events.filter((item) => item.caseId === caseId);
    const groupProgress = progress.filter((item) => item.caseId === caseId);
    const groupExercise = exercise.filter((item) => item.caseId === caseId);
    if (groupEvents.length === 1 && groupProgress.length === 1 && groupExercise.length <= 1) {
      const event = groupEvents[0];
      const note = groupProgress[0];
      const sheet = groupExercise.length === 1 ? groupExercise[0] : null;
      if (dateGap(event.date, note.date) > 7 || (sheet && dateGap(event.date, sheet.date) > 7)) warnings += 1;
      cases.push(toCase(event, note.file, sheet?.file ?? null, input.blocks));
      usedProgress.add(note.file);
      if (sheet) {
        usedExercise.add(sheet.file);
        triples += 1;
      } else progressPairs += 1;
      continue;
    }
    for (const event of groupEvents) {
      const note = closest(groupProgress, event.date, usedProgress);
      if (!note) {
        unmatchedCalendar += 1;
        continue;
      }
      usedProgress.add(note.file);
      const sheet = closest(groupExercise, event.date, usedExercise);
      if (sheet) usedExercise.add(sheet.file);
      cases.push(toCase(event, note.file, sheet?.file ?? null, input.blocks));
      if (sheet) triples += 1;
      else progressPairs += 1;
    }
  }
  unmatchedProgress = progress.filter((item) => !usedProgress.has(item.file)).length;
  unmatchedExercise = exercise.filter((item) => !usedExercise.has(item.file)).length;
  const recognized = exercise.filter((item) => usesInDocx(item.file.bytes, input.blocks).length > 0).length;
  return {
    report: {
      triples,
      progressPairs,
      unmatchedCalendar,
      unmatchedProgress,
      unmatchedExercise,
      recognizedExerciseFiles: recognized,
      exerciseFiles: exercise.length,
      warnings,
    },
    cases,
  };
}

function datedFile(file: CorpusFile, kind: "progress" | "exercise"): Array<{ caseId: string; date: Date | null; file: CorpusFile }> {
  const caseId = caseIdFromFilename(file.filename);
  if (!caseId) return [];
  const text = kind === "progress" ? documentText(file.bytes) : "";
  const resolved = resolveDocumentDate({ filename: file.filename, text, mtime: file.mtime });
  return [{ caseId, date: resolved.date, file }];
}

function documentText(bytes: Buffer): string {
  const xml = readZipEntry(bytes, "word/document.xml")?.toString("utf8") ?? "";
  return directBlocks(xml, "p").map((paragraph) => visibleText(paragraph)).join("\n");
}

function dateGap(left: Date | null, right: Date | null): number {
  if (!left || !right) return 0;
  return Math.abs(left.getTime() - right.getTime()) / DAY_MS;
}

function closest<T extends { date: Date | null; file: CorpusFile }>(items: T[], consult: Date, used: Set<CorpusFile>): T | null {
  const available = items.filter((item) => !used.has(item.file) && item.date && dateGap(consult, item.date) <= 4);
  available.sort((left, right) => dateGap(consult, left.date) - dateGap(consult, right.date));
  return available[0] ?? null;
}

function toCase(
  event: { description: string; name: string; address: string; caseId: string },
  progress: CorpusFile,
  exercise: CorpusFile | null,
  blocks: ExerciseBlock[],
): PairedCase {
  const identity = { name: event.name, caseNumber: event.caseId, address: event.address };
  const fields = progressFields(documentText(progress.bytes));
  const maskedFields: Record<string, string> = {};
  for (const [label, value] of Object.entries(fields)) {
    const masked = maskForModel(value, identity).masked.trim();
    if (masked) maskedFields[label] = masked;
  }
  return {
    consult: maskForModel(event.description, identity).masked.trim(),
    progress: maskedFields,
    exercises: exercise ? usesInDocx(exercise.bytes, blocks) : [],
  };
}

export function progressFields(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || isDroppedStyleLine(trimmed)) continue;
    const label = sectionLabel(trimmed);
    if (!label) continue;
    const colon = trimmed.indexOf(":");
    const value = colon >= 0 ? trimmed.slice(colon + 1).trim() : "";
    if (!value || isDroppedStyleLine(value)) continue;
    if (!fields[label]) fields[label] = value;
  }
  return fields;
}
