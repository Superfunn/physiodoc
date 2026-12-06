const FREQUENCY =
  /跟進節數|共幾次|總節數|總次數|每週頻率|共\s*[0-9０-９一二三四五六七八九十]+\s*[次節]|跟進\s*[0-9０-９一二三四五六七八九十]+\s*節|每星期\s*[0-9０-９一二三四五六七八九十]+\s*次|每週\s*[0-9０-９一二三四五六七八九十]+\s*次|\d+\s*\/\s*wk/i;

const CONCLUSION = /vitals\s+stable|無跌倒|正常/i;

export function isDroppedStyleLine(line: string): boolean {
  return FREQUENCY.test(line) || CONCLUSION.test(line);
}

export function classifyLine(line: string): "drop" | "heading" | "sentence" {
  const trimmed = line.trim();
  if (!trimmed || isDroppedStyleLine(trimmed)) return "drop";
  if (sectionLabel(trimmed)) return "heading";
  return "sentence";
}

export function sectionLabel(line: string): string | null {
  const trimmed = line.trim().replace(/\s+/g, " ");
  if (!trimmed || isDroppedStyleLine(trimmed) || /[。！？]/.test(trimmed)) return null;
  const colon = trimmed.indexOf(":");
  const label = (colon >= 0 ? trimmed.slice(0, colon) : trimmed).trim();
  if (!label || label.length > 24 || /\d/.test(label)) return null;
  if (label === "日期" || label === "職員簽名" || label === "職員姓名" || label.includes("個案記錄表")) return null;
  if (/^[A-Z][a-z]+ [A-Z][a-z]+$/.test(label)) return null;
  if (colon < 0 && !/[\u4e00-\u9fff]/.test(label)) {
    const words = label.split(" ");
    const last = words[words.length - 1] ?? "";
    if (words.length > 3 || /^Live$/i.test(words[0] ?? "") || /^(alone|refused|done|taught|independent|full|fair|poor|sat|sitter|nil|once)$/i.test(last)) {
      return null;
    }
  }
  return label;
}

export function blankVariableBits(line: string): string {
  return line
    .replace(/\d{4}年\d{1,2}月\d{1,2}日/g, "[日期]")
    .replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}/g, "[日期]")
    .replace(/\d+(?:\.\d+)?/g, "[數]");
}
