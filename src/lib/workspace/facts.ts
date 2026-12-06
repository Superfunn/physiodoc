import type { PatientSide, WeightBearing } from "@/lib/consistency/check";

export type CaseFacts = {
  orgCode: string;
  categoryLetter: string;
  caseNumber: string;
  name: string;
  date: string;
  address: string;
  diagnosis: string;
  surgeryDate: string;
  side: PatientSide;
  weightBearing: WeightBearing;
  contraindications: string;
  assistance: string;
};

export const SIDE_CYCLE: PatientSide[] = ["未指定", "左", "右", "雙側"];
export const WEIGHT_CYCLE: WeightBearing[] = ["未指定", "NWB", "TDWB", "PWB", "FWB"];

export function emptyFacts(date = ""): CaseFacts {
  return {
    orgCode: "",
    categoryLetter: "",
    caseNumber: "",
    name: "",
    date,
    address: "",
    diagnosis: "",
    surgeryDate: "",
    side: "未指定",
    weightBearing: "未指定",
    contraindications: "",
    assistance: "",
  };
}

export function todayInHongKong(now = new Date()): { iso: string; dotted: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  return { iso: `${year}-${month}-${day}`, dotted: `${day}.${month}.${year}` };
}

export function isoToDotted(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export function nextInCycle<T extends string>(values: readonly T[], current: T): T {
  const index = values.indexOf(current);
  return values[(index + 1) % values.length] ?? values[0];
}
