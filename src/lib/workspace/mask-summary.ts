import { maskForModel, type MaskToken, type PatientIdentity } from "@/lib/pii/mask";

export type MaskSummary = {
  line: string;
  masked: string;
  tokens: MaskToken[];
  leakedName: boolean;
};

export function summariseMask(text: string, identity: PatientIdentity): MaskSummary {
  const result = maskForModel(text, identity);
  const counts = { person: 0, phone: 0, address: 0, other: 0 };
  for (const token of result.tokens) {
    if (/^\[(病人|稱謂|照顧者)/.test(token.token)) counts.person += 1;
    else if (token.token === "[電話]") counts.phone += 1;
    else if (token.token === "[地址]") counts.address += 1;
    else counts.other += 1;
  }
  const parts = [
    counts.person ? `姓名/稱謂(${counts.person}處)` : "",
    counts.phone ? `電話(${counts.phone}處)` : "",
    counts.address ? `地址(${counts.address}處)` : "",
    counts.other ? `編號或證件(${counts.other}處)` : "",
  ].filter(Boolean);
  const leakedName = identity.name.trim().length >= 2 && result.masked.includes(identity.name.trim());
  return {
    line: parts.length > 0 ? `已本機遮罩：${parts.join("、")}` : "這段文字沒有需要遮罩的姓名、電話或地址",
    masked: result.masked,
    tokens: result.tokens,
    leakedName,
  };
}
