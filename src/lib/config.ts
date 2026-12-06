export type LocalConfig = {
  progressTitle: string;
  staffName: string;
  staffSignature: string;
  premorbidSpelling: "Premobid" | "Premorbid";
};

export const DEFAULT_PROGRESS_TITLE = "物理治療紀錄";

export function readLocalConfig(raw: string | null | undefined): LocalConfig {
  const parsed = raw ? (JSON.parse(raw) as Partial<LocalConfig>) : {};
  const staffName = parsed.staffName?.trim() ?? "";
  return {
    progressTitle: parsed.progressTitle?.trim() || DEFAULT_PROGRESS_TITLE,
    staffName,
    staffSignature: parsed.staffSignature?.trim() || staffName,
    premorbidSpelling: parsed.premorbidSpelling === "Premorbid" ? "Premorbid" : "Premobid",
  };
}
