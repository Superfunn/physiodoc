import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import { sanitizePatientNameOnly } from "@/lib/calendar/title";
import type { BinaryBytes } from "@/lib/docx/bytes";
import { sanitizeDocxFilenameSegment } from "@/lib/docx/progress-core";
import { buildStructuredRemarks } from "@/lib/docx/remarks";
import { generateCleanDocxBuffer } from "@/lib/docx/zip-xml-core";

export { buildStructuredRemarks } from "@/lib/docx/remarks";

export type ExerciseFields = {
  name?: string;
  caseNumber?: string;
  date: string;
  diagnosis?: string;
  side?: string;
  clinicalContext?: string;
  weightBearing?: string;
  assistance?: string;
  bandColor?: string;
  sandbagWeight?: string;
  customRemark?: string;
};

function neutralizeTemplateDelimiters(raw: string): string {
  return raw.replaceAll("{{", "｛｛").replaceAll("}}", "｝｝");
}

export function applyExerciseTemplate(template: BinaryBytes, input: ExerciseFields): Buffer {
  const zip = new PizZip(normalizeExercisePackage(template));
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    delimiters: { start: "{{", end: "}}" },
  });
  doc.render({
    NAME: neutralizeTemplateDelimiters(sanitizePatientNameOnly(input.name ?? "")),
    ICM: neutralizeTemplateDelimiters(input.caseNumber ?? ""),
    DATE: neutralizeTemplateDelimiters(input.date),
    STRUCTURED_REMARKS: (() => {
      const text = neutralizeTemplateDelimiters(buildStructuredRemarks(input));
      return text ? `${text}；` : "";
    })(),
  });
  return generateCleanDocxBuffer(doc.getZip());
}

function normalizeExercisePackage(template: BinaryBytes): Buffer {
  const zip = new PizZip(template);
  const relsFile = zip.file("word/_rels/document.xml.rels");
  let relsXml = relsFile ? relsFile.asText().replace(/^\uFEFF/, "") : "";

  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir) continue;
    if (name.endsWith(".tmp")) {
      const bytes = zip.files[name].asUint8Array();
      const ext = detectMagicExtension(bytes);
      const renamed = name.replace(/\.tmp$/i, `.${ext}`);
      zip.remove(name);
      zip.file(renamed, bytes);
      const baseOld = name.replace(/^word\//i, "");
      const baseNew = renamed.replace(/^word\//i, "");
      relsXml = relsXml.replaceAll(baseOld, baseNew).replaceAll(`/${baseOld}`, `/${baseNew}`);
    }
  }
  if (relsFile) zip.file("word/_rels/document.xml.rels", relsXml);

  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir || !/\.(?:xml|rels)$/i.test(name)) continue;
    let text = zip.files[name].asText().replace(/^\uFEFF/, "");
    if (name === "[Content_Types].xml") {
      text = text.replace(/<Default\b[^>]*\bExtension="tmp"[^>]*\/>/gi, "");
      if (!/\bExtension="png"/i.test(text)) {
        text = text.replace(/<Types\b[^>]*>/, '$&<Default Extension="png" ContentType="image/png"/>');
      }
      if (!/\bExtension="jpeg"/i.test(text)) {
        text = text.replace(/<Types\b[^>]*>/, '$&<Default Extension="jpeg" ContentType="image/jpeg"/>');
      }
    }
    if (name === "word/document.xml" || /^word\/header\d*\.xml$/i.test(name)) {
      text = text.replace(/\bmc:Ignorable="([^"]*)"/g, (_m, list: string) => {
        const cleaned = list
          .split(/\s+/)
          .filter((prefix) => prefix && prefix !== "a14")
          .join(" ");
        return cleaned ? `mc:Ignorable="${cleaned}"` : "";
      });
    }
    if (name === "word/document.xml") {
      let nextDocId = 1;
      text = text
        .replace(/\s+w14:(?:paraId|textId)="[^"]*"/g, "")
        .replace(/<(wp:docPr|pic:cNvPr)\b([^>]*?)\bid="\d+"([^>]*)>/g, (_m, tag: string, before: string, after: string) => {
          const id = nextDocId++;
          return `<${tag}${before}id="${id}"${after}>`;
        });
    }
    zip.file(name, text);
  }
  return generateCleanDocxBuffer(zip);
}

function detectMagicExtension(body: BinaryBytes): string {
  if (body.length >= 4 && body[0] === 0x89 && body[1] === 0x50 && body[2] === 0x4e && body[3] === 0x47) return "png";
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return "jpeg";
  if (body.length >= 4 && body[0] === 0x47 && body[1] === 0x49 && body[2] === 0x46 && body[3] === 0x38) return "gif";
  return "png";
}

export function exerciseFilename(input: { caseNumber?: string; name?: string; date: string }): string {
  const cleanCase = sanitizeDocxFilenameSegment(input.caseNumber ?? "");
  const cleanName = sanitizeDocxFilenameSegment(sanitizePatientNameOnly(input.name ?? ""));
  const cleanDate = sanitizeDocxFilenameSegment(input.date) || "undated";
  if (cleanCase && cleanName) return `${cleanCase} ${cleanName} Exercsie ${cleanDate}.docx`;
  return `Exercsie ${cleanDate}.docx`;
}
