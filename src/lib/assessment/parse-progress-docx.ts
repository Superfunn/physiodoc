import { DOMParser, type Element as XmlElement, type Node as XmlNode } from "@xmldom/xmldom";
import PizZip from "pizzip";
import { sanitizePatientNameOnly } from "@/lib/calendar/title";
import { sanitizeDocxFilenameSegment } from "@/lib/docx/progress-core";
import { parseStrokePowerText } from "@/lib/workspace/stroke-power";
import { normalizeFullWidthAscii } from "@/lib/workspace/vital-sign";
import {
  createEmptyAssessmentForm,
  emptyAssistField,
  type AssistFieldValue,
  type AssistGradeOption,
  type BalanceOption,
  type BridgingOption,
  type ParsedProgressNoteSummary,
  type PtAssessmentFormData,
  type RomMmtJointKey,
  type StabilityOption,
  type WheelchairOption,
} from "@/lib/assessment/types";

const UPPER_JOINTS: RomMmtJointKey[] = ["shoulder", "elbow", "wristFingers"];
const LOWER_JOINTS: RomMmtJointKey[] = ["hip", "knee", "ankleToes"];
const ALL_SIX_JOINTS: RomMmtJointKey[] = [...UPPER_JOINTS, ...LOWER_JOINTS];

const JOINT_PATTERNS: Array<{ key: RomMmtJointKey; re: RegExp }> = [
  { key: "shoulder", re: /\b(?:shoulder|shld|sh)\b/i },
  { key: "elbow", re: /\b(?:elbow|elb)\b/i },
  { key: "wristFingers", re: /\b(?:wrist(?:\s*(?:&|and)\s*fingers?)?|fingers?|hand)\b/i },
  { key: "hip", re: /\bhip\b/i },
  { key: "knee", re: /\bknee\b/i },
  { key: "ankleToes", re: /\b(?:ankle(?:\s*(?:&|and)\s*toes?)?|toes?|foot)\b/i },
];

type ExtractedDocxContent = {
  patientName: string;
  caseNo: string;
  date: string;
  signature: string;
  clinicalLines: string[];
  logoBytes: Uint8Array | null;
};

function paragraphTextWithTabs(pNode: XmlNode): string {
  const parts: string[] = [];
  const walk = (node: XmlNode) => {
    const localName = (node as XmlElement).localName ?? node.nodeName?.replace(/^.*:/, "");
    if (localName === "t") {
      parts.push(node.textContent ?? "");
      return;
    }
    if (localName === "tab") {
      parts.push("\t");
      return;
    }
    if (localName === "br" || localName === "cr") {
      parts.push("\n");
      return;
    }
    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i += 1) {
      walk(children[i]);
    }
  };
  walk(pNode);
  return parts.join("");
}

function getDirectChildrenByLocalName(parent: XmlNode, localName: string): XmlElement[] {
  const result: XmlElement[] = [];
  const children = parent.childNodes;
  if (!children) return result;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i] as XmlElement;
    const name = child.localName ?? child.nodeName?.replace(/^.*:/, "");
    if (name === localName) {
      result.push(child);
    }
  }
  return result;
}

function extractLogoFromZip(zip: PizZip): Uint8Array | null {
  const mediaNames = Object.keys(zip.files)
    .filter((name) => /^word\/media\/.+\.(?:png|jpe?g)$/i.test(name) && !zip.files[name]?.dir)
    .sort((a, b) => {
      const aPri = /image1\./i.test(a) ? 0 : 1;
      const bPri = /image1\./i.test(b) ? 0 : 1;
      return aPri - bPri || a.localeCompare(b);
    });
  if (mediaNames.length === 0) return null;
  const entry = zip.files[mediaNames[0]];
  if (!entry) return null;
  const raw = entry.asUint8Array();
  return raw.byteLength > 0 ? new Uint8Array(raw) : null;
}

function parseFilenameFallback(fileName: string): { caseNo: string; name: string; date: string } {
  const stem = fileName.replace(/\.docx$/i, "").trim();
  const match = stem.match(
    /^([A-Za-z0-9_-]+)\s+(.+?)\s+Progress(?:\s+Note)?\s+(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})$/i,
  );
  if (match) {
    return {
      caseNo: match[1].trim(),
      name: sanitizePatientNameOnly(match[2].trim()),
      date: match[3].trim(),
    };
  }
  const dateOnly = stem.match(/(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/);
  return {
    caseNo: "",
    name: "",
    date: dateOnly ? dateOnly[1].trim() : "",
  };
}

function extractDocxContent(docxBytes: Uint8Array, sourceFileName: string): ExtractedDocxContent {
  let zip: PizZip;
  try {
    zip = new PizZip(docxBytes);
  } catch {
    throw new Error("無法讀取此檔案，請確認上傳的是有效的 .docx Progress Note 檔案。");
  }

  const docEntry = zip.files["word/document.xml"];
  if (!docEntry) {
    throw new Error("此 .docx 檔案缺少 word/document.xml，無法解析。");
  }

  const xml = docEntry.asText();
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const body = doc.getElementsByTagNameNS("*", "body")[0] ?? doc.getElementsByTagName("w:body")[0];
  if (!body) {
    throw new Error("此 .docx 檔案格式異常，找不到文件主體。");
  }

  let patientName = "";
  let caseNo = "";
  let date = "";
  let signature = "";
  const clinicalLines: string[] = [];

  // Inspect top-level paragraphs for patient info header
  for (const para of getDirectChildrenByLocalName(body, "p")) {
    const text = paragraphTextWithTabs(para).replace(/\s+/g, " ").trim();
    if (!text) continue;
    const infoMatch = text.match(
      /服務使用者姓名\s*[:：]\s*(.*?)\s*檔案編號\s*[:：]\s*(.*?)(?:\s*頁\s*[:：].*)?$/,
    );
    if (infoMatch) {
      patientName = sanitizePatientNameOnly(infoMatch[1].trim());
      caseNo = infoMatch[2].trim();
      continue;
    }
    const engName = text.match(/\bName\s*[:：]\s*([^|]+?)(?:\s+Case\s*No\.?\s*[:：]|$)/i);
    if (engName && !patientName) {
      patientName = sanitizePatientNameOnly(engName[1].trim());
    }
    const engCase = text.match(/\bCase\s*No\.?\s*[:：]\s*([A-Za-z0-9_-]+)/i);
    if (engCase && !caseNo) {
      caseNo = engCase[1].trim();
    }
  }

  // Inspect main Progress table
  const tables = getDirectChildrenByLocalName(body, "tbl");
  for (const tbl of tables) {
    const rows = getDirectChildrenByLocalName(tbl, "tr");
    for (let r = 0; r < rows.length; r += 1) {
      const cells = getDirectChildrenByLocalName(rows[r], "tc");
      if (cells.length < 2) continue;

      const cellTexts = cells.map((cell) =>
        getDirectChildrenByLocalName(cell, "p")
          .flatMap((p) => paragraphTextWithTabs(p).split("\n"))
          .map((line) => line.replace(/\r/g, "").trimEnd()),
      );

      // Skip table header row ("日期" | "" | "職員簽名")
      const firstCellJoined = cellTexts[0].join(" ").trim();
      const lastCellJoined = cellTexts[cellTexts.length - 1].join(" ").trim();
      if (/^日期$|^date$/i.test(firstCellJoined) || /職員簽名|signature/i.test(lastCellJoined)) {
        continue;
      }

      if (cells.length >= 3) {
        const rowDate = cellTexts[0].map((s) => s.trim()).filter(Boolean).join(" ");
        const rowBody = cellTexts[1];
        const rowSig = cellTexts[2].map((s) => s.trim()).filter(Boolean).join(" ");
        if (!date && rowDate) date = rowDate;
        if (!signature && rowSig) signature = rowSig;
        for (const line of rowBody) {
          if (line.trim()) clinicalLines.push(line);
        }
      } else {
        for (const line of cellTexts[1]) {
          if (line.trim()) clinicalLines.push(line);
        }
      }
    }
  }

  // Fallback: if no table contained clinical lines, collect non-header body paragraphs
  if (clinicalLines.length === 0) {
    for (const para of getDirectChildrenByLocalName(body, "p")) {
      for (const line of paragraphTextWithTabs(para).split("\n")) {
        const trimmed = line.trimEnd();
        if (!trimmed.trim()) continue;
        if (/個案記錄表|服務使用者姓名/.test(trimmed)) continue;
        clinicalLines.push(trimmed);
      }
    }
  }

  const fallback = parseFilenameFallback(sourceFileName);
  if (!caseNo && fallback.caseNo) caseNo = fallback.caseNo;
  if (!patientName && fallback.name) patientName = fallback.name;
  if (!date && fallback.date) date = fallback.date;

  return {
    patientName,
    caseNo,
    date,
    signature,
    clinicalLines,
    logoBytes: extractLogoFromZip(zip),
  };
}

type SectionKey =
  | "living"
  | "pmh"
  | "hpi"
  | "premorbid"
  | "fall"
  | "vitals"
  | "co"
  | "pain"
  | "rom"
  | "arom"
  | "prom"
  | "power"
  | "bed_mobility"
  | "turning"
  | "bridging"
  | "transfer"
  | "lying_to_sitting"
  | "bed_to_chair"
  | "sit_to_stand"
  | "sitting_balance"
  | "standing_balance"
  | "static"
  | "dynamic"
  | "walking"
  | "indoor"
  | "outdoor"
  | "stairs"
  | "wheelchair"
  | "mfac"
  | "ems"
  | "bbs"
  | "special_assessment"
  | "mx";

const HEADING_PATTERNS: Array<{ key: SectionKey; re: RegExp }> = [
  { key: "pmh", re: /^(?:PMHx|PMH)\s*[:：]\s*(.*)$/i },
  { key: "hpi", re: /^HPI\s*[:：]\s*(.*)$/i },
  { key: "premorbid", re: /^Premo(?:r)?bid\s*[:：]\s*(.*)$/i },
  { key: "fall", re: /^(?:Hx\s+of\s+fall(?:\s+in\s+recent\s+half\s+year)?|近半年跌倒)\s*[:：]\s*(.*)$/i },
  { key: "vitals", re: /^(?:Vital\s*signs?|Vitals?)\s*[:：]\s*(.*)$/i },
  { key: "co", re: /^(?:C\/O|Chief\s+complaint)\s*[:：]\s*(.*)$/i },
  { key: "pain", re: /^Pain\s*[:：]\s*(.*)$/i },
  { key: "arom", re: /^AROM\s*[:：]\s*(.*)$/i },
  { key: "prom", re: /^PROM\s*[:：]\s*(.*)$/i },
  { key: "rom", re: /^ROM\s*[:：]\s*(.*)$/i },
  { key: "power", re: /^(?:Power|MMT)(?:\s*[（(][^）)]*[）)])?\s*[:：]\s*(.*)$/i },
  { key: "bed_mobility", re: /^Bed\s+mobility\s*[:：]\s*(.*)$/i },
  { key: "turning", re: /^Turning\s*[:：]\s*(.*)$/i },
  { key: "bridging", re: /^Bridging\s*[:：]\s*(.*)$/i },
  { key: "transfer", re: /^Transfer\s*[:：]\s*(.*)$/i },
  { key: "lying_to_sitting", re: /^(?:Lying\s*(?:<>|to|<->)\s*Sitting)\s*[:：]\s*(.*)$/i },
  { key: "bed_to_chair", re: /^(?:Bed\s*(?:<>|to|<->)\s*Chair)\s*[:：]\s*(.*)$/i },
  { key: "sit_to_stand", re: /^(?:Sit(?:ting)?\s*(?:<>|to|<->)\s*Stand(?:ing)?|STS)\s*[:：]\s*(.*)$/i },
  { key: "sitting_balance", re: /^Sitting\s+balance\s*[:：]\s*(.*)$/i },
  { key: "standing_balance", re: /^Standing\s+balance\s*[:：]\s*(.*)$/i },
  { key: "static", re: /^Static\s*[:：]\s*(.*)$/i },
  { key: "dynamic", re: /^Dynamic\s*[:：]\s*(.*)$/i },
  { key: "walking", re: /^Walking\s*[:：]\s*(.*)$/i },
  { key: "indoor", re: /^Indoor\s*[:：]\s*(.*)$/i },
  { key: "outdoor", re: /^Outdoor(?:\s*\([^)]*\))?\s*[:：]\s*(.*)$/i },
  { key: "stairs", re: /^Stairs?\s*[:：]\s*(.*)$/i },
  { key: "wheelchair", re: /^(?:Wheelchair|W\/C)\s*[:：]\s*(.*)$/i },
  { key: "mfac", re: /^MFAC\s*[:：]\s*(.*)$/i },
  { key: "ems", re: /^(?:EMS|Elderly\s+Mobility\s+Scale)\s*[:：]\s*(.*)$/i },
  { key: "bbs", re: /^(?:BBS|Berg\s+Balance\s+Scale|Berg)\s*[:：]\s*(.*)$/i },
  { key: "special_assessment", re: /^Special\s+assessment\s*[:：]\s*(.*)$/i },
  { key: "mx", re: /^(?:Mx|Plan|Treatment)\s*[:：]\s*(.*)$/i },
  { key: "living", re: /^(?:居住情況|Live\b)(.*)$/i },
];

type ParsedSections = {
  pmh: string;
  co: string;
  fallHalfYear: string;
  vitals: string;
  romMode: "ROM" | "AROM" | "PROM" | null;
  romText: string;
  powerText: string;
  bedMobility: string;
  turning: string;
  bridging: string;
  transfer: string;
  lyingToSitting: string;
  bedToChair: string;
  sitToStand: string;
  sittingBalance: string;
  sittingStatic: string;
  sittingDynamic: string;
  standingBalance: string;
  standingStatic: string;
  standingDynamic: string;
  indoor: string;
  outdoor: string;
  stairs: string;
  wheelchair: string;
  mfac: string;
  ems: string;
  bbs: string;
  specialAssessment: string;
};

function appendValue(current: string, addition: string): string {
  const clean = addition.trim();
  if (!clean) return current;
  return current ? `${current}\n${clean}` : clean;
}

function parseClinicalLinesIntoSections(lines: string[]): ParsedSections {
  const sections: ParsedSections = {
    pmh: "",
    co: "",
    fallHalfYear: "",
    vitals: "",
    romMode: null,
    romText: "",
    powerText: "",
    bedMobility: "",
    turning: "",
    bridging: "",
    transfer: "",
    lyingToSitting: "",
    bedToChair: "",
    sitToStand: "",
    sittingBalance: "",
    sittingStatic: "",
    sittingDynamic: "",
    standingBalance: "",
    standingStatic: "",
    standingDynamic: "",
    indoor: "",
    outdoor: "",
    stairs: "",
    wheelchair: "",
    mfac: "",
    ems: "",
    bbs: "",
    specialAssessment: "",
  };

  let activeSection: SectionKey | null = null;
  let activeBalance: "sitting" | "standing" = "sitting";

  const assignToSection = (key: SectionKey, value: string) => {
    switch (key) {
      case "pmh":
        sections.pmh = appendValue(sections.pmh, value);
        break;
      case "co":
        sections.co = appendValue(sections.co, value);
        break;
      case "fall":
        sections.fallHalfYear = appendValue(sections.fallHalfYear, value);
        break;
      case "vitals":
        sections.vitals = appendValue(sections.vitals, value);
        break;
      case "rom":
        sections.romMode = sections.romMode ?? "ROM";
        sections.romText = appendValue(sections.romText, value);
        break;
      case "arom":
        sections.romMode = "AROM";
        sections.romText = appendValue(sections.romText, value);
        break;
      case "prom":
        sections.romMode = "PROM";
        sections.romText = appendValue(sections.romText, value);
        break;
      case "power":
        sections.powerText = appendValue(sections.powerText, value);
        break;
      case "bed_mobility":
        sections.bedMobility = appendValue(sections.bedMobility, value);
        break;
      case "turning":
        sections.turning = appendValue(sections.turning, value);
        break;
      case "bridging":
        sections.bridging = appendValue(sections.bridging, value);
        break;
      case "transfer":
        sections.transfer = appendValue(sections.transfer, value);
        break;
      case "lying_to_sitting":
        sections.lyingToSitting = appendValue(sections.lyingToSitting, value);
        break;
      case "bed_to_chair":
        sections.bedToChair = appendValue(sections.bedToChair, value);
        break;
      case "sit_to_stand":
        sections.sitToStand = appendValue(sections.sitToStand, value);
        break;
      case "sitting_balance":
        activeBalance = "sitting";
        sections.sittingBalance = appendValue(sections.sittingBalance, value);
        break;
      case "standing_balance":
        activeBalance = "standing";
        sections.standingBalance = appendValue(sections.standingBalance, value);
        break;
      case "static":
        if (activeBalance === "standing") {
          sections.standingStatic = appendValue(sections.standingStatic, value);
        } else {
          sections.sittingStatic = appendValue(sections.sittingStatic, value);
        }
        break;
      case "dynamic":
        if (activeBalance === "standing") {
          sections.standingDynamic = appendValue(sections.standingDynamic, value);
        } else {
          sections.sittingDynamic = appendValue(sections.sittingDynamic, value);
        }
        break;
      case "indoor":
        sections.indoor = appendValue(sections.indoor, value);
        break;
      case "outdoor":
        sections.outdoor = appendValue(sections.outdoor, value);
        break;
      case "stairs":
        sections.stairs = appendValue(sections.stairs, value);
        break;
      case "wheelchair":
        sections.wheelchair = appendValue(sections.wheelchair, value);
        break;
      case "mfac":
        sections.mfac = appendValue(sections.mfac, value);
        break;
      case "ems":
        sections.ems = appendValue(sections.ems, value);
        break;
      case "bbs":
        sections.bbs = appendValue(sections.bbs, value);
        break;
      case "special_assessment":
        sections.specialAssessment = appendValue(sections.specialAssessment, value);
        break;
      default:
        break;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Handle explicit "Sitting balance (Static): ..." or "Standing balance (Dynamic): ..."
    const inlineBal = trimmed.match(
      /^(Sitting|Standing)\s+balance\s*[\(\-–—:：]?\s*(Static|Dynamic)\)?\s*[:：]\s*(.*)$/i,
    );
    if (inlineBal) {
      const which = inlineBal[1].toLowerCase() === "standing" ? "standing" : "sitting";
      const sub = inlineBal[2].toLowerCase() === "dynamic" ? "dynamic" : "static";
      activeBalance = which;
      activeSection = sub;
      assignToSection(sub, inlineBal[3]);
      continue;
    }

    let matched = false;
    for (const { key, re } of HEADING_PATTERNS) {
      const m = trimmed.match(re);
      if (!m) continue;
      if (key === "sitting_balance") activeBalance = "sitting";
      if (key === "standing_balance") activeBalance = "standing";
      activeSection = key;
      assignToSection(key, m[1] ?? "");
      matched = true;
      break;
    }
    if (matched) continue;

    // Continuation lines (important for multiline Power / Stroke MMT table, PMH, Vitals, Special assessment)
    if (activeSection === "power") {
      // Preserve tabs inside Stroke MMT lines
      sections.powerText = sections.powerText ? `${sections.powerText}\n${rawLine.trim()}` : rawLine.trim();
    } else if (
      activeSection === "pmh" ||
      activeSection === "co" ||
      activeSection === "vitals" ||
      activeSection === "rom" ||
      activeSection === "arom" ||
      activeSection === "prom" ||
      activeSection === "special_assessment"
    ) {
      assignToSection(activeSection, trimmed);
    } else if (activeSection === "walking") {
      sections.indoor = appendValue(sections.indoor, trimmed);
    }
  }

  return sections;
}

export function parseAssistGrade(
  raw: string,
  allowed: AssistGradeOption[],
): AssistFieldValue {
  const result = emptyAssistField();
  const norm = normalizeFullWidthAscii(raw).trim();
  if (!norm) return result;

  // Check 2-person assist first ("2 mod A", "2 max A", "2 mild A", "2 min A", "2A")
  const twoAssist = norm.match(/\b2\s*(min|mild|mod|moderate|max|maximal)?\s*(?:person\s+)?(?:a|assist(?:ance)?)\b/i);
  if (twoAssist && allowed.includes("2A")) {
    result.choice = "2A";
    const level = (twoAssist[1] ?? "").toLowerCase();
    result.twoAssistText = level === "moderate" ? "mod" : level === "maximal" ? "max" : level;
    return result;
  }

  // Check 1-person assist ("1 mild A", "1 mod A", "1 min A", "1 max A", "mild A", "mod A", "CGA", "1A")
  const oneAssist = norm.match(
    /\b(?:1\s*)?(min|mild|mod|moderate|max|maximal)\s*(?:a|assist(?:ance)?)\b|\b1\s*(?:a|assist(?:ance)?)\b|\bCGA\b/i,
  );
  if (oneAssist && allowed.includes("1A")) {
    result.choice = "1A";
    if (/\bCGA\b/i.test(oneAssist[0])) {
      result.oneAssistText = "CGA";
    } else {
      const level = (oneAssist[1] ?? "").toLowerCase();
      result.oneAssistText = level === "moderate" ? "mod" : level === "maximal" ? "max" : level;
    }
    return result;
  }

  if (/\b(?:supervision|SBA|sup)\b|^S$/i.test(norm) && allowed.includes("S")) {
    result.choice = "S";
    return result;
  }

  if (/\b(?:independent|indep|ind|unaided)\b|^I$/i.test(norm) && allowed.includes("I")) {
    result.choice = "I";
    return result;
  }

  if (/\b(?:dependent|dep|hoist|total\s+assist)\b|^D$/i.test(norm)) {
    if (allowed.includes("D")) {
      result.choice = "D";
      return result;
    }
    if (allowed.includes("U")) {
      result.choice = "U";
      return result;
    }
  }

  if (/\b(?:unable|cannot|can't)\b|^U$/i.test(norm)) {
    if (allowed.includes("U")) {
      result.choice = "U";
      return result;
    }
    if (allowed.includes("D")) {
      result.choice = "D";
      return result;
    }
  }

  return result;
}

export function parseBridgingGrade(raw: string): BridgingOption {
  const norm = normalizeFullWidthAscii(raw).trim();
  if (!norm) return "";
  if (/\b(?:independent|indep|ind)\b|^I$/i.test(norm)) return "I";
  if (/\b(?:unable|dependent|dep|cannot)\b|^U$|^D$/i.test(norm)) return "Unable";
  if (/\b(?:assist|a|SBA|CGA|supervision|min|mild|mod|max)\b/i.test(norm)) return "A";
  return "";
}

export function parseBalanceGrade(raw: string): BalanceOption {
  const norm = normalizeFullWidthAscii(raw).trim();
  if (!norm) return "";
  if (/\b(?:good|sat|satisfactory|normal|intact)\b/i.test(norm)) return "Sat";
  if (/\bfair\b/i.test(norm)) return "Fair";
  if (/\bpoor\b/i.test(norm)) return "Poor";
  if (/\b(?:unable|cannot|nil|none)\b/i.test(norm)) return "Unable";
  return "";
}

export function parseStabilityGrade(raw: string): StabilityOption {
  const norm = normalizeFullWidthAscii(raw).trim();
  if (!norm) return "";
  // Only match stability if explicitly qualified or standalone balance/stability word
  const explicit = norm.match(
    /(?:stability\s*[:：]?\s*)(good|sat|satisfactory|fair|poor)|\b(good|sat|satisfactory|fair|poor)\s+stability\b/i,
  );
  const token = (explicit?.[1] ?? explicit?.[2] ?? "").toLowerCase();
  if (!token) return "";
  if (token === "good" || token === "sat" || token === "satisfactory") return "Sat";
  if (token === "fair") return "Fair";
  if (token === "poor") return "Poor";
  return "";
}

export function parseWheelchairGrade(raw: string): WheelchairOption {
  const norm = normalizeFullWidthAscii(raw).trim();
  if (!norm) return "";
  if (/\bpower\b|電動/i.test(norm)) return "Power W/C";
  if (/\b(?:n\/a|nil|none|no)\b/i.test(norm)) return "N/A";
  if (/\b(?:independent|indep|self[- ]?propel)\b|^I$/i.test(norm)) return "I";
  if (/\b(?:assist|pushed|dependent|a)\b/i.test(norm)) return "A";
  return "";
}

export function parseWalkingAid(raw: string): string {
  const norm = normalizeFullWidthAscii(raw).trim();
  if (!norm) return "";
  if (/\b(?:no\s+attempt|not\s+assessed|n\/a|nil)\b/i.test(norm)) return "";
  if (/\b(?:without\s+aid|unaided|no\s+aid)\b/i.test(norm)) return "unaided";
  if (/\brollator\b|有轆助行架/i.test(norm)) return "Rollator";
  if (/\b(?:walking\s+)?frame\b|助行架/i.test(norm)) return "Frame";
  if (/\b(?:quadripod|quad(?:\s+cane|\s+stick)?|4[- ]?pt)\b|四腳叉/i.test(norm)) return "Quadripod";
  if (/\b(?:walking\s+)?(?:stick|cane)\b|拐杖|手杖/i.test(norm)) return "Stick";
  if (/\bcrutch(?:es)?\b/i.test(norm)) return "Crutches";
  if (/\b(?:wc|w\/c|wheelchair)\b|輪椅/i.test(norm)) return "WC";
  // If walking status is explicitly stated (e.g. "independent", "SBA", "1 mild A") without naming any aid,
  // treat as unaided walking per clinician rule.
  if (
    /\b(?:independent|indep|ind|supervision|SBA|CGA|assist(?:ance)?|mild\s+a|mod\s+a|min\s+a|max\s+a)\b/i.test(
      norm,
    )
  ) {
    return "unaided";
  }
  return "";
}

function extractRespiratoryFromVitals(vitalsText: string): { spo2: string; ltot: string } {
  const norm = normalizeFullWidthAscii(vitalsText).trim();
  if (!norm) return { spo2: "", ltot: "" };

  let spo2 = "";
  const spo2Match = norm.match(/\bSpO2\s*[:：]?\s*(\d{2,3})\s*%?/i);
  if (spo2Match) {
    const num = Number(spo2Match[1]);
    if (num >= 50 && num <= 100) {
      spo2 = String(num);
    }
  }

  let ltot = "";
  const raOnlyRe = /\b(?:on\s+)?(?:ra|room\s*air|off\s+o2|no\s+o2|without\s+o2)\b/i;
  const flowMatch =
    norm.match(/\b(?:LTOT|LTO2|O2(?:\s+therapy)?)\s*(?:@|:|at)?\s*(\d+(?:\.\d+)?)\s*L(?:\/min)?\b/i) ??
    norm.match(/\b(\d+(?:\.\d+)?)\s*L(?:\/min)?\s*(?:O2|LTOT|LTO2|NP|NC)\b/i);

  if (flowMatch) {
    ltot = flowMatch[1];
  } else if (/\b(?:LTOT|LTO2)\b/i.test(norm) && !raOnlyRe.test(norm)) {
    ltot = "on LTO2";
  }

  return { spo2, ltot };
}

function parseScoreTotal(raw: string, maxDenominator: number): string {
  const norm = normalizeFullWidthAscii(raw).trim();
  if (!norm) return "";
  const slashMatch = norm.match(new RegExp(`(\\d{1,2})\\s*\\/\\s*${maxDenominator}\\b`));
  if (slashMatch) return slashMatch[1];
  const leadingNum = norm.match(/^(\d{1,2})\b/);
  if (leadingNum) {
    const val = Number(leadingNum[1]);
    if (val >= 0 && val <= maxDenominator) return String(val);
  }
  return "";
}

function detectSide(text: string): "right" | "left" | "both" {
  const hasR = /\b(?:rt|r|right)\b/i.test(text);
  const hasL = /\b(?:lt|l|left)\b/i.test(text);
  if (hasR && !hasL) return "right";
  if (hasL && !hasR) return "left";
  return "both";
}

function applyRomToForm(
  form: PtAssessmentFormData,
  romMode: "ROM" | "AROM" | "PROM" | null,
  romText: string,
): boolean {
  const norm = normalizeFullWidthAscii(romText).trim();
  if (!norm) return false;

  // Generic "ROM:" (e.g. "ROM: full") populates BOTH AROM and PROM across Right & Left;
  // explicit "AROM:" populates AROM only; explicit "PROM:" populates PROM only.
  const targetCol: "arom" | "prom" | "both" =
    romMode === "PROM" || (romMode !== "AROM" && /\bPROM\b/i.test(norm) && !/\bAROM\b/i.test(norm))
      ? "prom"
      : romMode === "AROM" || (/\bAROM\b/i.test(norm) && !/\bPROM\b/i.test(norm))
        ? "arom"
        : "both";

  const setCell = (joint: RomMmtJointKey, side: "right" | "left" | "both", val: string) => {
    const clean = val.trim();
    if (!clean) return;
    const fillArom = targetCol === "arom" || targetCol === "both";
    const fillProm = targetCol === "prom" || targetCol === "both";
    if (side === "right" || side === "both") {
      if (fillArom) form.romMmt[joint].rightArom = clean;
      if (fillProm) form.romMmt[joint].rightProm = clean;
    }
    if (side === "left" || side === "both") {
      if (fillArom) form.romMmt[joint].leftArom = clean;
      if (fillProm) form.romMmt[joint].leftProm = clean;
    }
  };

  // Handle "full except Rt hip flex 20' lag"
  const exceptMatch = norm.match(/^(.+?)\s+except\s+(.+)$/i);
  if (exceptMatch) {
    const baseVal = exceptMatch[1].trim();
    const excPart = exceptMatch[2].trim();
    for (const joint of ALL_SIX_JOINTS) {
      setCell(joint, "both", baseVal);
    }
    const excSide = detectSide(excPart);
    const matchedJoint = JOINT_PATTERNS.find((jp) => jp.re.test(excPart));
    if (matchedJoint) {
      const stripped = excPart
        .replace(/\b(?:rt|lt|r|l|right|left|bil|bilateral|b\/l)\b/gi, "")
        .replace(matchedJoint.re, "")
        .replace(/\s+/g, " ")
        .trim();
      setCell(matchedJoint.key, excSide, stripped || excPart);
    } else {
      setCell("others", excSide, excPart);
    }
    return true;
  }

  // Handle simple global statements like "full", "functional", "fairly maintained", "full & painfree"
  const hasSpecificJoint = JOINT_PATTERNS.some((jp) => jp.re.test(norm));
  const hasUlLl = /\b(?:UL|LL)\b/i.test(norm);
  if (!hasSpecificJoint && !hasUlLl && norm.length <= 32) {
    for (const joint of ALL_SIX_JOINTS) {
      setCell(joint, "both", norm);
    }
    return true;
  }

  // Segment-by-segment parsing separated by ';' or newline
  const segments = norm
    .split(/\s*[;\n]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  let matchedAny = false;
  for (const seg of segments) {
    const side = detectSide(seg);
    const jointMatch = JOINT_PATTERNS.find((jp) => jp.re.test(seg));
    if (jointMatch) {
      const detail = seg
        .replace(/\b(?:rt|lt|r|l|right|left|bil|bilateral|b\/l)\b/gi, "")
        .replace(jointMatch.re, "")
        .replace(/^[:：\s-]+/, "")
        .trim();
      setCell(jointMatch.key, side, detail || seg);
      matchedAny = true;
      continue;
    }
    if (/\bUL\b/i.test(seg)) {
      const detail = seg.replace(/^.*\bUL\b\s*[:：]?\s*/i, "").trim();
      for (const j of UPPER_JOINTS) setCell(j, side, detail || seg);
      matchedAny = true;
      continue;
    }
    if (/\bLL\b/i.test(seg)) {
      const detail = seg.replace(/^.*\bLL\b\s*[:：]?\s*/i, "").trim();
      for (const j of LOWER_JOINTS) setCell(j, side, detail || seg);
      matchedAny = true;
      continue;
    }
    setCell("others", side, seg);
    matchedAny = true;
  }
  return matchedAny;
}

function applyPowerToForm(form: PtAssessmentFormData, powerText: string): boolean {
  const norm = normalizeFullWidthAscii(powerText).trim();
  if (!norm) return false;

  // 1. Bilateral 6-joint Stroke Power Picker format
  const strokeGrid = parseStrokePowerText(norm);
  if (strokeGrid) {
    form.romMmt.shoulder.rightMmt = strokeGrid.rUl[0];
    form.romMmt.elbow.rightMmt = strokeGrid.rUl[1];
    form.romMmt.wristFingers.rightMmt = strokeGrid.rUl[2];
    form.romMmt.shoulder.leftMmt = strokeGrid.lUl[0];
    form.romMmt.elbow.leftMmt = strokeGrid.lUl[1];
    form.romMmt.wristFingers.leftMmt = strokeGrid.lUl[2];
    form.romMmt.hip.rightMmt = strokeGrid.rLl[0];
    form.romMmt.knee.rightMmt = strokeGrid.rLl[1];
    form.romMmt.ankleToes.rightMmt = strokeGrid.rLl[2];
    form.romMmt.hip.leftMmt = strokeGrid.lLl[0];
    form.romMmt.knee.leftMmt = strokeGrid.lLl[1];
    form.romMmt.ankleToes.leftMmt = strokeGrid.lLl[2];
    return true;
  }

  const setMmt = (joint: RomMmtJointKey, side: "right" | "left" | "both", val: string) => {
    const clean = val.trim();
    if (!clean) return;
    if (side === "right" || side === "both") form.romMmt[joint].rightMmt = clean;
    if (side === "left" || side === "both") form.romMmt[joint].leftMmt = clean;
  };

  // 2. Single global MMT grade (e.g. "4/5" or "4+")
  if (/^[0-5][+-]?(?:\/5)?$/.test(norm)) {
    for (const j of ALL_SIX_JOINTS) setMmt(j, "both", norm);
    return true;
  }

  // 3. Segment parsing: "UL: 5 ; LL: 4+", "Rt UL 4, Lt UL 5, LL 4-", "Rt hip 3+"
  const segments = norm
    .split(/\s*[;\n,]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  let matchedAny = false;
  for (const seg of segments) {
    const side = detectSide(seg);
    const gradeMatch = seg.match(/([0-5][+-]?(?:\s*-\s*[0-5][+-]?)?(?:\/5)?)\s*$/);
    const grade = gradeMatch ? gradeMatch[1].replace(/\s+/g, "") : "";

    const jointMatch = JOINT_PATTERNS.find((jp) => jp.re.test(seg));
    if (jointMatch && grade) {
      setMmt(jointMatch.key, side, grade);
      matchedAny = true;
      continue;
    }

    if (/\bUL\b/i.test(seg)) {
      const val = grade || seg.replace(/^.*\bUL\b\s*[:：]?\s*/i, "").trim();
      for (const j of UPPER_JOINTS) setMmt(j, side, val);
      matchedAny = true;
      continue;
    }

    if (/\bLL\b/i.test(seg)) {
      const val = grade || seg.replace(/^.*\bLL\b\s*[:：]?\s*/i, "").trim();
      for (const j of LOWER_JOINTS) setMmt(j, side, val);
      matchedAny = true;
      continue;
    }

    // Fallback to Others so no manual power note is dropped
    setMmt("others", side, seg);
    matchedAny = true;
  }

  return matchedAny;
}

function splitSignature(rawSig: string): { name: string; title: string } {
  const clean = rawSig.trim();
  if (!clean) return { name: "", title: "" };
  const parenMatch = clean.match(/^(.+?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (parenMatch) {
    return {
      name: parenMatch[1].trim(),
      title: parenMatch[2].trim(),
    };
  }
  return { name: clean, title: "" };
}

export function mapProgressTextToAssessmentForm(input: {
  caseNo?: string;
  patientName?: string;
  date?: string;
  signature?: string;
  clinicalLines: string[];
}): { form: PtAssessmentFormData; extractedFields: string[] } {
  const form = createEmptyAssessmentForm();
  const extractedFields: string[] = [];

  if (input.caseNo?.trim()) {
    form.caseNo = input.caseNo.trim();
    extractedFields.push("Case No.");
  }
  if (input.patientName?.trim()) {
    form.name = sanitizePatientNameOnly(input.patientName.trim());
    if (form.name) extractedFields.push("Name");
  }
  if (input.date?.trim()) {
    form.date = input.date.trim();
    extractedFields.push("Date");
  }
  if (input.signature?.trim()) {
    const sig = splitSignature(input.signature);
    form.physiotherapist = sig.name;
    form.physiotherapistTitle = sig.title;
    if (sig.name) extractedFields.push("Physiotherapist");
  }

  // Strictly leave Sex & DOB blank per clinician rule
  form.sex = "";
  form.dob = "";
  form.assessmentType = "Intake";

  const sec = parseClinicalLinesIntoSections(input.clinicalLines);

  if (sec.pmh) {
    form.pmh = sec.pmh;
    extractedFields.push("PMH");
  }
  if (sec.co) {
    form.co = sec.co;
    extractedFields.push("C/O");
  }
  if (sec.fallHalfYear) {
    form.fallHistory.halfYear = sec.fallHalfYear;
    extractedFields.push("Fall History (half year)");
  }

  if (applyRomToForm(form, sec.romMode, sec.romText)) {
    extractedFields.push("ROM");
  }
  if (applyPowerToForm(form, sec.powerText)) {
    extractedFields.push("MMT");
  }

  // Respiratory: ONLY SpO2 and LTOT if explicitly present in Progress Note
  const resp = extractRespiratoryFromVitals(sec.vitals);
  if (resp.spo2) {
    form.respiratory.spo2 = resp.spo2;
    extractedFields.push("SpO2");
  }
  if (resp.ltot) {
    form.respiratory.ltot = resp.ltot;
    extractedFields.push("LTOT");
  }

  // Bed mobility
  const turningSource = sec.turning || sec.bedMobility;
  const bridgingSource = sec.bridging || sec.bedMobility;
  if (turningSource) {
    form.functional.bedMobility.turning = parseAssistGrade(turningSource, ["I", "1A", "2A", "D"]);
    if (form.functional.bedMobility.turning.choice) extractedFields.push("Turning");
  }
  if (bridgingSource) {
    form.functional.bedMobility.bridging = parseBridgingGrade(bridgingSource);
    if (form.functional.bedMobility.bridging) extractedFields.push("Bridging");
  }

  // Sitting balance
  const sitStaticSource = sec.sittingStatic || sec.sittingBalance;
  const sitDynamicSource = sec.sittingDynamic || sec.sittingBalance;
  if (sitStaticSource) {
    form.functional.sittingBalance.static = parseBalanceGrade(sitStaticSource);
    if (form.functional.sittingBalance.static) extractedFields.push("Sitting balance (Static)");
  }
  if (sitDynamicSource) {
    form.functional.sittingBalance.dynamic = parseBalanceGrade(sitDynamicSource);
    if (form.functional.sittingBalance.dynamic) extractedFields.push("Sitting balance (Dynamic)");
  }

  // Standing balance
  const standStaticSource = sec.standingStatic || sec.standingBalance;
  const standDynamicSource = sec.standingDynamic || sec.standingBalance;
  if (standStaticSource) {
    form.functional.standingBalance.static = parseBalanceGrade(standStaticSource);
    if (form.functional.standingBalance.static) extractedFields.push("Standing balance (Static)");
  }
  if (standDynamicSource) {
    form.functional.standingBalance.dynamic = parseBalanceGrade(standDynamicSource);
    if (form.functional.standingBalance.dynamic) extractedFields.push("Standing balance (Dynamic)");
  }

  // Transfer
  const lyingSource = sec.lyingToSitting || sec.transfer;
  const bedChairSource = sec.bedToChair || sec.transfer;
  const sitStandSource = sec.sitToStand || sec.transfer;
  if (lyingSource) {
    form.functional.transfer.lyingToSitting = parseAssistGrade(lyingSource, ["I", "S", "1A", "2A", "D"]);
    if (form.functional.transfer.lyingToSitting.choice) extractedFields.push("Lying to sitting");
  }
  if (bedChairSource) {
    form.functional.transfer.bedToChair = parseAssistGrade(bedChairSource, ["I", "S", "1A", "2A", "D"]);
    if (form.functional.transfer.bedToChair.choice) extractedFields.push("Bed to chair");
  }
  if (sitStandSource) {
    form.functional.transfer.sitToStand = parseAssistGrade(sitStandSource, ["I", "S", "1A", "2A", "U"]);
    if (form.functional.transfer.sitToStand.choice) extractedFields.push("Sit to stand");
  }

  // Indoor
  if (sec.indoor) {
    const aid = parseWalkingAid(sec.indoor);
    const assist = parseAssistGrade(sec.indoor, ["I", "S", "1A", "2A", "D"]);
    const stab = parseStabilityGrade(sec.indoor);
    form.functional.indoor = {
      walkingAid: aid,
      assistance: assist,
      stability: stab,
    };
    if (aid || assist.choice || stab) extractedFields.push("Indoor");
  }

  // Outdoor
  if (sec.outdoor) {
    const aid = parseWalkingAid(sec.outdoor);
    const assist = parseAssistGrade(sec.outdoor, ["I", "S", "1A", "2A", "D"]);
    const stab = parseStabilityGrade(sec.outdoor);
    form.functional.outdoor = {
      walkingAid: aid,
      assistance: assist,
      stability: stab,
    };
    if (aid || assist.choice || stab) extractedFields.push("Outdoor");
  }

  // Stairs / Wheelchair / MFAC (only if explicitly present)
  if (sec.stairs) {
    form.functional.stairs = parseAssistGrade(sec.stairs, ["I", "S", "1A", "2A", "U"]);
    if (form.functional.stairs.choice) extractedFields.push("Stairs");
  }
  if (sec.wheelchair) {
    form.functional.wheelchair = parseWheelchairGrade(sec.wheelchair);
    if (form.functional.wheelchair) extractedFields.push("Wheelchair");
  }
  if (sec.mfac) {
    form.functional.mfac = sec.mfac.trim();
    extractedFields.push("MFAC");
  }

  // EMS & Berg Balance Scale — TOTAL SCORE ONLY (sub-items intentionally never filled)
  if (sec.ems) {
    form.emsTotal = parseScoreTotal(sec.ems, 20);
    if (form.emsTotal) extractedFields.push("EMS Total");
  }
  if (sec.bbs) {
    form.bbsTotal = parseScoreTotal(sec.bbs, 56);
    if (form.bbsTotal) extractedFields.push("BBS Total");
  }

  if (sec.specialAssessment) {
    form.specialAssessment = sec.specialAssessment;
    extractedFields.push("Special assessment");
  }

  return { form, extractedFields };
}

export function parseProgressDocxToAssessment(
  docxBytes: Uint8Array,
  sourceFileName = "Progress.docx",
): ParsedProgressNoteSummary {
  const extracted = extractDocxContent(docxBytes, sourceFileName);
  const { form, extractedFields } = mapProgressTextToAssessmentForm({
    caseNo: extracted.caseNo,
    patientName: extracted.patientName,
    date: extracted.date,
    signature: extracted.signature,
    clinicalLines: extracted.clinicalLines,
  });

  return {
    form,
    sourceFileName,
    extractedFields,
    logoBytes: extracted.logoBytes,
    rawLines: extracted.clinicalLines,
  };
}

export function assessmentPdfFilename(input: { caseNo?: string; name?: string; date?: string }): string {
  const cleanCase = sanitizeDocxFilenameSegment(input.caseNo ?? "");
  const cleanName = sanitizeDocxFilenameSegment(sanitizePatientNameOnly(input.name ?? ""));
  const cleanDate = sanitizeDocxFilenameSegment(input.date ?? "") || "undated";
  if (cleanCase && cleanName) {
    return `${cleanCase} ${cleanName} PT Assessment ${cleanDate}.pdf`;
  }
  if (cleanCase) {
    return `${cleanCase} PT Assessment ${cleanDate}.pdf`;
  }
  if (cleanName) {
    return `${cleanName} PT Assessment ${cleanDate}.pdf`;
  }
  return `PT Assessment ${cleanDate}.pdf`;
}
