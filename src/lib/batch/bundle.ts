import PizZip from "pizzip";
import { sanitizePatientNameOnly } from "@/lib/calendar/title";
import { formatLivingSituation } from "@/lib/docx/progress-core";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { detectPendingPlaceholders } from "@/lib/workspace/progress-options";
import { sortProgressFields } from "@/lib/workspace/progress-order";
import {
  caseDisplayTitle,
  cloneCaseSessionSnapshot,
  type CaseSession,
} from "@/lib/batch/state";
import { runWithConcurrency } from "@/lib/batch/runner";

export type CaseExportBinary = {
  filename: string;
  bytes: Uint8Array;
};

export type CrossPatientLeakFinding = {
  caseId: string;
  caseTitle: string;
  otherCaseId: string;
  otherCaseTitle: string;
  leakedToken: string;
  tokenKind: "name" | "caseNumber";
  location: string;
  message: string;
};

export type BatchValidationIssue = {
  caseId: string;
  caseTitle: string;
  unresolvedPlaceholders: string[];
  emptyCase: boolean;
  missingEms?: boolean;
  crossPatientLeaks?: string[];
};

export type BatchZipBundleResult = {
  zipBytes: Uint8Array;
  zipFilename: string;
  combinedNotesText: string;
  exportedCaseIds: string[];
  errors: Array<{ caseId: string; caseTitle: string; error: string }>;
};

export function sanitizeFolderPart(raw: string): string {
  return raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export function buildCaseFolderName(session: Pick<CaseSession, "facts" | "titleRaw">, index: number): string {
  const num = String(index + 1).padStart(2, "0");
  const caseNo = sanitizeFolderPart(session.facts.caseNumber);
  const name = sanitizeFolderPart(sanitizePatientNameOnly(session.facts.name));
  if (caseNo && name) return `${num}_${caseNo}_${name}`;
  if (name) return `${num}_${name}`;
  if (caseNo) return `${num}_${caseNo}`;
  const fallback = sanitizeFolderPart(session.titleRaw);
  return fallback ? `${num}_${fallback.slice(0, 24)}` : `${num}_個案${index + 1}`;
}

export function formatCaseProgressText(
  session: Pick<CaseSession, "facts" | "fields">,
  options?: { premorbidSpelling?: string; staffSignature?: string },
): string {
  const premorbidLabel = options?.premorbidSpelling || "Premobid";
  const ordered = sortProgressFields([...session.fields]);
  const cleanPatientName = sanitizePatientNameOnly(session.facts.name);

  const headerLines = [
    `服務使用者姓名：${cleanPatientName || "—"}　檔案編號：${session.facts.caseNumber || "—"}　日期：${session.facts.date || "—"}`,
    session.facts.diagnosis ? `主要診斷：${session.facts.diagnosis}` : "",
  ].filter(Boolean);

  const bodyLines: string[] = [];
  let emittedTransferHeader = false;
  let emittedSitBalanceHeader = false;
  let emittedStandBalanceHeader = false;
  let emittedWalkingHeader = false;
  let emittedBedMobilityBlock = false;
  const hasAnyBedMobilitySlot = ordered.some((f) =>
    /^(?:bed\s+mobility|turning|bridging)$/i.test(f.label.trim()),
  );
  const directBedMobilityVal = (
    ordered.find((f) => f.label.trim().toLowerCase() === "bed mobility")?.content ?? ""
  )
    .replaceAll("待治療師填寫", "")
    .trim();
  const turningVal = (
    ordered.find((f) => f.label.trim().toLowerCase() === "turning")?.content ?? ""
  )
    .replaceAll("待治療師填寫", "")
    .trim();
  const bridgingVal = (
    ordered.find((f) => f.label.trim().toLowerCase() === "bridging")?.content ?? ""
  )
    .replaceAll("待治療師填寫", "")
    .trim();

  const directTransferVal = (
    ordered.find((f) => f.label.trim().toLowerCase() === "transfer")?.content ?? ""
  )
    .replaceAll("待治療師填寫", "")
    .trim();

  for (const field of ordered) {
    const val = field.content.replaceAll("待治療師填寫", "").trim();
    const norm = field.label.trim().toLowerCase();

    if (!val && (norm === "vital sign" || norm === "vital signs" || norm === "vitals" || norm === "ems")) {
      continue;
    }

    if (norm === "vital sign" || norm === "vital signs" || norm === "vitals") {
      const cleanedVital = val.replace(/^(?:vital\s*signs?|vitals)\s*[:：]\s*/i, "").trim();
      if (cleanedVital) {
        bodyLines.push(`Vital sign: ${cleanedVital}`);
      }
      continue;
    }

    if (norm === "居住情況" || norm.startsWith("live")) {
      if (val) {
        bodyLines.push(formatLivingSituation(val), "");
      }
      continue;
    }

    if (norm === "premobid" || norm === "premorbid") {
      bodyLines.push(`${premorbidLabel}:${val ? ` ${val}` : ""}`, "");
      continue;
    }

    if (norm === "近半年跌倒" || norm.startsWith("hx of fall")) {
      bodyLines.push(`Hx of fall in recent half year:${val ? ` ${val}` : ""}`, "");
      continue;
    }

    if (norm === "pmhx" || norm === "hpi") {
      bodyLines.push(`${field.label}:${val ? ` ${val}` : ""}`, "");
      continue;
    }

    if (/^(?:lying\s*<>\s*sitting|bed\s*<>\s*chair|sitting\s*<>\s*standing)$/.test(norm)) {
      if (directTransferVal) continue;
      if (!val) continue;
      if (!emittedTransferHeader) {
        bodyLines.push("Transfer:");
        emittedTransferHeader = true;
      }
      bodyLines.push(`  ${field.label}: ${val}`);
      continue;
    }
    if (norm === "transfer") {
      emittedTransferHeader = true;
      bodyLines.push(`Transfer:${val ? ` ${val}` : ""}`);
      continue;
    }

    if (/^sitting\s+balance\s*\(\s*(static|dynamic)\s*\)$/i.test(field.label.trim())) {
      const sub = /static/i.test(field.label) ? "Static" : "Dynamic";
      if (!emittedSitBalanceHeader) {
        bodyLines.push("Sitting balance:");
        emittedSitBalanceHeader = true;
      }
      if (val) bodyLines.push(`  ${sub}: ${val}`);
      continue;
    }

    if (/^standing\s+balance\s*\(\s*(static|dynamic)\s*\)$/i.test(field.label.trim())) {
      const sub = /static/i.test(field.label) ? "Static" : "Dynamic";
      if (!emittedStandBalanceHeader) {
        bodyLines.push("Standing balance:");
        emittedStandBalanceHeader = true;
      }
      if (val) bodyLines.push(`  ${sub}: ${val}`);
      continue;
    }

    if (norm === "indoor" || norm === "outdoor") {
      if (!val) continue;
      if (!emittedWalkingHeader && !ordered.some((f) => f.label.trim().toLowerCase() === "walking" && f.content.trim())) {
        bodyLines.push("Walking:");
        emittedWalkingHeader = true;
      }
      bodyLines.push(`  ${field.label.trim()}: ${val}`);
      continue;
    }
    if (norm === "walking") {
      emittedWalkingHeader = true;
      bodyLines.push(`Walking:${val ? ` ${val}` : ""}`);
      continue;
    }

    if (norm === "mx") {
      if (!val) {
        bodyLines.push("Mx:");
      } else {
        const items = val
          .split(/\s*;\s*|\r?\n/)
          .map((item) => item.trim())
          .filter(Boolean);
        if (items.length <= 1) {
          bodyLines.push(`Mx: ${items[0] ?? val}`);
        } else {
          bodyLines.push(`Mx: ${items[0]}`);
          for (const rest of items.slice(1)) {
            bodyLines.push(rest);
          }
        }
      }
      continue;
    }

    if (norm === "bed mobility" || norm === "turning" || norm === "bridging") {
      if (!emittedBedMobilityBlock && hasAnyBedMobilitySlot) {
        emittedBedMobilityBlock = true;
        if (directBedMobilityVal) {
          bodyLines.push(`Bed mobility: ${directBedMobilityVal}`);
        } else {
          bodyLines.push(
            "Bed mobility:",
            `Turning:${turningVal ? ` ${turningVal}` : ""}`,
            `Bridging:${bridgingVal ? ` ${bridgingVal}` : ""}`,
          );
        }
      }
      continue;
    }

    if (norm === "rom" || norm === "arom" || norm === "prom") {
      let heading = norm === "arom" ? "AROM" : norm === "prom" ? "PROM" : "ROM";
      let cleaned = val;
      const explicitMatch = val.match(/^(AROM|PROM|ROM)\s*[:：]\s*(.*)$/i);
      if (explicitMatch) {
        if (heading === "ROM") {
          heading = explicitMatch[1].toUpperCase();
        }
        cleaned = explicitMatch[2].trim();
      }
      bodyLines.push(`${heading}:${cleaned ? ` ${cleaned}` : ""}`);
      continue;
    }

    if (!val) {
      if (["c/o", "rom", "arom", "prom", "power", "mfac"].includes(norm) || norm.startsWith("power")) {
        bodyLines.push(`${field.label}:`);
      }
      continue;
    }

    if ((norm === "power" || norm.startsWith("power")) && val.includes("\n")) {
      bodyLines.push("Power:", ...val.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean));
      continue;
    }

    bodyLines.push(`${field.label}: ${val}`);
  }

  if (options?.staffSignature) {
    bodyLines.push("", `職員簽名：${options.staffSignature}`);
  }

  return [...headerLines, "----------------------------------------", ...bodyLines].join("\n").trim();
}

export function buildCombinedProgressNotesText(
  cases: ReadonlyArray<CaseSession>,
  options?: { premorbidSpelling?: string; staffSignature?: string },
): string {
  if (cases.length === 0) return "";
  const blocks = cases.map((session, idx) => {
    const header = `========================================\n【個案 ${idx + 1}/${cases.length}】 ${caseDisplayTitle(session, idx)}\n========================================`;
    return `${header}\n${formatCaseProgressText(session, options)}`;
  });
  return blocks.join("\n\n\n");
}

function formatIcsUtcStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

export function buildCaseIcsText(session: CaseSession): string | null {
  let startDate: Date | null = null;
  if (session.startIso) {
    const parsed = new Date(session.startIso);
    if (!Number.isNaN(parsed.getTime())) startDate = parsed;
  } else if (session.facts.date) {
    const m = session.facts.date.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (m) {
      const iso = `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}T09:00:00+08:00`;
      const parsed = new Date(iso);
      if (!Number.isNaN(parsed.getTime())) startDate = parsed;
    }
  }
  if (!startDate) return null;

  const endDate = new Date(startDate.getTime() + 45 * 60 * 1000);
  const summary =
    [session.facts.orgCode, session.facts.categoryLetter, session.facts.caseNumber, session.facts.name]
      .filter(Boolean)
      .join(" ") ||
    session.titleRaw.trim() ||
    "物理治療家訪";

  const mxLine = session.fields.find((f) => f.label.trim().toLowerCase() === "mx")?.content?.trim() ?? "";
  const descParts = [
    session.facts.diagnosis ? `診斷: ${session.facts.diagnosis}` : "",
    mxLine ? `Mx: ${mxLine}` : "",
    session.note.trim(),
  ].filter(Boolean);

  const uid = `${sanitizeFolderPart(session.sourceEventUid || session.id)}@physiodoc.local`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PhysioDoc//Batch Export//ZH",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${formatIcsUtcStamp(startDate)}`,
    `DTSTART:${formatIcsUtcStamp(startDate)}`,
    `DTEND:${formatIcsUtcStamp(endDate)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    descParts.length > 0 ? `DESCRIPTION:${escapeIcsText(descParts.join("\n"))}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);

  return `${lines.join("\r\n")}\r\n`;
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsIdentityToken(
  haystack: string,
  token: string,
  kind: "name" | "caseNumber",
): boolean {
  if (!haystack || !token) return false;
  if (kind === "caseNumber") {
    // Match case-insensitively on alphanumeric boundaries so "1234" doesn't match inside "912345"
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(token)}(?![A-Za-z0-9])`, "i");
    return re.test(haystack);
  }
  const hasCjk = /[\u4e00-\u9fff]/.test(token);
  if (hasCjk) {
    return haystack.includes(token);
  }
  // Latin name: require word boundaries; for short 3-letter English tokens require exact case to avoid "may"
  const flags = token.length <= 3 ? "" : "i";
  const re = new RegExp(`\\b${escapeRegExp(token)}\\b`, flags);
  return re.test(haystack);
}

type PeerIdentityNeedles = {
  caseId: string;
  caseTitle: string;
  cleanName: string;
  caseNumber: string;
};

function extractPeerNeedles(cases: ReadonlyArray<CaseSession>): PeerIdentityNeedles[] {
  return cases.map((session, idx) => {
    const cleanName = sanitizePatientNameOnly(session.facts.name).replace(/\s+/g, " ").trim();
    const validName =
      (/[\u4e00-\u9fff]/.test(cleanName) && cleanName.length >= 2) ||
      (!/[\u4e00-\u9fff]/.test(cleanName) && cleanName.length >= 3)
        ? cleanName
        : "";
    const rawCaseNo = session.facts.caseNumber.trim();
    const validCaseNo = rawCaseNo.length >= 4 ? rawCaseNo : "";
    return {
      caseId: session.id,
      caseTitle: caseDisplayTitle(session, idx),
      cleanName: validName,
      caseNumber: validCaseNo,
    };
  });
}

/**
 * Scans a batch of parallel CaseSessions to detect if any patient's drafted fields,
 * evidence snippets, exercise sheet items/remarks, or facts accidentally contain
 * another queued patient's name or case number.
 */
export function detectCrossPatientLeaks(
  cases: ReadonlyArray<CaseSession>,
): CrossPatientLeakFinding[] {
  if (cases.length < 2) return [];
  const peers = extractPeerNeedles(cases);
  const findings: CrossPatientLeakFinding[] = [];
  const seenKeys = new Set<string>();

  cases.forEach((session, idx) => {
    const own = peers[idx]!;
    const surfaces: Array<{ location: string; text: string }> = [];

    for (const field of session.fields) {
      if (field.content.trim()) {
        surfaces.push({ location: `欄位「${field.label}」`, text: field.content });
      }
      if (field.evidenceSnippet?.trim()) {
        surfaces.push({ location: `欄位「${field.label}」原文依據`, text: field.evidenceSnippet });
      }
    }
    if (session.exerciseRemark?.trim()) {
      surfaces.push({ location: "運動紙注意事項", text: session.exerciseRemark });
    }
    for (const [itemIdx, item] of (session.exercisePlan?.items ?? []).entries()) {
      const combined = [item.name, item.dose, item.description ?? ""].filter(Boolean).join(" ");
      if (combined.trim()) {
        surfaces.push({ location: `運動項目 #${itemIdx + 1}`, text: combined });
      }
    }
    if (session.facts.diagnosis.trim()) {
      surfaces.push({ location: "主要診斷", text: session.facts.diagnosis });
    }
    if (session.facts.contraindications.trim()) {
      surfaces.push({ location: "禁忌／紅旗", text: session.facts.contraindications });
    }

    // Check expected DOCX filename stems for cross-contamination
    const expectedStem = `${session.facts.caseNumber} ${sanitizePatientNameOnly(session.facts.name)}`.trim();
    if (expectedStem) {
      surfaces.push({ location: "匯出檔名標頭", text: expectedStem });
    }

    for (let j = 0; j < peers.length; j += 1) {
      if (j === idx) continue;
      const other = peers[j]!;
      if (other.caseId === own.caseId) continue;

      const checkCaseNo =
        Boolean(other.caseNumber) &&
        other.caseNumber.toUpperCase() !== own.caseNumber.toUpperCase();
      const checkName =
        Boolean(other.cleanName) &&
        other.cleanName.toLowerCase() !== own.cleanName.toLowerCase();

      if (!checkCaseNo && !checkName) continue;

      for (const surface of surfaces) {
        if (checkCaseNo && containsIdentityToken(surface.text, other.caseNumber, "caseNumber")) {
          const dedupeKey = `${own.caseId}|${other.caseId}|caseNumber|${surface.location}`;
          if (!seenKeys.has(dedupeKey)) {
            seenKeys.add(dedupeKey);
            findings.push({
              caseId: own.caseId,
              caseTitle: own.caseTitle,
              otherCaseId: other.caseId,
              otherCaseTitle: other.caseTitle,
              leakedToken: other.caseNumber,
              tokenKind: "caseNumber",
              location: surface.location,
              message: `${surface.location}疑似混入另一位個案（${other.caseTitle}）的編號「${other.caseNumber}」`,
            });
          }
        }
        if (checkName && containsIdentityToken(surface.text, other.cleanName, "name")) {
          const dedupeKey = `${own.caseId}|${other.caseId}|name|${surface.location}`;
          if (!seenKeys.has(dedupeKey)) {
            seenKeys.add(dedupeKey);
            findings.push({
              caseId: own.caseId,
              caseTitle: own.caseTitle,
              otherCaseId: other.caseId,
              otherCaseTitle: other.caseTitle,
              leakedToken: other.cleanName,
              tokenKind: "name",
              location: surface.location,
              message: `${surface.location}疑似混入另一位個案（${other.caseTitle}）的姓名「${other.cleanName}」`,
            });
          }
        }
      }
    }
  });

  return findings;
}

export function detectFilenameCrossPatientLeaks(params: {
  ownerIndex: number;
  filenames: ReadonlyArray<string>;
  cases: ReadonlyArray<CaseSession>;
}): string[] {
  const { ownerIndex, filenames, cases } = params;
  if (cases.length < 2 || filenames.length === 0) return [];
  const peers = extractPeerNeedles(cases);
  const own = peers[ownerIndex];
  if (!own) return [];

  const messages: string[] = [];
  for (const filename of filenames) {
    for (let j = 0; j < peers.length; j += 1) {
      if (j === ownerIndex) continue;
      const other = peers[j]!;
      if (other.caseId === own.caseId) continue;

      if (
        other.caseNumber &&
        other.caseNumber.toUpperCase() !== own.caseNumber.toUpperCase() &&
        containsIdentityToken(filename, other.caseNumber, "caseNumber")
      ) {
        messages.push(`檔名「${filename}」混入另一位個案（${other.caseTitle}）的編號「${other.caseNumber}」`);
      }
      if (
        other.cleanName &&
        other.cleanName.toLowerCase() !== own.cleanName.toLowerCase() &&
        containsIdentityToken(filename, other.cleanName, "name")
      ) {
        messages.push(`檔名「${filename}」混入另一位個案（${other.caseTitle}）的姓名「${other.cleanName}」`);
      }
    }
  }
  return messages;
}

export function validateBatchCasesBeforeExport(cases: ReadonlyArray<CaseSession>): BatchValidationIssue[] {
  const issues: BatchValidationIssue[] = [];
  const leaks = detectCrossPatientLeaks(cases);
  const leaksByCaseId = new Map<string, string[]>();
  for (const finding of leaks) {
    const bucket = leaksByCaseId.get(finding.caseId) ?? [];
    bucket.push(finding.message);
    leaksByCaseId.set(finding.caseId, bucket);
  }

  cases.forEach((session, idx) => {
    const directBedFilled = Boolean(
      session.fields.find((f) => f.label.trim().toLowerCase() === "bed mobility")?.content.trim(),
    );
    const directTransferFilled = Boolean(
      session.fields.find((f) => f.label.trim().toLowerCase() === "transfer")?.content.trim(),
    );
    const activeFields = session.fields.filter((f) => {
      const norm = f.label.trim().toLowerCase();
      if (directBedFilled && /^(?:turning|bridging)$/i.test(norm)) return false;
      if (directTransferFilled && /^(?:lying\s*<>\s*sitting|bed\s*<>\s*chair|sitting\s*<>\s*standing)$/i.test(norm)) {
        return false;
      }
      return true;
    });
    const placeholders = detectPendingPlaceholders([...activeFields]).map((item) => `${item.label}: ${item.token}`);
    const hasAnyContent = activeFields.some((f) => Boolean(f.content.trim()));
    const emsField = activeFields.find((f) => f.label.trim().toLowerCase() === "ems");
    const missingEms = Boolean(hasAnyContent && emsField && !emsField.content.trim());
    const caseLeaks = leaksByCaseId.get(session.id) ?? [];
    if (placeholders.length > 0 || !hasAnyContent || missingEms || caseLeaks.length > 0) {
      issues.push({
        caseId: session.id,
        caseTitle: caseDisplayTitle(session, idx),
        unresolvedPlaceholders: placeholders,
        emptyCase: !hasAnyContent,
        ...(missingEms ? { missingEms: true } : {}),
        ...(caseLeaks.length > 0 ? { crossPatientLeaks: caseLeaks } : {}),
      });
    }
  });
  return issues;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildExportZipFilename(isoDate: string, count: number): string {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : new Date().toISOString().slice(0, 10);
  return `PhysioDoc_批量成品_${cleanDate}_${count}案.zip`;
}

export function sanitizeZipEntryFilename(filename: string): string {
  const leaf = filename.split(/[\\/]/).pop() ?? filename;
  const cleaned = leaf
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "document.docx";
}

export function allocateUniqueZipFilename(rawFilename: string, usedNamesLower: Set<string>): string {
  const safeName = sanitizeZipEntryFilename(rawFilename);
  const dotIdx = safeName.lastIndexOf(".");
  const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
  const ext = dotIdx > 0 ? safeName.slice(dotIdx) : "";

  let candidate = safeName;
  let counter = 2;
  while (usedNamesLower.has(candidate.toLowerCase())) {
    candidate = `${stem} (${counter})${ext}`;
    counter += 1;
  }
  usedNamesLower.add(candidate.toLowerCase());
  return candidate;
}

export type ExportCasePayload = {
  facts: CaseSession["facts"];
  fields: Array<{ label: string; content: string }>;
  templateFile?: string | null;
  exerciseItems?: Array<{ name: string; dose: string }>;
  exerciseBlocks?: Array<{
    blockId: string;
    dose: string;
    laterality: "" | "L" | "R" | "Bilateral";
    description?: string;
  }>;
  equipment?: { bandColor: string; sandbagWeight: string };
  customRemark?: string;
  acknowledgeConflict?: boolean;
  progressOnly?: boolean;
};

export type ExportCaseResponse = {
  ok?: boolean;
  error?: string;
  reason?: string;
  conflicts?: string[];
  files?: Array<{ filename: string; base64: string }>;
};

export async function bundleBatchProductsZip(params: {
  cases: ReadonlyArray<CaseSession>;
  isoDate: string;
  premorbidSpelling?: string;
  staffSignature?: string;
  acknowledgeConflicts?: boolean;
  allowCrossPatientLeaks?: boolean;
  concurrency?: number;
  fetchImpl?: typeof fetch;
  exportCaseImpl?: (body: ExportCasePayload) => Promise<ExportCaseResponse>;
}): Promise<BatchZipBundleResult> {
  const {
    cases: rawCases,
    isoDate,
    premorbidSpelling,
    staffSignature,
    acknowledgeConflicts = true,
    allowCrossPatientLeaks = false,
    concurrency = 4,
    fetchImpl = fetch,
    exportCaseImpl,
  } = params;

  // Deep-clone every case snapshot upfront so 4 parallel export workers share zero references
  const cases = rawCases.map((session) => cloneCaseSessionSnapshot(session));

  const zip = new PizZip();
  const exportedCaseIds: string[] = [];
  const errors: Array<{ caseId: string; caseTitle: string; error: string }> = [];

  const preExportLeaksByCaseId = new Map<string, string[]>();
  if (!allowCrossPatientLeaks) {
    for (const leak of detectCrossPatientLeaks(cases)) {
      const bucket = preExportLeaksByCaseId.get(leak.caseId) ?? [];
      bucket.push(leak.message);
      preExportLeaksByCaseId.set(leak.caseId, bucket);
    }
  }

  const combinedNotesText = buildCombinedProgressNotesText(cases, {
    premorbidSpelling,
    staffSignature,
  });

  type PerCaseFetched = {
    session: CaseSession;
    index: number;
    files: CaseExportBinary[];
  };

  const settled = await runWithConcurrency(cases, concurrency, async (session, index): Promise<PerCaseFetched> => {
    const preLeaks = preExportLeaksByCaseId.get(session.id);
    if (preLeaks && preLeaks.length > 0) {
      throw new Error(`防串味攔截：${preLeaks.join("；")}`);
    }
    const hbtRefused = isHbtRefused({
      note: session.note,
      title: session.titleRaw,
      fields: session.fields,
    });

    const blockItems = hbtRefused
      ? []
      : (session.exercisePlan?.items ?? []).flatMap((item) =>
          item.blockId
            ? [
                {
                  blockId: item.blockId,
                  dose: item.dose,
                  laterality: item.laterality ?? "",
                  ...(item.description !== undefined ? { description: item.description } : {}),
                },
              ]
            : [],
        );

    const legacyItems =
      !hbtRefused &&
      session.exercisePlan &&
      session.exercisePlan.fileName === session.selectedFile &&
      blockItems.length === 0 &&
      session.exercisePlan.items.length > 0
        ? session.exercisePlan.items
        : undefined;

    const progressOnly = hbtRefused || (blockItems.length === 0 && !legacyItems);

    const requestPayload: ExportCasePayload = {
      facts: session.facts,
      fields: session.fields.map((f) => ({ label: f.label, content: f.content })),
      templateFile: legacyItems ? session.selectedFile : null,
      exerciseItems: legacyItems,
      exerciseBlocks: !progressOnly && blockItems.length > 0 ? blockItems : undefined,
      equipment: {
        bandColor: session.bandColor,
        sandbagWeight: session.sandbagWeight,
      },
      customRemark: session.exerciseRemark,
      acknowledgeConflict: acknowledgeConflicts || session.conflictAck,
      progressOnly,
    };

    let payload: ExportCaseResponse;
    let ok = true;
    if (exportCaseImpl) {
      payload = await exportCaseImpl(requestPayload);
      ok = Boolean(payload.ok);
    } else {
      const response = await fetchImpl("/api/export", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(requestPayload),
      });
      payload = (await response.json()) as ExportCaseResponse;
      ok = response.ok;
    }

    if (!ok || !payload.ok || !payload.files) {
      const reasonMsg =
        payload.reason === "conflict"
          ? `臨床衝突：${(payload.conflicts ?? []).join("；") || "需確認負重／患側"}`
          : payload.error ?? "Word 匯出失敗";
      throw new Error(reasonMsg);
    }

    const files: CaseExportBinary[] = payload.files
      .filter((f) => /\.docx$/i.test(f.filename))
      .map((f) => ({
        filename: f.filename,
        bytes: decodeBase64ToBytes(f.base64),
      }));

    if (!allowCrossPatientLeaks) {
      const filenameLeaks = detectFilenameCrossPatientLeaks({
        ownerIndex: index,
        filenames: files.map((f) => f.filename),
        cases,
      });
      if (filenameLeaks.length > 0) {
        throw new Error(`防串味攔截：${filenameLeaks.join("；")}`);
      }
    }

    return {
      session,
      index,
      files,
    };
  });

  const usedZipNames = new Set<string>();

  settled.forEach((res, idx) => {
    const session = cases[idx]!;
    const title = caseDisplayTitle(session, idx);
    if (res.status === "rejected") {
      errors.push({
        caseId: session.id,
        caseTitle: title,
        error: res.reason instanceof Error ? res.reason.message : "匯出失敗",
      });
      return;
    }

    const { files } = res.value;
    exportedCaseIds.push(session.id);

    for (const file of files) {
      const flatName = allocateUniqueZipFilename(file.filename, usedZipNames);
      zip.file(flatName, file.bytes);
    }
  });

  const zipBytes = zip.generate({ type: "uint8array", compression: "DEFLATE" });
  return {
    zipBytes,
    zipFilename: buildExportZipFilename(isoDate, cases.length),
    combinedNotesText,
    exportedCaseIds,
    errors,
  };
}
