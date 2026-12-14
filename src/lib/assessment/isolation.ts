import type { PtAssessmentFormData } from "@/lib/assessment/types";

export type IsolatedAssessmentCase = {
  id: string;
  sourceFileName: string;
  form: PtAssessmentFormData;
  extractedFields: string[];
  logoBytes: Uint8Array | null;
  rawLines: string[];
};

/**
 * Returns a completely independent deep clone of an assessment form so editing,
 * switching tabs, or exporting one patient can never mutate another patient's state.
 */
export function cloneAssessmentForm(form: PtAssessmentFormData): PtAssessmentFormData {
  if (typeof structuredClone === "function") {
    return structuredClone(form);
  }
  return JSON.parse(JSON.stringify(form)) as PtAssessmentFormData;
}

/**
 * Verifies that the target case has a unique ID and does not contain another
 * uploaded patient's distinct Case No. or Name leaked across batch boundaries.
 */
export function assertAssessmentIsolation(
  target: Pick<IsolatedAssessmentCase, "id" | "form">,
  allCases: Array<Pick<IsolatedAssessmentCase, "id" | "form">>,
): void {
  const duplicateIdCount = allCases.filter((c) => c.id === target.id).length;
  if (duplicateIdCount > 1) {
    throw new Error("偵測到重複的個案識別碼，已中止匯出以防止資料混淆。");
  }

  const targetCaseNo = target.form.caseNo.trim();
  const targetName = target.form.name.trim();
  const searchableFields = [
    target.form.pmh,
    target.form.co,
    target.form.specialAssessment,
  ]
    .join("\n")
    .trim();

  for (const other of allCases) {
    if (other.id === target.id) continue;
    const otherCaseNo = other.form.caseNo.trim();
    const otherName = other.form.name.trim();

    if (otherCaseNo && otherCaseNo.length >= 4 && otherCaseNo !== targetCaseNo) {
      if (targetCaseNo === otherCaseNo || searchableFields.includes(otherCaseNo)) {
        throw new Error(
          `跨個案隔離檢查攔截：個案「${targetCaseNo || targetName || target.id}」疑似混入另一位個案編號（${otherCaseNo}），已中止匯出。`,
        );
      }
    }

    if (otherName && otherName.length >= 2 && otherName !== targetName) {
      if (searchableFields.includes(otherName)) {
        throw new Error(
          `跨個案隔離檢查攔截：個案「${targetCaseNo || targetName || target.id}」內容疑似混入另一位個案姓名，已中止匯出。`,
        );
      }
    }
  }
}

/**
 * Removes a case by ID and returns a fresh list plus the next valid activeId (or null when empty).
 */
export function purgeCaseFromList<T extends { id: string }>(
  cases: T[],
  idToRemove: string,
  currentActiveId: string | null,
): { nextCases: T[]; nextActiveId: string | null } {
  const nextCases = cases.filter((item) => item.id !== idToRemove);
  if (nextCases.length === 0) {
    return { nextCases: [], nextActiveId: null };
  }
  if (currentActiveId === idToRemove || !nextCases.some((c) => c.id === currentActiveId)) {
    return { nextCases, nextActiveId: nextCases[0].id };
  }
  return { nextCases, nextActiveId: currentActiveId };
}
