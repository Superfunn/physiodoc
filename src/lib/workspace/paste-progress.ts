export type PastedField = {
  label: string;
  content: string;
  evidenceSnippet: string;
  suggestedOptions?: string[];
};

export function parsePastedProgress(text: string, labels: string[]): PastedField[] {
  const balanceSubValues = extractScopedBalanceSubfields(text);
  const found = labels
    .map((label) => ({ label, at: text.indexOf(label) }))
    .filter((item) => item.at >= 0)
    .sort((a, b) => a.at - b.at);
  return labels.map((label) => {
    const index = found.findIndex((item) => item.label === label);
    if (index >= 0) {
      const start = found[index].at + label.length;
      const end = found[index + 1]?.at ?? text.length;
      return {
        label,
        content: text.slice(start, end).replace(/^[\s:：\-—]+/, "").trim(),
        evidenceSnippet: "",
      };
    }
    const scoped = balanceSubValues.get(label.trim().toLowerCase());
    if (scoped) {
      return { label, content: scoped, evidenceSnippet: "" };
    }
    return { label, content: "", evidenceSnippet: "" };
  });
}

function extractScopedBalanceSubfields(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let scope: "sitting" | "standing" | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^sitting\s+balance\b/i.test(line)) {
      scope = "sitting";
      const rest = line.replace(/^sitting\s+balance\s*[:：]?\s*/i, "").trim();
      if (rest && !/^(?:static|dynamic)\b/i.test(rest)) {
        out.set("sitting balance (static)", rest);
      }
      continue;
    }
    if (/^standing\s+balance\b/i.test(line)) {
      scope = "standing";
      const rest = line.replace(/^standing\s+balance\s*[:：]?\s*/i, "").trim();
      if (rest && !/^(?:static|dynamic)\b/i.test(rest)) {
        out.set("standing balance (static)", rest);
      }
      continue;
    }
    const staticMatch = line.match(/^static\s*[:：]\s*(.+)$/i);
    if (staticMatch && scope) {
      out.set(`${scope} balance (static)`, staticMatch[1].trim());
      continue;
    }
    const dynamicMatch = line.match(/^dynamic\s*[:：]\s*(.+)$/i);
    if (dynamicMatch && scope) {
      out.set(`${scope} balance (dynamic)`, dynamicMatch[1].trim());
      continue;
    }
    if (/^[a-z\u4e00-\u9fff][^:：]{0,22}[:：]/i.test(line)) {
      scope = null;
    }
  }
  return out;
}
