import PizZip from "pizzip";
import { describe, expect, it } from "vitest";
import { parseCalendarUploadForDate } from "@/lib/browser/ics";
import {
  bundleBatchProductsZip,
  detectCrossPatientLeaks,
  validateBatchCasesBeforeExport,
} from "@/lib/batch/bundle";
import {
  createDynamicBatchRunner,
  isCancelledAbortError,
  type BatchCaseStageUpdate,
} from "@/lib/batch/runner";
import {
  cloneCaseSessionSnapshot,
  computeSessionPatientIdentityHash,
  createCaseSessionFromEvent,
  createManualCaseSession,
  doesSessionMatchEventIdentity,
  eventSessionKey,
  type CaseSession,
} from "@/lib/batch/state";
import { tasksOnDate } from "@/lib/calendar/tasks";
import { readLocalConfig } from "@/lib/config";
import { visibleText } from "@/lib/docx/ooxml";
import type { EnvInput } from "@/lib/env/check";
import type { CalendarListItem } from "@/lib/workspace/calendar-list";
import { draftProgress } from "@/lib/workspace/draft";
import { exportCaseFiles } from "@/lib/workspace/export-case";
import { emptyFacts } from "@/lib/workspace/facts";
import { completeXaiChatJson } from "@/lib/xai/request";

const TEST_LABELS = [
  "居住情況",
  "PMHx",
  "HPI",
  "C/O",
  "ROM",
  "Power",
  "Indoor",
  "Outdoor",
  "Standing balance (Static)",
  "Standing balance (Dynamic)",
  "MFAC",
  "EMS",
  "Mx",
];

function makeFictionalEvent(params: {
  uid: string;
  start?: string;
  caseNumber: string;
  name: string;
  note: string;
  orgCode?: string;
  address?: string;
}): CalendarListItem {
  const orgCode = params.orgCode ?? "TMH";
  const address = params.address ?? "新界示例邨1座1樓A室";
  return {
    uid: params.uid,
    start: params.start ?? "2026-12-12T01:00:00.000Z",
    title: `${orgCode} L ${params.caseNumber} ${params.name} ${address}`,
    description: params.note,
    orgCode,
    categoryLetter: "L",
    caseNumber: params.caseNumber,
    name: params.name,
    address,
    uncertain: [],
  };
}

function buildFourParallelCases(): CaseSession[] {
  const specs = [
    {
      uid: "u1",
      caseNumber: "26001001S",
      name: "陳甲一",
      diagnosis: "Lt CVA",
      side: "右" as const,
      note: "與太太同住，腳軟無力，室內用四腳叉獨立行，For HBT 6 sessions",
    },
    {
      uid: "u2",
      caseNumber: "26001002S",
      name: "李乙二",
      diagnosis: "#NOF ORIF",
      side: "左" as const,
      note: "獨居公屋，術後左腳無力，室內助行架獨立行，For HBT 8 sessions",
    },
    {
      uid: "u3",
      caseNumber: "26001003S",
      name: "張丙三",
      diagnosis: "Parkinson's disease",
      side: "雙側" as const,
      note: "與兒子同住，行路腳軟，識得自己徒手行出街，For HBT 4 sessions",
    },
    {
      uid: "u4",
      caseNumber: "26001004S",
      name: "黃丁四",
      diagnosis: "Bil knee OA",
      side: "雙側" as const,
      note: "與女傭同住，雙膝退化無力，唔要 HBT，HBT refused",
    },
  ];

  return specs.map((spec) => {
    const sess = createCaseSessionFromEvent({
      event: makeFictionalEvent({
        uid: spec.uid,
        caseNumber: spec.caseNumber,
        name: spec.name,
        note: spec.note,
      }),
      calendarDateIso: "2026-12-12",
      labels: TEST_LABELS,
    });
    sess.facts.diagnosis = spec.diagnosis;
    sess.facts.side = spec.side;
    return sess;
  });
}

describe("5-layer cross-patient isolation & 4-case parallel stress suite", () => {
  it("Layer 1 & 2: deep-clones snapshots and keeps 4 out-of-order concurrent workers 100% isolated across stress rounds", async () => {
    for (let round = 0; round < 10; round += 1) {
      const originalCases = buildFourParallelCases();
      const delaysByCaseNo: Record<string, number> = {
        "26001001S": 35 - (round % 3) * 5,
        "26001002S": 12 + (round % 4) * 3,
        "26001003S": 22 - (round % 2) * 8,
        "26001004S": 4,
      };

      const readyById = new Map<string, Extract<BatchCaseStageUpdate, { stage: "ready" }>>();
      const issuedTokens = new Map<string, string>();

      const runner = createDynamicBatchRunner({
        labels: TEST_LABELS,
        concurrency: 4,
        onCaseRunIssued: (guard) => {
          issuedTokens.set(guard.caseId, guard.runToken);
        },
        draftImpl: async ({ facts, note }) => {
          const waitMs = delaysByCaseNo[facts.caseNumber] ?? 10;
          await new Promise((r) => setTimeout(r, waitMs));
          const living = note.includes("獨居")
            ? "Lives alone in public housing"
            : note.includes("太太")
              ? "Lives with wife"
              : note.includes("兒子")
                ? "Lives with son"
                : "Lives with maid";
          const indoor = note.includes("助行架")
            ? "independent with frame"
            : note.includes("四腳叉")
              ? "independent with quad"
              : "independent without aid";
          const outdoor = note.includes("行出街") ? "independent without aid" : "no attempt";
          const mx = note.includes("HBT refused")
            ? "HBT refused"
            : `Strengthening ex taught; Tag-${facts.caseNumber}`;
          return {
            offline: false,
            fields: [
              { label: "居住情況", content: living, evidenceSnippet: "" },
              { label: "HPI", content: `Dx-${facts.diagnosis}`, evidenceSnippet: "" },
              { label: "C/O", content: "LL weakness", evidenceSnippet: "" },
              { label: "Indoor", content: indoor, evidenceSnippet: "" },
              { label: "Outdoor", content: outdoor, evidenceSnippet: "" },
              { label: "Mx", content: mx, evidenceSnippet: "" },
            ],
          };
        },
        exercisePlanImpl: async ({ facts }) => {
          const waitMs = Math.max(2, (delaysByCaseNo[facts.caseNumber] ?? 8) - 5);
          await new Promise((r) => setTimeout(r, waitMs));
          return {
            offline: false,
            items: [
              {
                name: `運動-${facts.caseNumber}`,
                dose: `每日10次-${facts.side}`,
                blockId: `blk-${facts.caseNumber}`,
                laterality: facts.side === "左" ? "L" : facts.side === "右" ? "R" : "Bilateral",
              },
            ],
          };
        },
        onCaseUpdate: (update) => {
          expect(update.runToken).toBe(issuedTokens.get(update.caseId));
          if (update.stage === "ready") {
            readyById.set(update.caseId, update);
          }
        },
      });

      runner.enqueueCases(originalCases);

      // Mutate caller's original objects mid-flight to prove workers hold zero shared references!
      originalCases[0]!.facts.name = "被污染名字";
      originalCases[0]!.facts.diagnosis = "MUTATED_DX";
      originalCases[0]!.fields[0]!.content = "MUTATED_FIELD";

      const summary = await runner.waitForIdle();
      expect(summary).toEqual({
        total: 4,
        succeeded: 4,
        failed: 0,
        offlineFallback: false,
      });
      expect(readyById.size).toBe(4);

      const pristineCases = buildFourParallelCases();
      const completedSessions: CaseSession[] = pristineCases.map((base) => {
        const res = readyById.get(base.id)!;
        expect(res).toBeDefined();
        expect(res.patientIdentityHash).toBe(computeSessionPatientIdentityHash(base));
        return {
          ...cloneCaseSessionSnapshot(base),
          fields: res.fields,
          exercisePlan: res.exercisePlan,
          batchStage: "ready",
        };
      });

      // Verify Case 1 (Lt CVA, quad)
      expect(completedSessions[0]!.fields.find((f) => f.label === "HPI")?.content).toBe("Dx-Lt CVA");
      expect(completedSessions[0]!.fields.find((f) => f.label === "居住情況")?.content).toContain("wife");
      expect(completedSessions[0]!.exercisePlan?.items[0]?.blockId).toBe("blk-26001001S");

      // Verify Case 2 (#NOF ORIF, frame -> Standing balance forced to poor, EMS ~10-11/20)
      expect(completedSessions[1]!.fields.find((f) => f.label === "HPI")?.content).toBe("Dx-#NOF ORIF");
      expect(completedSessions[1]!.fields.find((f) => f.label === "Standing balance (Static)")?.content).toBe("poor");
      expect(completedSessions[1]!.exercisePlan?.items[0]?.blockId).toBe("blk-26001002S");

      // Verify Case 3 (Outdoor independent walker -> EMS >= 18/20)
      expect(completedSessions[2]!.fields.find((f) => f.label === "HPI")?.content).toBe("Dx-Parkinson's disease");
      expect(completedSessions[2]!.fields.find((f) => f.label === "EMS")?.content).toMatch(/^(?:18|19|20)\/20$/);
      expect(completedSessions[2]!.exercisePlan?.items[0]?.blockId).toBe("blk-26001003S");

      // Verify Case 4 (HBT refused -> empty exercise items)
      expect(completedSessions[3]!.fields.find((f) => f.label === "HPI")?.content).toBe("Dx-Bil knee OA");
      expect(completedSessions[3]!.exercisePlan?.items).toEqual([]);

      // Zero cross-patient leaks across all 4 completed sessions
      expect(detectCrossPatientLeaks(completedSessions)).toEqual([]);
    }
  });

  it("Layer 3: prevents session key collisions on duplicate/missing UIDs and blocks cross-patient session reuse", () => {
    // 1. Two .ics events with the EXACT SAME duplicate UID and start time for two different patients
    const dupIcs = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:duplicate-shared-uid",
      "DTSTART:20261212T090000",
      "SUMMARY:TMH L 26001001S 陳甲一 新界示例邨",
      "DESCRIPTION:第一位病人紀錄",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:duplicate-shared-uid",
      "DTSTART:20261212T090000",
      "SUMMARY:TMH L 26001002S 李乙二 九龍示範邨",
      "DESCRIPTION:第二位病人紀錄",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const parsedIcsEvents = parseCalendarUploadForDate(dupIcs, "2026-12-12");
    expect(parsedIcsEvents).toHaveLength(2);
    const key1 = eventSessionKey(parsedIcsEvents[0]!);
    const key2 = eventSessionKey(parsedIcsEvents[1]!);
    expect(key1).not.toBe(key2);

    // 2. Google Tasks without `id` where Task #0 is later deleted and list re-indexed
    const initialTasksJson = JSON.stringify({
      ok: true,
      tasks: [
        { title: "TMH L 26001001S 陳甲一", notes: "病人甲", due: "2026-12-12T00:00:00.000Z" },
        { title: "TMH L 26001002S 李乙二", notes: "病人乙", due: "2026-12-12T00:00:00.000Z" },
      ],
    });
    const afterDeleteFirstJson = JSON.stringify({
      ok: true,
      tasks: [
        { title: "TMH L 26001002S 李乙二", notes: "病人乙", due: "2026-12-12T00:00:00.000Z" },
      ],
    });

    const beforeTasks = tasksOnDate(initialTasksJson, "2026-12-12");
    const afterTasks = tasksOnDate(afterDeleteFirstJson, "2026-12-12");
    expect(beforeTasks[0]!.uid).not.toBe(beforeTasks[1]!.uid);
    // 李乙二 keeps the exact same deterministic UID even after 陳甲一 (index 0) was deleted!
    expect(afterTasks[0]!.uid).toBe(beforeTasks[1]!.uid);

    // 3. Identity verification blocks reusing a draft if patient name or caseNumber changed
    const sessionA = createCaseSessionFromEvent({
      event: parsedIcsEvents[0]!,
      calendarDateIso: "2026-12-12",
      labels: TEST_LABELS,
    });
    expect(doesSessionMatchEventIdentity(sessionA, parsedIcsEvents[0]!)).toBe(true);
    // Minor address typo edit on the SAME patient still matches
    const editedAddressEvent: CalendarListItem = {
      ...parsedIcsEvents[0]!,
      address: "新界示例邨2座",
      title: "TMH L 26001001S 陳甲一 新界示例邨2座",
    };
    expect(doesSessionMatchEventIdentity(sessionA, editedAddressEvent)).toBe(true);
    // Different patient name or caseNumber MUST return false!
    expect(doesSessionMatchEventIdentity(sessionA, parsedIcsEvents[1]!)).toBe(false);
    expect(
      doesSessionMatchEventIdentity(sessionA, {
        ...parsedIcsEvents[0]!,
        name: "王戊五",
      }),
    ).toBe(false);
  });

  it("Layer 4: aborts in-flight requests on cancelCase / cancelAll / retry and discards stale runToken responses", async () => {
    const cases = buildFourParallelCases();
    const observedSignals = new Map<string, AbortSignal[]>();
    const appliedReadyMessages = new Map<string, string>();
    const errorUpdates: BatchCaseStageUpdate[] = [];

    const staleControls: { release?: () => void } = {};
    let case2Attempt = 0;

    const runner = createDynamicBatchRunner({
      labels: TEST_LABELS,
      concurrency: 4,
      draftImpl: async ({ facts }, options) => {
        const list = observedSignals.get(facts.caseNumber) ?? [];
        if (options?.signal) list.push(options.signal);
        observedSignals.set(facts.caseNumber, list);

        if (facts.caseNumber === "26001002S") {
          case2Attempt += 1;
          if (case2Attempt === 1) {
            // Simulate slow first request that resolves AFTER being cancelled
            await new Promise<void>((resolve) => {
              staleControls.release = resolve;
            });
            return {
              offline: false,
              fields: [{ label: "HPI", content: "STALE_CANCELLED_ATTEMPT_1", evidenceSnippet: "" }],
            };
          }
          return {
            offline: false,
            fields: [{ label: "HPI", content: "FRESH_RETRY_ATTEMPT_2", evidenceSnippet: "" }],
          };
        }

        await new Promise((r) => setTimeout(r, 10));
        return {
          offline: false,
          fields: [{ label: "HPI", content: `OK-${facts.caseNumber}`, evidenceSnippet: "" }],
        };
      },
      exercisePlanImpl: async ({ facts }) => ({
        offline: false,
        items: [{ name: `Ex-${facts.caseNumber}`, dose: "10次", blockId: `b-${facts.caseNumber}` }],
      }),
      onCaseUpdate: (update) => {
        if (update.stage === "error") {
          errorUpdates.push(update);
        }
        if (update.stage === "ready") {
          const hpi = update.fields.find((f) => f.label === "HPI")?.content ?? "";
          appliedReadyMessages.set(update.caseId, hpi);
        }
      },
    });

    runner.enqueueCases(cases);
    // Wait briefly so Case 2 enters attempt 1
    await new Promise((r) => setTimeout(r, 15));

    // Cancel Case 2 mid-flight and immediately re-enqueue a retry!
    const cancelled = runner.cancelCase(cases[1]!.id);
    expect(cancelled).toBe(true);
    const firstSignal = observedSignals.get("26001002S")?.[0];
    expect(firstSignal?.aborted).toBe(true);

    // Re-enqueue Case 2 while attempt 1's promise hasn't even resolved yet
    const reAdded = runner.enqueueCases([cases[1]!]);
    expect(reAdded).toBe(1);

    // Now let stale attempt 1 finish — its stale runToken MUST be dropped!
    staleControls.release?.();

    const summary = await runner.waitForIdle();
    expect(errorUpdates).toEqual([]);
    expect(summary.failed).toBe(0);
    expect(summary.succeeded).toBe(4);
    expect(appliedReadyMessages.get(cases[1]!.id)).toBe("FRESH_RETRY_ATTEMPT_2");

    // Also verify completeXaiChatJson immediately throws AbortError without retrying when signal aborts
    const abortCtrl = new AbortController();
    let xaiCalls = 0;
    const xaiPromise = completeXaiChatJson({
      endpoint: "https://api.x.ai/v1/chat/completions",
      apiKey: "test-key",
      options: {
        model: "grok-4.7",
        messages: [{ role: "user", content: "hi" }],
      },
      maxRetries: 2,
      signal: abortCtrl.signal,
      fetchImpl: async (_url, init) => {
        xaiCalls += 1;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      },
    });
    abortCtrl.abort();
    await expect(xaiPromise).rejects.toSatisfy((err) => isCancelledAbortError(err, abortCtrl.signal));
    expect(xaiCalls).toBe(1);
  });

  it("Layer 5a: enforces XML hard fences and de-identifies historical similar cases in draftProgress prompt", async () => {
    let capturedUserPrompt = "";
    let capturedSystemPrompt = "";
    const env: EnvInput = {
      xaiApiKey: "test-key",
      xaiBaseUrl: "https://api.x.ai/v1",
      xaiModel: "grok-4.7",
    };

    const facts = {
      ...emptyFacts("12.12.2026"),
      caseNumber: "26001001S",
      name: "陳甲一",
      diagnosis: "Stroke",
    };

    await draftProgress({
      facts,
      note: "中風後腳軟無力",
      labels: ["居住情況", "PMHx", "C/O"],
      similarCases: [
        {
          consult: "中風個案：林婆婆 (26009999S) 住九龍示例邨2座5樓C室，電話 91234567，HKID A123456(7)，[病人] 腳無力",
          progress: {
            居住情況: "Lives with daughter at 九龍示例邨2座5樓C室",
            PMHx: "HT, DM, Old CVA",
            "C/O": "LL weakness",
          },
          exercises: [],
        },
      ],
      env,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages: Array<{ role: string; content: string }>;
        };
        capturedSystemPrompt = body.messages.find((m) => m.role === "system")?.content ?? "";
        capturedUserPrompt = body.messages.find((m) => m.role === "user")?.content ?? "";
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    { label: "C/O", content: "LL weakness", evidenceSnippet: "腳軟無力", suggestedOptions: [] },
                  ],
                }),
              },
            },
          ],
        });
      },
    });

    expect(capturedSystemPrompt).toContain("<CURRENT_PATIENT_NOTE_ONLY>");
    expect(capturedSystemPrompt).toContain("<STYLE_EXAMPLES_NEVER_COPY_FACTS>");
    expect(capturedUserPrompt).toContain("<CURRENT_PATIENT_FACTS_ONLY>");
    expect(capturedUserPrompt).toContain("<CURRENT_PATIENT_NOTE_ONLY>\n中風後腳軟無力\n</CURRENT_PATIENT_NOTE_ONLY>");
    expect(capturedUserPrompt).toContain("<STYLE_EXAMPLES_NEVER_COPY_FACTS");
    expect(capturedUserPrompt).toContain('<STYLE_EXAMPLE index="1">');

    // Historical PII and [病人] token MUST be scrubbed from style examples!
    const styleSection = capturedUserPrompt.split("<STYLE_EXAMPLES_NEVER_COPY_FACTS")[1] ?? "";
    expect(styleSection).not.toContain("26009999S");
    expect(styleSection).not.toContain("91234567");
    expect(styleSection).not.toContain("A123456(7)");
    expect(styleSection).not.toContain("林婆婆");
    expect(styleSection).not.toContain("[病人]");
    expect(styleSection).toContain("[範例編號]");
    expect(styleSection).toContain("[範例電話]");
    expect(styleSection).toContain("[範例證件]");
    expect(styleSection).toContain("[範例病人]");
  });

  it("Layer 5b: detects cross-patient name/caseNumber leaks and intercepts contaminated cases before ZIP bundling", async () => {
    const cleanCases = buildFourParallelCases().map((session) => ({
      ...session,
      fields: [
        { label: "HPI", content: `History for ${session.facts.diagnosis}`, evidenceSnippet: "" },
        { label: "C/O", content: "LL weakness", evidenceSnippet: "" },
        { label: "EMS", content: "16/20", evidenceSnippet: "" },
        { label: "Mx", content: "HBT refused", evidenceSnippet: "" },
      ],
    }));

    expect(detectCrossPatientLeaks(cleanCases)).toEqual([]);
    expect(validateBatchCasesBeforeExport(cleanCases)).toEqual([]);

    const config = readLocalConfig(
      JSON.stringify({ progressTitle: "物理治療紀錄", staffSignature: "PT Test" }),
    );
    const realExportAdapter = async (payload: Parameters<NonNullable<Parameters<typeof bundleBatchProductsZip>[0]["exportCaseImpl"]>>[0]) => {
      const res = exportCaseFiles({
        facts: payload.facts,
        fields: payload.fields,
        config,
        template: null,
        progressOnly: true,
        acknowledgeConflict: true,
      });
      if (!res.ok) return { ok: false, error: res.reason };
      return {
        ok: true,
        files: res.files.map((f) => ({
          filename: f.filename,
          base64: Buffer.from(f.bytes).toString("base64"),
        })),
      };
    };

    // 1. Clean 4-case bundle exports all 4 cases with strictly isolated Word contents
    const cleanZipRes = await bundleBatchProductsZip({
      cases: cleanCases,
      isoDate: "2026-12-12",
      exportCaseImpl: realExportAdapter,
    });
    expect(cleanZipRes.errors).toEqual([]);
    expect(cleanZipRes.exportedCaseIds).toHaveLength(4);

    const parsedZip = new PizZip(cleanZipRes.zipBytes);
    const zipNames = Object.keys(parsedZip.files);
    expect(zipNames).toEqual([
      "26001001S 陳甲一 Progress 12.12.2026.docx",
      "26001002S 李乙二 Progress 12.12.2026.docx",
      "26001003S 張丙三 Progress 12.12.2026.docx",
      "26001004S 黃丁四 Progress 12.12.2026.docx",
    ]);
    for (const [idx, docxName] of zipNames.entries()) {
      const docxBytes = parsedZip.file(docxName)!.asUint8Array();
      const text = visibleText(new PizZip(docxBytes).file("word/document.xml")?.asText() ?? "");
      const own = cleanCases[idx]!;
      expect(text).toContain(own.facts.name);
      expect(text).toContain(own.facts.caseNumber);
      for (const [otherIdx, other] of cleanCases.entries()) {
        if (otherIdx === idx) continue;
        expect(text).not.toContain(other.facts.name);
        expect(text).not.toContain(other.facts.caseNumber);
      }
    }

    // 2. Inject a cross-patient leak: Case 2's HPI accidentally contains Case 1's name "陳甲一",
    //    and Case 3's exercise remark accidentally contains Case 4's caseNumber "26001004S"
    const contaminatedCases = cleanCases.map((c) => cloneCaseSessionSnapshot(c));
    contaminatedCases[1]!.fields = contaminatedCases[1]!.fields.map((f) =>
      f.label === "HPI" ? { ...f, content: "Patient 陳甲一 had a fall yesterday" } : f,
    );
    contaminatedCases[2]!.exerciseRemark = "參考 26001004S 運動安排";

    const leaks = detectCrossPatientLeaks(contaminatedCases);
    expect(leaks).toHaveLength(2);
    expect(leaks[0]).toMatchObject({
      caseId: contaminatedCases[1]!.id,
      leakedToken: "陳甲一",
      tokenKind: "name",
    });
    expect(leaks[1]).toMatchObject({
      caseId: contaminatedCases[2]!.id,
      leakedToken: "26001004S",
      tokenKind: "caseNumber",
    });

    const validationIssues = validateBatchCasesBeforeExport(contaminatedCases);
    expect(validationIssues.map((i) => i.caseId)).toEqual([
      contaminatedCases[1]!.id,
      contaminatedCases[2]!.id,
    ]);
    expect(validationIssues[0]?.crossPatientLeaks?.[0]).toContain("陳甲一");
    expect(validationIssues[1]?.crossPatientLeaks?.[0]).toContain("26001004S");

    // bundleBatchProductsZip automatically blocks contaminated cases 2 & 3 while allowing clean cases 1 & 4!
    const guardedZipRes = await bundleBatchProductsZip({
      cases: contaminatedCases,
      isoDate: "2026-12-12",
      exportCaseImpl: realExportAdapter,
    });
    expect(guardedZipRes.exportedCaseIds).toEqual([
      contaminatedCases[0]!.id,
      contaminatedCases[3]!.id,
    ]);
    expect(guardedZipRes.errors).toHaveLength(2);
    expect(guardedZipRes.errors[0]?.error).toContain("防串味攔截");
    expect(guardedZipRes.errors[1]?.error).toContain("防串味攔截");

    // 3. Also blocks filename-level cross-patient contamination even if fields were clean
    const filenameLeakRes = await bundleBatchProductsZip({
      cases: cleanCases.slice(0, 2),
      isoDate: "2026-12-12",
      exportCaseImpl: async (payload) => {
        // Buggy exporter returns Case 1's filename for Case 2!
        const wrongFilename = "26001001S 陳甲一 Progress 12.12.2026.docx";
        const res = await realExportAdapter(payload);
        return {
          ok: true,
          files: (res.files ?? []).map((f) => ({ ...f, filename: wrongFilename })),
        };
      },
    });
    expect(filenameLeakRes.exportedCaseIds).toEqual([cleanCases[0]!.id]);
    expect(filenameLeakRes.errors).toHaveLength(1);
    expect(filenameLeakRes.errors[0]?.caseId).toBe(cleanCases[1]!.id);
    expect(filenameLeakRes.errors[0]?.error).toContain("防串味攔截");

    // Manual ManualCaseSession sanity check
    const manual = createManualCaseSession({
      dottedDate: "12.12.2026",
      labels: TEST_LABELS,
      titleRaw: "TMH L 26008888S 趙己六 新界示例邨",
    });
    expect(manual.patientIdentityHash).toMatch(/^p_/);
  });
});
