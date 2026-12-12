import { describe, expect, it } from "vitest";
import type { EnvInput } from "@/lib/env/check";
import { draftProgress } from "@/lib/workspace/draft";
import { parseExplicitEmsFromNote } from "@/lib/workspace/ems";
import { emptyFacts } from "@/lib/workspace/facts";
import { isHbtRefused } from "@/lib/workspace/hbt";
import { formatPrioritizedNoteForPrompt, splitNoteByRecency } from "@/lib/workspace/note-priority";
import { extractVitalSignFromNote } from "@/lib/workspace/vital-sign";

describe("Consultation note recency weighting (later clinician update overrides earlier copied EMR)", () => {
  it("splits copied EMR top paragraph(s) from later clinician update into lower/HIGHEST prompt blocks", () => {
    const note = [
      "Discharge summary: PMHx HT, DM. On ward BP 152/94 HR 90, walked with frame 1 mild A, EMS 10/20.",
      "",
      "今日家訪更新：１０３／７５　６８，SpO2 98% on RA，室內外用 stick 獨立行，EMS 17/20。",
    ].join("\n");

    const split = splitNoteByRecency(note);
    expect(split.hasRecencySplit).toBe(true);
    expect(split.earlierBackground).toContain("Discharge summary");
    expect(split.latestUpdate).toContain("１０３／７５　６８");

    const promptXml = formatPrioritizedNoteForPrompt(note);
    expect(promptXml).toContain('<EARLIER_NOTE_BACKGROUND priority="lower"');
    expect(promptXml).toContain('<LATEST_CLINICIAN_UPDATE priority="HIGHEST"');
    expect(promptXml.indexOf("<EARLIER_NOTE_BACKGROUND")).toBeLessThan(
      promptXml.indexOf("<LATEST_CLINICIAN_UPDATE"),
    );

    // Single-line / single-paragraph note with an explicit "Today:" line also splits cleanly
    const singleBlock = "Copied EMR: BP 145/88, walked with frame\nToday: BP 116/72 P66, walking with stick";
    const lineSplit = splitNoteByRecency(singleBlock);
    expect(lineSplit.hasRecencySplit).toBe(true);
    expect(lineSplit.earlierBackground).toContain("BP 145/88");
    expect(lineSplit.latestUpdate).toContain("BP 116/72 P66");
  });

  it("extracts the LATEST Vital sign readings instead of stale copied hospital vitals", () => {
    const note = [
      "Admission record: BP 152/94 HR 92, SpO2 93% on LTO2, HT/DM.",
      "",
      "今日家訪：１０３／７５　６８，SpO2 98% on RA。",
    ].join("\n");

    expect(extractVitalSignFromNote(note)).toMatchObject({
      formatted: "BP: 103/75 P68, SpO2 98% on RA",
      hasExplicitReadings: true,
    });

    // If later update records BP only without repeating pulse, do NOT pull old hospital HR from paragraph 1
    const bpOnlyUpdate = [
      "Ward note: BP 150/90 HR 96.",
      "",
      "Today update: BP 118/74",
    ].join("\n");
    expect(extractVitalSignFromNote(bpOnlyUpdate)).toMatchObject({
      formatted: "BP: 118/74",
      hasExplicitReadings: true,
    });

    // If patient was on LTO2 on ward earlier, but later update says weaned off O2 with SpO2 97%, output on RA
    const weanedO2 = [
      "Ward summary: COPD on LTO2, SpO2 92%.",
      "",
      "今日更新：已停氧氣 (weaned off O2)，SpO2 97%。",
    ].join("\n");
    expect(extractVitalSignFromNote(weanedO2)).toMatchObject({
      formatted: "SpO2 97% on RA",
      hasExplicitReadings: true,
    });
  });

  it("uses the LATEST EMS score and chronological HBT decision when earlier medical record conflicts with later update", () => {
    const emsNote = [
      "Ward PT discharge: EMS 10/20.",
      "",
      "今日家訪複評：進步明顯，EMS 17/20。",
    ].join("\n");
    expect(parseExplicitEmsFromNote(emsNote)).toBe(17);

    // Earlier record said refused HBT, later clinician update says For HBT 6 sessions -> NOT refused!
    expect(
      isHbtRefused({
        note: "Referral note: Pt previously refused HBT.\n\n今日家訪：病人及家人同意做 HBT，For HBT 6 sessions。",
      }),
    ).toBe(false);

    // Earlier record said For HBT 6 sessions, later clinician update says refused HBT -> refused!
    expect(
      isHbtRefused({
        note: "Referral: For HBT 6 sessions.\n\n今日家訪：家屬表示唔要 HBT，HBT refused。",
      }),
    ).toBe(true);
  });

  it("wires prioritized XML blocks + system override rules + latest Vital/EMS/balance resolution in draftProgress", async () => {
    let sentSystem = "";
    let sentUser = "";
    const env: EnvInput = {
      xaiApiKey: "test-key",
      xaiBaseUrl: "https://api.x.ai/v1",
      xaiModel: "grok-4.7",
    };

    const note = [
      "Ward summary: PMHx HT, DM. On ward BP 156/92 HR 94, walked with frame, EMS 10/20.",
      "",
      "今日更新：１０３／７５　６８，SpO2 98% on RA，腳軟無力但已識得自己徒手行出街，EMS 18/20。",
    ].join("\n");

    const res = await draftProgress({
      facts: emptyFacts("12.12.2026"),
      note,
      labels: [
        "PMHx",
        "Vital sign",
        "C/O",
        "Standing balance (Static)",
        "Standing balance (Dynamic)",
        "Indoor",
        "Outdoor",
        "EMS",
      ],
      env,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages: Array<{ role: string; content: string }>;
        };
        sentSystem = body.messages.find((m) => m.role === "system")?.content ?? "";
        sentUser = body.messages.find((m) => m.role === "user")?.content ?? "";
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  fields: [
                    { label: "PMHx", content: "HT, DM", evidenceSnippet: "PMHx HT, DM", suggestedOptions: [] },
                    { label: "Vital sign", content: "BP 156/92 HR 94", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "C/O", content: "LL weakness", evidenceSnippet: "腳軟無力", suggestedOptions: [] },
                    { label: "Standing balance (Static)", content: "poor", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "Standing balance (Dynamic)", content: "poor", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "Indoor", content: "", evidenceSnippet: "", suggestedOptions: [] },
                    { label: "Outdoor", content: "independent without aid", evidenceSnippet: "自己徒手行出街", suggestedOptions: [] },
                    { label: "EMS", content: "10/20", evidenceSnippet: "", suggestedOptions: [] },
                  ],
                }),
              },
            },
          ],
        });
      },
    });

    expect(sentSystem).toContain("後半段高權重");
    expect(sentUser).toContain('<EARLIER_NOTE_BACKGROUND priority="lower"');
    expect(sentUser).toContain('<LATEST_CLINICIAN_UPDATE priority="HIGHEST"');

    expect(res.offline).toBe(false);
    if (!res.offline) {
      // Latest Vital sign (103/75 68, SpO2 98% on RA) overrides stale ward BP 156/92!
      expect(res.fields.find((f) => f.label === "Vital sign")?.content).toBe(
        "BP: 103/75 P68, SpO2 98% on RA",
      );
      // Latest EMS (18/20) overrides stale ward EMS 10/20!
      expect(res.fields.find((f) => f.label === "EMS")?.content).toBe("18/20");
      // Stale ward "frame" mention does NOT keep hallucinated Standing balance: poor for today's unaided outdoor walker!
      expect(res.fields.find((f) => f.label === "Standing balance (Static)")?.content).toBe("");
      expect(res.fields.find((f) => f.label === "Indoor")?.content).toBe("independent without aid");
      // Earlier background PMHx (not overridden later) is still preserved!
      expect(res.fields.find((f) => f.label === "PMHx")?.content).toBe("HT, DM");
    }
  });
});
