"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import PizZip from "pizzip";
import {
  Archive,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Printer,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { AssessmentFormSheet } from "@/components/assessment/assessment-form-sheet";
import { Button } from "@/components/ui/button";
import {
  assertAssessmentIsolation,
  cloneAssessmentForm,
  purgeCaseFromList,
  type IsolatedAssessmentCase,
} from "@/lib/assessment/isolation";
import {
  assessmentPdfFilename,
  parseProgressDocxToAssessment,
} from "@/lib/assessment/parse-progress-docx";
import {
  createBrowserUnicodeTextRenderer,
  generatePtAssessmentPdf,
} from "@/lib/assessment/pdf-generator";
import type { PtAssessmentFormData } from "@/lib/assessment/types";
import { getBrowserLogoBytes } from "@/lib/browser/assets-db";
import { withBasePath } from "@/lib/runtime/mode";

function createNewId(index: number): string {
  return `assess_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`;
}

function triggerBlobDownload(bytes: Uint8Array, mime: string, fileName: string) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function bytesToBlobUrl(bytes: Uint8Array | null): string | null {
  if (!bytes || bytes.byteLength < 8) return null;
  const isPng =
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: isPng ? "image/png" : "image/jpeg" });
  return URL.createObjectURL(blob);
}

const NOOP_CHANGE = () => {};

export function AssessmentPage() {
  // Pure in-memory state only — zero localStorage/sessionStorage persistence so removed cases never leave a cache behind
  const [cases, setCases] = useState<IsolatedAssessmentCase[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [fallbackLogoBytes, setFallbackLogoBytes] = useState<Uint8Array | null>(null);
  const [bodyChartBytes, setBodyChartBytes] = useState<Uint8Array | null>(null);
  const [dragging, setDragging] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [printScope, setPrintScope] = useState<"single" | "all">("single");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [showRawLines, setShowRawLines] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const bodyChartUrl = useMemo(() => withBasePath("/pt-body-chart.png"), []);

  useEffect(() => {
    let alive = true;
    void getBrowserLogoBytes().then((bytes) => {
      if (alive && bytes) setFallbackLogoBytes(bytes);
    });
    void fetch(bodyChartUrl)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => {
        if (alive && buf && buf.byteLength > 0) {
          setBodyChartBytes(new Uint8Array(buf));
        }
      })
      .catch(() => {
        // Fallback vector chart will be used if fetch fails
      });
    return () => {
      alive = false;
    };
  }, [bodyChartUrl]);

  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintScope("single");
    };
    window.addEventListener("afterprint", handleAfterPrint);
    return () => window.removeEventListener("afterprint", handleAfterPrint);
  }, []);

  const activeCase = useMemo(
    () => (activeId ? cases.find((c) => c.id === activeId) ?? null : cases[0] ?? null),
    [cases, activeId],
  );

  // Per-case isolated logo blob URLs (automatically revoked when cases are removed or unmounted)
  const logoUrlsByCaseId = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of cases) {
      const effectiveBytes = item.logoBytes ?? fallbackLogoBytes;
      const url = bytesToBlobUrl(effectiveBytes);
      if (url) map.set(item.id, url);
    }
    return map;
  }, [cases, fallbackLogoBytes]);

  useEffect(() => {
    return () => {
      for (const url of logoUrlsByCaseId.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [logoUrlsByCaseId]);

  async function handleFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((f) =>
      f.name.toLowerCase().endsWith(".docx"),
    );
    if (files.length === 0) {
      setErrorMessage("請選擇已修改的 Progress Note Word 檔（.docx）。");
      return;
    }

    setErrorMessage("");
    setStatusMessage("");
    const parsedItems: IsolatedAssessmentCase[] = [];
    const errors: string[] = [];

    // Parse each uploaded file strictly in isolation with its own deep-cloned form and byte copies
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const parsed = parseProgressDocxToAssessment(buf, file.name);
        parsedItems.push({
          id: createNewId(i),
          sourceFileName: parsed.sourceFileName,
          form: cloneAssessmentForm(parsed.form),
          extractedFields: [...parsed.extractedFields],
          logoBytes: parsed.logoBytes ? new Uint8Array(parsed.logoBytes) : null,
          rawLines: [...parsed.rawLines],
        });
      } catch (err) {
        errors.push(`${file.name}：${err instanceof Error ? err.message : "無法解析"}`);
      }
    }

    if (parsedItems.length > 0) {
      setCases((prev) => [...prev, ...parsedItems]);
      setActiveId(parsedItems[0].id);
      setStatusMessage(
        `已獨立解析 ${parsedItems.length} 份 Progress Note（每個個案資料完全隔離，空白欄位維持空白）。`,
      );
    }
    if (errors.length > 0) {
      setErrorMessage(errors.join("；"));
    }
  }

  function updateCaseForm(
    targetId: string,
    updater: (prev: PtAssessmentFormData) => PtAssessmentFormData,
  ) {
    setCases((prev) =>
      prev.map((item) =>
        item.id === targetId
          ? { ...item, form: updater(cloneAssessmentForm(item.form)) }
          : item,
      ),
    );
  }

  function removeCase(id: string) {
    setCases((prev) => {
      const { nextCases, nextActiveId } = purgeCaseFromList(prev, id, activeId);
      setActiveId(nextActiveId);
      if (nextCases.length === 0) {
        setShowRawLines(false);
        setStatusMessage("已刪除所有個案並徹底清除暫存資料。");
        setErrorMessage("");
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
      return nextCases;
    });
  }

  function clearAll() {
    setCases([]);
    setActiveId(null);
    setStatusMessage("已徹底清空所有個案與暫存資料。");
    setErrorMessage("");
    setShowRawLines(false);
    setPrintScope("single");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function downloadSinglePdf() {
    if (!activeCase) return;
    setExporting(true);
    setErrorMessage("");
    try {
      const snapshotForm = cloneAssessmentForm(activeCase.form);
      assertAssessmentIsolation({ id: activeCase.id, form: snapshotForm }, cases);

      const pdfBytes = await generatePtAssessmentPdf(snapshotForm, {
        logoBytes: activeCase.logoBytes ?? fallbackLogoBytes,
        bodyChartBytes,
        renderUnicodeTextToPng: createBrowserUnicodeTextRenderer(),
      });
      const fileName = assessmentPdfFilename({
        caseNo: snapshotForm.caseNo,
        name: snapshotForm.name,
        date: snapshotForm.date,
      });
      triggerBlobDownload(pdfBytes, "application/pdf", fileName);
      setStatusMessage(`已下載互動可填 PDF：${fileName}`);
    } catch (err) {
      setErrorMessage(
        `匯出 PDF 失敗：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
    }
  }

  async function downloadBatchZip() {
    if (cases.length === 0) return;
    setExporting(true);
    setErrorMessage("");
    try {
      // Snapshot the entire batch upfront so mid-export UI interactions cannot cause cross-patient drift
      const snapshotList = cases.map((item) => ({
        id: item.id,
        form: cloneAssessmentForm(item.form),
        logoBytes: item.logoBytes ? new Uint8Array(item.logoBytes) : fallbackLogoBytes,
      }));

      for (const snap of snapshotList) {
        assertAssessmentIsolation(snap, snapshotList);
      }

      const zip = new PizZip();
      const renderer = createBrowserUnicodeTextRenderer();
      const usedNames = new Set<string>();

      for (const snap of snapshotList) {
        const pdfBytes = await generatePtAssessmentPdf(snap.form, {
          logoBytes: snap.logoBytes,
          bodyChartBytes,
          renderUnicodeTextToPng: renderer,
        });
        let name = assessmentPdfFilename({
          caseNo: snap.form.caseNo,
          name: snap.form.name,
          date: snap.form.date,
        });
        let suffix = 2;
        while (usedNames.has(name.toLowerCase())) {
          name = name.replace(/\.pdf$/i, ` (${suffix}).pdf`);
          suffix += 1;
        }
        usedNames.add(name.toLowerCase());
        zip.file(name, pdfBytes);
      }

      const zipBytes = zip.generate({
        type: "uint8array",
        compression: "DEFLATE",
      });
      const today = new Date();
      const dStr = `${String(today.getDate()).padStart(2, "0")}.${String(
        today.getMonth() + 1,
      ).padStart(2, "0")}.${today.getFullYear()}`;
      triggerBlobDownload(
        zipBytes,
        "application/zip",
        `PT Assessment Forms ${dStr}.zip`,
      );
      setStatusMessage(`已通過跨個案隔離檢查並批次下載 ${snapshotList.length} 份互動 PDF。`);
    } catch (err) {
      setErrorMessage(
        `批次匯出失敗：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setExporting(false);
    }
  }

  function printSingleCase() {
    if (!activeCase) return;
    setErrorMessage("");
    try {
      assertAssessmentIsolation(activeCase, cases);
      setPrintScope("single");
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.print();
        });
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  function printAllCases() {
    if (cases.length === 0) return;
    setErrorMessage("");
    try {
      for (const item of cases) {
        assertAssessmentIsolation(item, cases);
      }
      setPrintScope("all");
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.print();
        });
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  const hasCases = cases.length > 0 && Boolean(activeCase);

  return (
    <main className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-4 bg-background p-3 text-foreground print:max-w-none print:bg-white print:p-0">
      {/* Top Toolbar (hidden on print) */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card/95 px-3 py-2.5 shadow-sm backdrop-blur print:hidden">
        <Button variant="outline" size="sm" asChild>
          <Link href="/">← 返回 Progress 工作台</Link>
        </Button>

        <div className="mr-auto flex flex-col">
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold">PT Assessment Form 生成器</h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
              <ShieldCheck className="h-3 w-3" />
              零暫存・跨個案完全隔離
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            上傳已修改的 Progress Note（.docx）→ 即時微調 → 單檔／批次下載可填 PDF 或一鍵批次列印全部
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".docx"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) {
              void handleFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />

        <Button
          variant="outline"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload className="mr-1.5 h-4 w-4" />
          上傳 Progress Note (.docx)
        </Button>

        <Button
          size="sm"
          disabled={!hasCases || exporting}
          onClick={() => void downloadSinglePdf()}
        >
          <Download className="mr-1.5 h-4 w-4" />
          {exporting ? "產生 PDF 中…" : "下載此份 PDF"}
        </Button>

        <Button
          variant="outline"
          size="sm"
          disabled={!hasCases || exporting}
          onClick={printSingleCase}
          title="只列印目前畫面上這 1 份 Assessment Form（2 頁 A4）"
        >
          <Printer className="mr-1.5 h-4 w-4" />
          列印此份
        </Button>

        {cases.length > 1 ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={exporting}
              onClick={() => void downloadBatchZip()}
              title="一次過打包下載清單內全部 Assessment Form 互動 PDF (.zip)"
            >
              <Archive className="mr-1.5 h-4 w-4" />
              批次下載全部 ({cases.length})
            </Button>

            <Button
              variant="default"
              size="sm"
              disabled={exporting}
              onClick={printAllCases}
              title={`一次過列印清單內全部 ${cases.length} 份 Assessment Form（共 ${cases.length * 2} 頁 A4）`}
            >
              <Printer className="mr-1.5 h-4 w-4" />
              批次列印全部 ({cases.length})
            </Button>
          </>
        ) : null}

        <Button
          variant="outline"
          size="sm"
          disabled={cases.length === 0}
          onClick={clearAll}
          title="徹底清除全部已上傳個案與暫存資料"
        >
          <Trash2 className="mr-1 h-4 w-4" />
          清空
        </Button>
      </header>

      {/* Upload Dropzone + Case Queue (hidden on print) */}
      <section className="flex flex-col gap-3 print:hidden">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer.files?.length) {
              void handleFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-4 text-center transition-colors ${
            dragging
              ? "border-primary bg-primary/5"
              : "border-border bg-card/60 hover:border-primary/60"
          }`}
        >
          <div className="flex items-center gap-2 text-sm font-medium">
            <FileText className="h-4 w-4 text-primary" />
            <span>拖放或點擊上傳已修改的 Progress Note（.docx，支援單檔或批次多檔）</span>
          </div>
          <p className="text-xs text-muted-foreground">
            預設勾選 Intake・Sex / DOB / Body Chart 留空・Fall History 只填半年・Respiratory 只填已寫之 SpO2 / LTOT・EMS 與 BBS 只填總分・按「×」即刻徹底刪除唔留底
          </p>
        </div>

        {statusMessage ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {statusMessage}
          </div>
        ) : null}

        {errorMessage ? (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
            {errorMessage}
          </div>
        ) : null}

        {/* Multi-case selector strip */}
        {cases.length > 0 ? (
          <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {cases.map((item) => {
                const isSelected = item.id === activeCase?.id;
                const displayTitle =
                  [item.form.caseNo, item.form.name].filter(Boolean).join(" ") ||
                  item.sourceFileName;
                return (
                  <div
                    key={item.id}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                      isSelected
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background hover:bg-muted"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveId(item.id)}
                      className="cursor-pointer font-medium"
                    >
                      {displayTitle}
                    </button>
                    <button
                      type="button"
                      aria-label={`徹底移除 ${displayTitle}`}
                      title="即時刪除此個案及暫存資料"
                      onClick={() => removeCase(item.id)}
                      className="ml-1 rounded p-0.5 opacity-75 hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {activeCase ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-muted-foreground">
                    來源：{activeCase.sourceFileName}
                  </span>
                  <span className="text-muted-foreground">｜</span>
                  <span className="text-muted-foreground">已抽取欄位：</span>
                  {activeCase.extractedFields.length > 0 ? (
                    activeCase.extractedFields.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground"
                      >
                        {tag}
                      </span>
                    ))
                  ) : (
                    <span className="text-amber-700">未偵測到標準欄位，可直接在下方表單填寫</span>
                  )}
                </div>

                {activeCase.rawLines.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowRawLines((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    {showRawLines ? (
                      <>
                        收起 Progress Note 原文 <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        對照 Progress Note 原文 <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                ) : null}
              </div>
            ) : null}

            {showRawLines && activeCase ? (
              <pre className="max-h-48 overflow-auto rounded-lg border border-border bg-muted/50 p-2.5 font-mono text-[11px] leading-relaxed text-foreground">
                {activeCase.rawLines.join("\n")}
              </pre>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Screen Preview: Active case ONLY (hidden during batch-all print) */}
      {activeCase ? (
        <section
          className={`pb-10 print:pb-0 ${printScope === "all" ? "print:hidden" : ""}`}
        >
          <AssessmentFormSheet
            key={activeCase.id}
            data={activeCase.form}
            logoUrl={logoUrlsByCaseId.get(activeCase.id) ?? null}
            bodyChartUrl={bodyChartUrl}
            onChange={(updater) => updateCaseForm(activeCase.id, updater)}
          />
        </section>
      ) : (
        <section className="flex flex-col items-center justify-center rounded-xl border border-border bg-card/70 px-6 py-16 text-center print:hidden">
          <FileText className="mb-3 h-10 w-10 text-muted-foreground/60" />
          <p className="text-sm font-medium text-foreground">
            目前沒有已載入的個案（零暫存狀態）
          </p>
          <p className="mt-1 max-w-md text-xs text-muted-foreground">
            為防止跨病人資料混淆，關閉個案（×）或清空後不會保留任何暫存底稿。請點擊上方「上傳 Progress Note (.docx)」開始生成 PT Assessment Form。
          </p>
        </section>
      )}

      {/* Batch Print Container: renders ALL uploaded cases ONLY during "批次列印全部" */}
      {printScope === "all" && cases.length > 0 ? (
        <section className="hidden print:block">
          {cases.map((item, idx) => (
            <AssessmentFormSheet
              key={`print_${item.id}`}
              data={item.form}
              logoUrl={logoUrlsByCaseId.get(item.id) ?? null}
              bodyChartUrl={bodyChartUrl}
              pageBreakAfter={idx < cases.length - 1}
              onChange={NOOP_CHANGE}
            />
          ))}
        </section>
      ) : null}
    </main>
  );
}
