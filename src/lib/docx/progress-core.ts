import PizZip from "pizzip";
import { sanitizePatientNameOnly } from "@/lib/calendar/title";
import type { BinaryBytes } from "@/lib/docx/bytes";
import { escapeXml } from "@/lib/docx/ooxml";
import { addStandardWordPackageParts, generateCleanDocxBuffer } from "@/lib/docx/zip-xml-core";
import { DEFAULT_PROGRESS_TITLE, readLocalConfig, type LocalConfig } from "@/lib/config";
import { sectionLabel } from "@/lib/skill/filter";

export const DEFAULT_PROGRESS_LABELS = [
  "居住情況",
  "PMHx",
  "HPI",
  "Premobid",
  "近半年跌倒",
  "Vitals",
  "C/O",
  "ROM",
  "Power（右／左）",
  "Bed mobility",
  "Transfer",
  "Sitting balance",
  "MFAC",
  "EMS",
  "Mx",
] as const;

export type ProgressField = {
  label: string;
  content?: string;
};

export type ProgressInput = {
  config?: Partial<LocalConfig>;
  skillMarkdown?: string | null;
  name?: string;
  caseNumber?: string;
  date: string;
  page?: string;
  fields?: ProgressField[];
  logoBytes?: BinaryBytes | null;
};

export function progressLabels(config: LocalConfig, skillMarkdown?: string | null): string[] {
  const fromSkill = skillHeadings(skillMarkdown);
  const labels = fromSkill.length > 0 ? fromSkill : [...DEFAULT_PROGRESS_LABELS];
  return labels.map((label) => (label === "Premobid" || label === "Premorbid" ? config.premorbidSpelling : label));
}

export function buildProgressDocxCore(input: ProgressInput): Buffer {
  const config = readLocalConfig(input.config ? JSON.stringify(input.config) : null);
  const labels = input.fields?.map((field) => field.label) ?? progressLabels(config, input.skillMarkdown);
  const content = new Map((input.fields ?? []).map((field) => [field.label, (field.content ?? "").trim()]));

  const bodyTitle = resolveProgressBodyTitle(config.progressTitle);
  const clinicalParagraphs = buildClinicalParagraphs(labels, content, config.premorbidSpelling);
  const signatureParagraphs = buildSignatureParagraphs(config.staffSignature);
  const logo = input.logoBytes ?? null;
  const logoFormat = logo ? detectLogoFormat(logo) : null;

  const document = buildProgressDocumentXml({
    bodyTitle,
    name: sanitizePatientNameOnly(input.name ?? ""),
    caseNumber: input.caseNumber ?? "",
    page: input.page ?? "1",
    date: input.date,
    clinicalParagraphs,
    signatureParagraphs,
  });

  const zip = baseDocx(document);
  const stdParts = addStandardWordPackageParts(zip);
  zip.file("word/styles.xml", progressStylesXml());
  zip.file("word/header1.xml", progressHeaderXml(Boolean(logoFormat)));
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${stdParts.rootRelationships.join("")}</Relationships>`,
  );

  const docRels = [
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    `<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`,
    ...stdParts.documentRelationships,
  ];
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${docRels.join("")}</Relationships>`,
  );

  const imageDefaults: string[] = [];
  if (logo && logoFormat) {
    const mediaFilename = `image1.${logoFormat.extension}`;
    zip.file(`word/media/${mediaFilename}`, logo);
    zip.file(
      "word/_rels/header1.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaFilename}"/></Relationships>`,
    );
    imageDefaults.push(`<Default Extension="${logoFormat.extension}" ContentType="${logoFormat.contentType}"/>`);
  }

  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
${imageDefaults.join("\n")}
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
${stdParts.contentTypeOverrides.join("\n")}
</Types>`,
  );

  return generateCleanDocxBuffer(zip);
}

function resolveProgressBodyTitle(configured: string): string {
  const trimmed = configured.trim();
  if (!trimmed) return "個案記錄表 (物理治療)";
  if (/信義|ELCHK/i.test(trimmed) && !trimmed.includes("個案記錄表")) {
    return "個案記錄表 (物理治療)";
  }
  if (trimmed === DEFAULT_PROGRESS_TITLE) {
    return `個案記錄表 (${DEFAULT_PROGRESS_TITLE})`;
  }
  return trimmed;
}

type OrderedSlot = {
  key: string;
  spacerAfter?: boolean;
  render: (val: string, premorbidSpelling: string) => string[];
};

export function formatLivingSituation(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/[\u4e00-\u9fff]/.test(trimmed)) return trimmed;
  const deduped = trimmed.replace(/^(?:live\s+)+(?:lives|living|live)\b/i, "Live");
  if (/^(?:live|lives|living)\b/i.test(deduped)) {
    return deduped.replace(/^(?:live|lives|living)\b/i, "Live");
  }
  return `Live ${deduped}`;
}

const CANONICAL_SLOTS: OrderedSlot[] = [
  {
    key: "living",
    spacerAfter: true,
    render: (val) => {
      if (!val) return [""];
      return [formatLivingSituation(val)];
    },
  },
  {
    key: "pmhx",
    spacerAfter: true,
    render: (val) => [`PMHx:${val ? ` ${stripLeadingPrefix(val, "PMHx")}` : ""}`],
  },
  {
    key: "hpi",
    spacerAfter: true,
    render: (val) => [`HPI:${val ? ` ${stripLeadingPrefix(val, "HPI")}` : ""}`],
  },
  {
    key: "premorbid",
    spacerAfter: true,
    render: (val, spelling) => [`${spelling}:${val ? ` ${stripLeadingPrefix(val, spelling)}` : ""}`],
  },
  {
    key: "fall",
    spacerAfter: true,
    render: (val) => [`Hx of fall in recent half year:${val ? ` ${stripLeadingPrefix(val, "Hx of fall in recent half year")}` : ""}`],
  },
  {
    key: "vitals",
    render: (val) => {
      if (!val) return [];
      const cleaned = stripLeadingPrefix(
        stripLeadingPrefix(stripLeadingPrefix(val, "Vital sign"), "Vital signs"),
        "Vitals",
      );
      if (!cleaned) return [];
      const lines = splitLines(cleaned);
      if (lines.length <= 1) return [`Vital sign: ${lines[0] ?? cleaned}`];
      return [`Vital sign: ${lines[0]}`, ...lines.slice(1)];
    },
  },
  {
    key: "co",
    render: (val) => [`C/O:${val ? ` ${stripLeadingPrefix(val, "C/O")}` : ""}`],
  },
  {
    key: "rom",
    render: (val) => [`ROM:${val ? ` ${stripLeadingPrefix(val, "ROM")}` : ""}`],
  },
  {
    key: "power",
    render: (val) => {
      if (!val) return ["Power:"];
      const cleaned = stripLeadingPrefix(val, "Power");
      if (!cleaned) return ["Power:"];
      const lines = splitLines(cleaned);
      if (lines.length <= 1) return [`Power: ${lines[0] ?? cleaned}`];
      return ["Power:", ...lines];
    },
  },
  {
    key: "bed_mobility",
    render: (val) => {
      if (!val) {
        return ["Bed mobility:", "Turning:", "Bridging:"];
      }
      return renderParentWithSubitems("Bed mobility", val);
    },
  },
  {
    key: "transfer",
    render: (val) => renderParentWithSubitems("Transfer", val),
  },
  {
    key: "sitting_balance",
    render: (val) => renderParentWithSubitems("Sitting balance", val),
  },
  {
    key: "standing_balance",
    render: (val) => renderParentWithSubitems("Standing balance", val),
  },
  {
    key: "walking",
    render: (val) => renderWalking(val),
  },
  {
    key: "mfac",
    render: (val) => [`MFAC:${val ? ` ${stripLeadingPrefix(val, "MFAC")}` : ""}`],
  },
  {
    key: "ems",
    render: (val) => (val ? [`EMS: ${stripLeadingPrefix(val, "EMS")}`] : []),
  },
  {
    key: "mx",
    render: (val) => renderMx(val),
  },
];

function classifyLabelKey(label: string): { slot?: string; parent?: string; subLabel?: string } {
  const norm = label.trim().toLowerCase();
  if (norm === "居住情況" || norm.startsWith("live")) return { slot: "living" };
  if (norm === "pmhx") return { slot: "pmhx" };
  if (norm === "hpi") return { slot: "hpi" };
  if (norm === "premobid" || norm === "premorbid") return { slot: "premorbid" };
  if (norm === "近半年跌倒" || norm.startsWith("hx of fall")) return { slot: "fall" };
  if (
    norm === "vital sign" ||
    norm === "vital signs" ||
    norm === "vitals" ||
    norm === "bp" ||
    norm === "spo2"
  ) {
    return { slot: "vitals" };
  }
  if (norm === "c/o") return { slot: "co" };
  if (norm === "rom" || norm === "arom" || norm === "prom") return { slot: "rom" };
  if (norm.startsWith("power") || norm === "mmt") return { slot: "power" };
  if (norm === "bed mobility") return { slot: "bed_mobility" };
  if (norm === "turning") return { parent: "bed_mobility", subLabel: "Turning" };
  if (norm === "bridging") return { parent: "bed_mobility", subLabel: "Bridging" };
  if (norm === "transfer") return { slot: "transfer" };
  if (/^lying\s*<>\s*sitting$/.test(norm)) return { parent: "transfer", subLabel: "Lying<> Sitting" };
  if (/^bed\s*<>\s*chair$/.test(norm)) return { parent: "transfer", subLabel: "Bed<> Chair" };
  if (/^sitting\s*<>\s*standing$/.test(norm)) return { parent: "transfer", subLabel: "Sitting<>Standing" };
  if (norm === "sitting balance") return { slot: "sitting_balance" };
  if (/^sitting\s+balance\s*[\(\-–—:：]?\s*static\)?$/.test(norm)) {
    return { parent: "sitting_balance", subLabel: "Static" };
  }
  if (/^sitting\s+balance\s*[\(\-–—:：]?\s*dynamic\)?$/.test(norm)) {
    return { parent: "sitting_balance", subLabel: "Dynamic" };
  }
  if (norm === "standing balance") return { slot: "standing_balance" };
  if (/^standing\s+balance\s*[\(\-–—:：]?\s*static\)?$/.test(norm)) {
    return { parent: "standing_balance", subLabel: "Static" };
  }
  if (/^standing\s+balance\s*[\(\-–—:：]?\s*dynamic\)?$/.test(norm)) {
    return { parent: "standing_balance", subLabel: "Dynamic" };
  }
  if (norm === "walking") return { slot: "walking" };
  if (norm === "indoor") return { parent: "walking", subLabel: "Indoor" };
  if (norm === "outdoor") return { parent: "walking", subLabel: "Outdoor" };
  if (norm === "mfac") return { slot: "mfac" };
  if (norm === "ems") return { slot: "ems" };
  if (norm === "mx") return { slot: "mx" };
  if (norm === "walking aids suggestion") return { parent: "mx", subLabel: "Walking aids suggestion" };
  return {};
}

function buildClinicalParagraphs(labels: string[], content: Map<string, string>, premorbidSpelling: string): string[] {
  const slotValues = new Map<string, string>();
  const subItems = new Map<string, string[]>();
  const bedSubValues = new Map<string, string>();
  const presentSlots = new Set<string>();
  const extraLines: string[] = [];
  let lastBalanceSlot = "sitting_balance";
  let romHeading: "ROM" | "AROM" | "PROM" = "ROM";

  for (const label of labels) {
    const val = (content.get(label) ?? "").trim();
    const norm = label.trim().toLowerCase();
    if (norm === "arom") romHeading = "AROM";
    else if (norm === "prom") romHeading = "PROM";
    else if (norm === "rom") romHeading = "ROM";
    if (norm === "sitting balance") lastBalanceSlot = "sitting_balance";
    if (norm === "standing balance") lastBalanceSlot = "standing_balance";

    if (norm === "static" || norm === "dynamic") {
      if (val) {
        const list = subItems.get(lastBalanceSlot) ?? [];
        const proper = norm === "static" ? "Static" : "Dynamic";
        list.push(`${proper}: ${stripLeadingPrefix(val, proper)}`);
        subItems.set(lastBalanceSlot, list);
        presentSlots.add(lastBalanceSlot);
      }
      continue;
    }

    const mapped = classifyLabelKey(label);
    if (mapped.slot) {
      presentSlots.add(mapped.slot);
      if (val) {
        const prev = slotValues.get(mapped.slot);
        slotValues.set(mapped.slot, prev ? `${prev}\n${val}` : val);
      }
    } else if (mapped.parent && mapped.subLabel) {
      if (
        mapped.parent === "bed_mobility" ||
        mapped.parent === "sitting_balance" ||
        mapped.parent === "standing_balance"
      ) {
        presentSlots.add(mapped.parent);
      }
      if (mapped.parent === "bed_mobility") {
        bedSubValues.set(mapped.subLabel, val ? stripLeadingPrefix(val, mapped.subLabel) : "");
      }
      if (val) {
        presentSlots.add(mapped.parent);
        const list = subItems.get(mapped.parent) ?? [];
        if (mapped.parent === "mx") {
          const cleaned = stripLeadingPrefix(val, mapped.subLabel);
          list.push(cleaned && cleaned.toLowerCase() !== "done" && cleaned.toLowerCase() !== "yes" ? `${mapped.subLabel}: ${cleaned}` : mapped.subLabel);
        } else {
          list.push(`${mapped.subLabel}: ${stripLeadingPrefix(val, mapped.subLabel)}`);
        }
        subItems.set(mapped.parent, list);
      }
    } else if (val) {
      extraLines.push(`${label}: ${stripLeadingPrefix(val, label)}`);
    }
  }

  const lines: string[] = [];
  for (const slot of CANONICAL_SLOTS) {
    const direct = slotValues.get(slot.key) ?? "";

    if (slot.key === "rom") {
      if (!presentSlots.has("rom") && !direct) {
        continue;
      }
      let effectiveHeading: "ROM" | "AROM" | "PROM" = romHeading;
      const explicitPrefixMatch = direct.match(/^(AROM|PROM|ROM)\s*[:：]\s*(.*)$/i);
      let cleanedRomVal = direct;
      if (explicitPrefixMatch) {
        const matchedHeading = explicitPrefixMatch[1].toUpperCase() as "ROM" | "AROM" | "PROM";
        if (effectiveHeading === "ROM") {
          effectiveHeading = matchedHeading;
        }
        cleanedRomVal = explicitPrefixMatch[2].trim();
      }
      lines.push(`${effectiveHeading}:${cleanedRomVal ? ` ${cleanedRomVal}` : ""}`);
      continue;
    }

    if (slot.key === "bed_mobility") {
      if (!presentSlots.has("bed_mobility") && !direct && bedSubValues.size === 0) {
        continue;
      }
      if (direct) {
        lines.push(`Bed mobility: ${stripLeadingPrefix(direct, "Bed mobility")}`);
      } else {
        const turningVal = bedSubValues.get("Turning") ?? "";
        const bridgingVal = bedSubValues.get("Bridging") ?? "";
        lines.push(
          "Bed mobility:",
          `Turning:${turningVal ? ` ${turningVal}` : ""}`,
          `Bridging:${bridgingVal ? ` ${bridgingVal}` : ""}`,
        );
      }
      continue;
    }

    if (slot.key === "transfer") {
      const subs = subItems.get("transfer") ?? [];
      if (!presentSlots.has("transfer") && !direct && subs.length === 0) {
        continue;
      }
      if (direct) {
        // Clinician manually filled parent Transfer (10% override): output ONLY Transfer, omit sub-items
        lines.push(...renderParentWithSubitems("Transfer", direct));
      } else if (subs.length > 0) {
        lines.push("Transfer:", ...subs);
      } else {
        lines.push("Transfer:");
      }
      continue;
    }

    const subs = subItems.get(slot.key) ?? [];
    const combined = [direct, ...subs].filter(Boolean).join("\n");
    const shouldEmit =
      Boolean(combined) ||
      (presentSlots.has(slot.key) && slot.key !== "vitals" && slot.key !== "ems");

    if (!shouldEmit) continue;

    const rendered = slot.render(combined, premorbidSpelling);
    lines.push(...rendered);
    if (slot.spacerAfter && rendered.length > 0) {
      lines.push("");
    }
  }

  lines.push(...extraLines);
  for (let i = 0; i < 4; i += 1) lines.push("");

  return lines.map((line) => clinicalLineXml(line));
}

function stripLeadingPrefix(val: string, prefix: string): string {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return val.replace(new RegExp(`^${escaped}\\s*[:：]\\s*`, "i"), "").trim();
}

function splitLines(val: string): string[] {
  return val
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function renderParentWithSubitems(title: string, val: string): string[] {
  if (!val) return [`${title}:`];
  const parts = splitLines(stripLeadingPrefix(val, title));
  if (parts.length === 1 && !parts[0].includes(":") && !parts[0].includes("<>") && !parts[0].includes(";")) {
    return [`${title}: ${parts[0]}`];
  }
  const expanded = parts.flatMap((part) =>
    part.includes(";") ? part.split(/\s*;\s*/).filter(Boolean) : [part],
  );
  if (expanded.length === 1 && !expanded[0].includes(":")) {
    return [`${title}: ${expanded[0]}`];
  }
  if (expanded.length > 1 && !expanded[0].includes(":") && !expanded[0].includes("<>")) {
    return [`${title}: ${expanded[0]}`, ...expanded.slice(1)];
  }
  return [`${title}: `, ...expanded];
}

function renderWalking(val: string): string[] {
  if (!val) return ["Walking:"];
  const parts = splitLines(stripLeadingPrefix(val, "Walking"));
  const normalized = parts.map((part) => (/^indoor\s*:/i.test(part) || /^outdoor\s*:/i.test(part) ? part : `Indoor: ${part}`));
  return ["Walking:", ...normalized];
}

function renderMx(val: string): string[] {
  if (!val) return ["Mx:"];
  const parts = splitLines(stripLeadingPrefix(val, "Mx")).flatMap((part) =>
    part
      .split(/\s*;\s*/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (parts.length === 0) return ["Mx:"];
  if (/^walking aids suggestion\b/i.test(parts[0])) {
    return ["Mx:", ...parts];
  }
  return [`Mx:${parts[0]}`, ...parts.slice(1)];
}

const TWO_COLUMN_MMT_LINE_RE = /^((?:R(?:t)?|[0-5-][+-]?(?:\/[0-5-][+-]?){2}))(?:\t|\s{2,})((?:L(?:t)?|[0-5-][+-]?(?:\/[0-5-][+-]?){2}))$/i;

function clinicalLineXml(text: string): string {
  const rPr = `<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:b w:val="0"/><w:bCs w:val="0"/><w:i w:val="0"/><w:iCs w:val="0"/><w:color w:val="222222"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr>`;
  const pBdr = `<w:pBdr><w:top w:val="nil" w:color="000000" w:sz="0" w:space="0"/><w:left w:val="nil" w:color="000000" w:sz="0" w:space="0"/><w:bottom w:val="nil" w:color="000000" w:sz="0" w:space="0"/><w:right w:val="nil" w:color="000000" w:sz="0" w:space="0"/><w:between w:val="nil" w:color="000000" w:sz="0" w:space="0"/></w:pBdr>`;
  const pPr = `<w:pPr><w:widowControl w:val="0"/>${pBdr}${rPr}</w:pPr>`;
  if (!text) return `<w:p>${pPr}</w:p>`;
  const twoCol = text.trim().match(TWO_COLUMN_MMT_LINE_RE);
  if (twoCol) {
    const pPrTabbed = `<w:pPr><w:widowControl w:val="0"/>${pBdr}<w:tabs><w:tab w:val="left" w:pos="2160"/></w:tabs>${rPr}</w:pPr>`;
    return `<w:p>${pPrTabbed}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(twoCol[1])}</w:t></w:r><w:r>${rPr}<w:tab/></w:r><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(twoCol[2])}</w:t></w:r></w:p>`;
  }
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

function buildSignatureParagraphs(staffSignature: string): string[] {
  const rPr = `<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:b w:val="0"/><w:bCs w:val="0"/><w:i w:val="0"/><w:iCs w:val="0"/><w:color w:val="222222"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:eastAsia="zh-TW"/></w:rPr>`;
  const pPr = `<w:pPr><w:widowControl w:val="0"/>${rPr}</w:pPr>`;
  const first = staffSignature
    ? `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(staffSignature)}</w:t></w:r></w:p>`
    : `<w:p>${pPr}</w:p>`;
  const blanks = Array.from({ length: 12 }, () => `<w:p>${pPr}</w:p>`);
  return [first, ...blanks];
}

function buildProgressDocumentXml(params: {
  bodyTitle: string;
  name: string;
  caseNumber: string;
  page: string;
  date: string;
  clinicalParagraphs: string[];
  signatureParagraphs: string[];
}): string {
  const titlePara = `<w:p><w:pPr><w:spacing w:line="500" w:lineRule="exact"/><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體" w:cs="Arial"/><w:b w:val="1"/><w:bCs w:val="1"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體" w:cs="Arial"/><w:b w:val="1"/><w:bCs w:val="1"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr><w:t xml:space="preserve">${escapeXml(params.bodyTitle)}</w:t></w:r></w:p>`;

  const spacerPara = `<w:p><w:pPr><w:spacing w:line="500" w:lineRule="exact"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體" w:cs="Arial"/><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:pPr></w:p>`;

  const rBoldPlain = `<w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b w:val="1"/><w:bCs w:val="1"/></w:rPr>`;
  const rBoldUnder = `<w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b w:val="1"/><w:bCs w:val="1"/><w:u w:val="single"/></w:rPr>`;

  const paddedName = `        ${params.name}        `;
  const paddedCase = `      ${params.caseNumber}        `;
  const paddedPage = `     ${params.page}     `;

  const patientInfoPara = `<w:p><w:pPr><w:widowControl w:val="1"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b w:val="1"/><w:bCs w:val="1"/><w:u w:val="single"/></w:rPr></w:pPr>` +
    `<w:r>${rBoldPlain}<w:t>服務使用者姓名</w:t></w:r>` +
    `<w:r>${rBoldUnder}<w:t xml:space="preserve">:${escapeXml(paddedName)}檔案編號:${escapeXml(paddedCase)}</w:t></w:r>` +
    `<w:r>${rBoldPlain}<w:t>頁:</w:t></w:r>` +
    `<w:r>${rBoldUnder}<w:t xml:space="preserve">${escapeXml(paddedPage)}</w:t></w:r>` +
    `</w:p>`;

  const cellBorders = `<w:tcBorders><w:top w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:left w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:bottom w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:right w:val="single" w:color="auto" w:sz="4" w:space="0"/></w:tcBorders>`;

  const headerRow = `<w:tr><w:trPr><w:trHeight w:val="510"/></w:trPr>` +
    `<w:tc><w:tcPr><w:tcW w:w="1358" w:type="dxa"/>${cellBorders}<w:vAlign w:val="center"/><w:hideMark/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/></w:rPr><w:t>日期</w:t></w:r></w:p></w:tc>` +
    `<w:tc><w:tcPr><w:tcW w:w="6600" w:type="dxa"/>${cellBorders}<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/></w:rPr></w:pPr></w:p></w:tc>` +
    `<w:tc><w:tcPr><w:tcW w:w="1386" w:type="dxa"/>${cellBorders}<w:vAlign w:val="center"/><w:hideMark/></w:tcPr><w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:rFonts w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="新細明體" w:hAnsi="新細明體" w:eastAsia="新細明體"/><w:b/></w:rPr><w:t>職員簽名</w:t></w:r></w:p></w:tc>` +
    `</w:tr>`;

  const dateCell = `<w:tc><w:tcPr><w:tcW w:w="1358" w:type="dxa"/>${cellBorders}</w:tcPr><w:p><w:pPr><w:spacing w:line="259" w:lineRule="auto"/><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/></w:rPr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/></w:rPr><w:t>${escapeXml(params.date)}</w:t></w:r></w:p></w:tc>`;

  const contentCell = `<w:tc><w:tcPr><w:tcW w:w="6600" w:type="dxa"/>${cellBorders}</w:tcPr>${params.clinicalParagraphs.join("")}</w:tc>`;

  const sigCell = `<w:tc><w:tcPr><w:tcW w:w="1386" w:type="dxa"/>${cellBorders}</w:tcPr>${params.signatureParagraphs.join("")}</w:tc>`;

  const dataRow = `<w:tr><w:trPr><w:trHeight w:val="11427" w:hRule="atLeast"/></w:trPr>${dateCell}${contentCell}${sigCell}</w:tr>`;

  const table = `<w:tbl><w:tblPr><w:tblW w:w="9344" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:left w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:bottom w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:right w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:insideH w:val="single" w:color="auto" w:sz="4" w:space="0"/><w:insideV w:val="single" w:color="auto" w:sz="4" w:space="0"/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblLook w:val="01E0"/></w:tblPr><w:tblGrid><w:gridCol w:w="1358"/><w:gridCol w:w="6600"/><w:gridCol w:w="1386"/></w:tblGrid>${headerRow}${dataRow}</w:tbl>`;

  const trailingPara = `<w:p><w:pPr><w:widowControl/></w:pPr></w:p>`;
  const sectPr = `<w:sectPr><w:headerReference w:type="default" r:id="rId6"/><w:pgSz w:w="11906" w:h="16838" w:orient="portrait" w:code="9"/><w:pgMar w:top="1843" w:right="1134" w:bottom="851" w:left="1418" w:header="567" w:footer="595" w:gutter="0"/><w:cols w:space="425"/><w:docGrid w:linePitch="326"/></w:sectPr>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${titlePara}${spacerPara}${patientInfoPara}${table}${trailingPara}${sectPr}</w:body></w:document>`;
}

function progressHeaderXml(includeLogo: boolean): string {
  const logoDrawing = includeLogo
    ? `<w:p><w:pPr><w:pStyle w:val="a3"/></w:pPr><w:r><w:rPr><w:noProof/></w:rPr><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="251657728" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>-114300</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>38100</wp:posOffset></wp:positionV><wp:extent cx="619125" cy="619125"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapThrough wrapText="bothSides"><wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21268"/><wp:lineTo x="21268" y="21268"/><wp:lineTo x="21268" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon></wp:wrapThrough><wp:docPr id="1" name="Picture 1" descr="logo"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="2" name="Picture 1" descr="logo"/><pic:cNvPicPr><a:picLocks noChangeAspect="1" noChangeArrowheads="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr bwMode="auto"><a:xfrm><a:off x="0" y="0"/><a:ext cx="619125" cy="619125"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r></w:p>`
    : `<w:p><w:pPr><w:pStyle w:val="a3"/></w:pPr></w:p>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:tbl>
<w:tblPr>
<w:tblpPr w:leftFromText="180" w:rightFromText="180" w:vertAnchor="text" w:horzAnchor="page" w:tblpX="2313" w:tblpY="182"/>
<w:tblW w:w="8488" w:type="dxa"/>
<w:tblBorders>
<w:right w:val="single" w:color="C0C0C0" w:sz="48" w:space="0"/>
<w:insideH w:val="single" w:color="000000" w:sz="2" w:space="0"/>
</w:tblBorders>
<w:tblLayout w:type="fixed"/>
<w:tblCellMar><w:left w:w="28" w:type="dxa"/><w:right w:w="28" w:type="dxa"/></w:tblCellMar>
<w:tblLook w:val="0000"/>
</w:tblPr>
<w:tblGrid><w:gridCol w:w="8488"/></w:tblGrid>
<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="364" w:hRule="exact"/></w:trPr>
<w:tc><w:tcPr><w:tcW w:w="8488" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>
<w:p><w:pPr><w:ind w:firstLine="240" w:firstLineChars="100"/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="細明體" w:cs="Arial"/><w:bCs/><w:sz w:val="16"/><w:szCs w:val="28"/></w:rPr></w:pPr>
<w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="標楷體" w:hAnsi="標楷體" w:eastAsia="標楷體" w:cs="新細明體"/><w:b/><w:color w:val="000000"/><w:kern w:val="0"/></w:rPr><w:t xml:space="preserve">基 督 教 香 港 信 義 會 長 者 病 人 出 院 家 居 支 援 計 劃</w:t></w:r>
</w:p></w:tc></w:tr>
<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="169"/></w:trPr>
<w:tc><w:tcPr><w:tcW w:w="8488" w:type="dxa"/></w:tcPr>
<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="4832"/></w:tabs><w:rPr><w:rFonts w:eastAsia="標楷體"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:pPr>
<w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="標楷體" w:hAnsi="標楷體" w:eastAsia="標楷體" w:cs="新細明體"/><w:color w:val="000000"/><w:kern w:val="0"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t>ELCHK, Home Support Team of The Integrated Discharge Support Program for Elderly Patients</w:t></w:r>
</w:p></w:tc></w:tr>
</w:tbl>
${logoDrawing}
</w:hdr>`;
}

function progressStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="新細明體" w:cs="Times New Roman"/><w:lang w:val="en-US" w:eastAsia="zh-TW" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>
<w:style w:type="paragraph" w:styleId="a" w:default="1"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:kern w:val="2"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="a0" w:default="1"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>
<w:style w:type="table" w:styleId="a1" w:default="1"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="paragraph" w:styleId="a3"><w:name w:val="header"/><w:basedOn w:val="a"/><w:pPr><w:tabs><w:tab w:val="center" w:pos="4153"/><w:tab w:val="right" w:pos="8306"/></w:tabs><w:snapToGrid w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>
</w:styles>`;
}

function detectLogoFormat(bytes: BinaryBytes): { extension: string; contentType: string } {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { extension: "png", contentType: "image/png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: "jpeg", contentType: "image/jpeg" };
  }
  return { extension: "jpeg", contentType: "image/jpeg" };
}

export function sanitizeDocxFilenameSegment(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
}

export function progressFilename(input: { caseNumber?: string; name?: string; date: string }): string {
  const cleanCase = sanitizeDocxFilenameSegment(input.caseNumber ?? "");
  const cleanName = sanitizeDocxFilenameSegment(sanitizePatientNameOnly(input.name ?? ""));
  const cleanDate = sanitizeDocxFilenameSegment(input.date) || "undated";
  if (cleanCase && cleanName) return `${cleanCase} ${cleanName} Progress ${cleanDate}.docx`;
  return `Progress ${cleanDate}.docx`;
}

export function skillExampleLines(markdown: string | null | undefined): string[] {
  if (!markdown) return [];
  const progress = markdown.split("## Progress")[1]?.split(/\n## /)[0] ?? "";
  const block = progress.split("### 代表句型")[1]?.split(/\n### /)[0] ?? "";
  return [...block.matchAll(/^- (.+)$/gm)]
    .map((match) => match[1].trim())
    .filter((line) => line && line !== "（未達門檻）" && line !== "[數]")
    .slice(0, 12);
}

function skillHeadings(markdown: string | null | undefined): string[] {
  if (!markdown) return [];
  const section = markdown.split("### 主標題骨架")[1]?.split(/\n### /)[0] ?? "";
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const match of section.matchAll(/^\d+\.\s+(.+)$/gm)) {
    const label = sectionLabel(match[1] ?? "");
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

export function baseDocx(documentXml: string): PizZip {
  const zip = new PizZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
  );
  zip.file("word/document.xml", documentXml);
  return zip;
}
