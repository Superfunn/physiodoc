import PizZip from "pizzip";
import type { BinaryBytes } from "@/lib/docx/bytes";
import { visibleText } from "@/lib/docx/ooxml";

export type PreflightFacts = {
  caseNumber?: string;
  phone?: string;
};

export type PreflightBlock = {
  file: string;
  rule: "placeholder" | "mask" | "prompt" | "case-number" | "phone";
  excerpt: string;
};

const MASK = /\[病人(?:_\d+)?\]|\[稱謂(?:_\d+)?\]|\[照顧者(?:_\d+)?\]|\[編號\]|\[電話\]|\[證件\]|\[地址\]/;

export function preflightDocx(buffer: BinaryBytes, facts: PreflightFacts = {}): { ok: boolean; blocks: PreflightBlock[] } {
  const zip = new PizZip(buffer);
  const blocks: PreflightBlock[] = [];
  for (const name of Object.keys(zip.files)) {
    if (!/^word\/(?:document|header\d*|footer\d*)\.xml$/.test(name) || zip.files[name].dir) continue;
    const raw = zip.file(name)?.asText() ?? "";
    const separated = raw.replace(/<\/w:(?:p|tc|tr)>/g, "$&<w:t> </w:t>");
    const text = visibleText(separated);
    blocks.push(...blocksIn(name, text, facts));
  }
  return { ok: blocks.length === 0, blocks };
}

function blocksIn(file: string, text: string, facts: PreflightFacts): PreflightBlock[] {
  const blocks: PreflightBlock[] = [];
  const placeholder = text.match(/\{\{[^{}]+\}\}/);
  if (placeholder) blocks.push({ file, rule: "placeholder", excerpt: placeholder[0] });
  const mask = text.match(MASK);
  if (mask) blocks.push({ file, rule: "mask", excerpt: mask[0] });
  if (text.includes("待治療師填寫")) blocks.push({ file, rule: "prompt", excerpt: "待治療師填寫" });
  const residuals = residualIdentifiers(text, facts);
  for (const value of residuals.cases) blocks.push({ file, rule: "case-number", excerpt: value });
  for (const value of residuals.phones) blocks.push({ file, rule: "phone", excerpt: value });
  return blocks;
}

function residualIdentifiers(text: string, facts: PreflightFacts): { cases: string[]; phones: string[] } {
  let cleaned = text;
  cleaned = cleaned.replace(/\d{4}年\d{1,2}月\d{1,2}日/g, " ");
  cleaned = cleaned.replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}/g, " ");
  cleaned = cleaned.replace(/BP\s*\d{2,3}\s*\/\s*\d{2,3}(?:\s*mmHg)?/gi, " ");
  cleaned = cleaned.replace(/SpO2\s*\d{2,3}\s*%/gi, " ");
  cleaned = cleaned.replace(/ROM\s*\d+\s*-\s*\d+\s*°?/gi, " ");
  cleaned = cleaned.replace(/Power\s*\d\s*[+-]?\s*\/\s*\d/gi, " ");
  cleaned = cleaned.replace(/(?:PWB|FWB|NWB|TDWB)\s*\d+\s*%/gi, " ");
  cleaned = cleaned.replace(/\d+(?:\.\d+)?\s*(?:磅|kg|sec|秒|次|下)/gi, " ");
  const ownCase = facts.caseNumber?.replace(/\s+/g, "").toUpperCase();
  if (ownCase) cleaned = cleaned.replaceAll(ownCase, " ");
  const ownPhone = facts.phone?.replace(/\s+/g, "");
  const phones = [...cleaned.matchAll(/(?<!\d)([2-9]\d{7})(?!\d)/g)].map((match) => match[1]).filter((phone) => phone !== ownPhone);
  let withoutPhones = cleaned;
  for (const phone of phones) withoutPhones = withoutPhones.replaceAll(phone, " ");
  const cases = [...withoutPhones.matchAll(/(?<!\d)(\d{5,12}[A-Za-z]?)(?!\d)/g)]
    .map((match) => match[1].toUpperCase())
    .filter((value) => value !== ownCase);
  return { cases: [...new Set(cases)], phones: [...new Set(phones)] };
}
