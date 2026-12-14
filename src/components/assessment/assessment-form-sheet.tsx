"use client";

import type { ReactNode } from "react";
import { withBasePath } from "@/lib/runtime/mode";
import {
  ROM_MMT_JOINTS,
  type AssistFieldValue,
  type PtAssessmentFormData,
  type RomMmtJointKey,
  type RomMmtRow,
} from "@/lib/assessment/types";

type Props = {
  data: PtAssessmentFormData;
  logoUrl: string | null;
  bodyChartUrl?: string;
  pageBreakAfter?: boolean;
  readOnly?: boolean;
  onChange: (updater: (prev: PtAssessmentFormData) => PtAssessmentFormData) => void;
};

const EMS_LEFT_ITEMS: Array<{ label: string; scores: number[] }> = [
  { label: "Lying to sitting", scores: [0, 1, 2] },
  { label: "Sitting to lying", scores: [0, 1, 2] },
  { label: "Sitting to standing", scores: [0, 1, 2, 3] },
];

const EMS_RIGHT_ITEMS: Array<{ label: string; scores: number[] }> = [
  { label: "Standing", scores: [0, 1, 2, 3] },
  { label: "Gait", scores: [0, 1, 2, 3] },
  { label: "Timed walk (6m)", scores: [0, 1, 2, 3] },
  { label: "Functional Reach", scores: [0, 2, 4] },
];

const BBS_LEFT_ITEMS = [
  "Sitting to standing",
  "Standing unsupported",
  "Sitting unsupported",
  "Standing to sitting",
  "Transfers",
  "Standing (eyes closed)",
  "Standing (feet together)",
];

const BBS_RIGHT_ITEMS = [
  "Reaching Forward",
  "Pickup object from floor",
  "Turning to look back",
  "Turning 360 degrees",
  "Stepping on stool",
  "Tandem stance",
  "Standing on one foot",
];

function CircleToggle({
  checked,
  label,
  onClick,
}: {
  checked: boolean;
  label?: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex cursor-pointer items-center gap-0.5 rounded px-0.5 text-[11.5px] leading-tight text-black hover:bg-amber-100/70 print:hover:bg-transparent"
    >
      <span
        aria-hidden
        className="inline-flex h-[11px] w-[11px] shrink-0 items-center justify-center rounded-full border border-neutral-800 text-[8px] font-bold leading-none"
      >
        {checked ? "●" : ""}
      </span>
      {label ? <span>{label}</span> : null}
    </button>
  );
}

function StaticCircle({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] leading-tight text-black">
      <span
        aria-hidden
        className="inline-block h-[10px] w-[10px] shrink-0 rounded-full border border-neutral-800"
      />
      <span>{label}</span>
    </span>
  );
}

function UnderlineInput({
  value,
  onChange,
  widthClass = "w-24",
  placeholder = "",
  align = "left",
}: {
  value: string;
  onChange: (val: string) => void;
  widthClass?: string;
  placeholder?: string;
  align?: "left" | "center";
}) {
  return (
    <input
      type="text"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`${widthClass} border-b border-neutral-700 bg-transparent px-1 py-0 text-[11.5px] leading-tight text-black outline-none focus:bg-amber-50/90 print:bg-transparent ${
        align === "center" ? "text-center" : "text-left"
      }`}
    />
  );
}

function AssistControls({
  value,
  hasS,
  terminalChoice,
  onChange,
}: {
  value: AssistFieldValue;
  hasS: boolean;
  terminalChoice: "D" | "U";
  onChange: (next: AssistFieldValue) => void;
}) {
  const toggleChoice = (choice: AssistFieldValue["choice"]) => {
    onChange({ ...value, choice: value.choice === choice ? "" : choice });
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <CircleToggle checked={value.choice === "I"} label="I" onClick={() => toggleChoice("I")} />
      {hasS ? (
        <CircleToggle checked={value.choice === "S"} label="S" onClick={() => toggleChoice("S")} />
      ) : null}
      <span className="inline-flex items-center">
        <CircleToggle checked={value.choice === "1A"} onClick={() => toggleChoice("1A")} />
        <UnderlineInput
          value={value.oneAssistText}
          onChange={(v) => onChange({ ...value, oneAssistText: v, choice: v.trim() ? "1A" : value.choice })}
          widthClass="w-8"
          align="center"
        />
        <span className="text-[11.5px]">A</span>
      </span>
      <span className="inline-flex items-center">
        <CircleToggle checked={value.choice === "2A"} label="2" onClick={() => toggleChoice("2A")} />
        <UnderlineInput
          value={value.twoAssistText}
          onChange={(v) => onChange({ ...value, twoAssistText: v, choice: v.trim() ? "2A" : value.choice })}
          widthClass="w-7"
          align="center"
        />
        <span className="text-[11.5px]">A</span>
      </span>
      <CircleToggle
        checked={value.choice === terminalChoice}
        label={terminalChoice}
        onClick={() => toggleChoice(terminalChoice)}
      />
    </span>
  );
}

export function AssessmentFormSheet({
  data,
  logoUrl,
  bodyChartUrl,
  pageBreakAfter = false,
  onChange,
}: Props) {
  const resolvedBodyChartUrl = bodyChartUrl ?? withBasePath("/pt-body-chart.png");
  const updateRomCell = (joint: RomMmtJointKey, field: keyof RomMmtRow, val: string) => {
    onChange((prev) => ({
      ...prev,
      romMmt: {
        ...prev.romMmt,
        [joint]: {
          ...prev.romMmt[joint],
          [field]: val,
        },
      },
    }));
  };

  return (
    <div
      className="assessment-print-root flex flex-col items-center gap-6 print:gap-0"
      style={{ fontFamily: '"Times New Roman", "PMingLiU", "PingFang HK", serif' }}
    >
      {/* ===================== PAGE 1 (1-2) ===================== */}
      <section className="assessment-a4-page relative flex w-full max-w-[794px] flex-col justify-between border border-neutral-300 bg-white px-9 py-8 text-black shadow-md print:h-[297mm] print:w-[210mm] print:max-w-none print:break-after-page print:border-0 print:px-[12mm] print:py-[10mm] print:shadow-none">
        <div className="flex flex-col gap-3">
          {/* Header box */}
          <div className="grid grid-cols-[1.62fr_1fr] border border-neutral-800">
            <div className="flex items-center gap-3 border-r border-neutral-800 px-3 py-2">
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={logoUrl}
                  alt="ELCHK logo"
                  className="h-14 w-14 shrink-0 object-contain"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-dashed border-neutral-400 text-[9px] text-neutral-500">
                  LOGO
                </div>
              )}
              <div className="min-w-0 leading-snug">
                <p className="text-[13px] font-bold">ELCHK, Home Support Team of The</p>
                <p className="text-[13px] font-bold">Integrated Discharge Support Program for</p>
                <p className="text-[13px] font-bold">Elderly Patients</p>
                <p className="mt-1 text-center text-[13.5px] font-bold">
                  Physiotherapy Assessment Form
                </p>
              </div>
            </div>
            <div className="flex flex-col justify-between gap-1.5 px-2.5 py-2 text-[12px]">
              <div className="flex items-baseline gap-1">
                <span className="shrink-0">Case No.:</span>
                <UnderlineInput
                  value={data.caseNo}
                  onChange={(v) => onChange((p) => ({ ...p, caseNo: v }))}
                  widthClass="flex-1 min-w-0"
                />
              </div>
              <div className="flex items-baseline gap-1">
                <span className="shrink-0">Name:</span>
                <UnderlineInput
                  value={data.name}
                  onChange={(v) => onChange((p) => ({ ...p, name: v }))}
                  widthClass="flex-1 min-w-0"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Sex:</span>
                <CircleToggle
                  checked={data.sex === "M"}
                  label="M"
                  onClick={() => onChange((p) => ({ ...p, sex: p.sex === "M" ? "" : "M" }))}
                />
                <CircleToggle
                  checked={data.sex === "F"}
                  label="F"
                  onClick={() => onChange((p) => ({ ...p, sex: p.sex === "F" ? "" : "F" }))}
                />
                <span className="ml-1">DOB:</span>
                <UnderlineInput
                  value={data.dob}
                  onChange={(v) => onChange((p) => ({ ...p, dob: v }))}
                  widthClass="w-20"
                />
              </div>
            </div>
          </div>

          {/* Assessment Type */}
          <div className="flex flex-wrap items-center gap-4 text-[12px]">
            {(["Intake", "Review", "Re-open", "Incident review"] as const).map((opt) => (
              <CircleToggle
                key={opt}
                checked={data.assessmentType === opt}
                label={opt}
                onClick={() =>
                  onChange((p) => ({
                    ...p,
                    assessmentType: p.assessmentType === opt ? "" : opt,
                  }))
                }
              />
            ))}
          </div>

          {/* PMH, C/O, Fall History + Body Chart */}
          <div className="grid grid-cols-[1.35fr_1fr] gap-3">
            <div className="flex flex-col gap-2.5">
              {/* PMH */}
              <div>
                <div className="flex items-start gap-1 text-[12px]">
                  <span className="shrink-0 pt-0.5">PMH:</span>
                  <textarea
                    rows={3}
                    value={data.pmh}
                    onChange={(e) => onChange((p) => ({ ...p, pmh: e.target.value }))}
                    className="w-full resize-none border-b border-neutral-500 bg-transparent px-1 text-[11.5px] leading-[1.65] outline-none focus:bg-amber-50/90 print:bg-transparent"
                    style={{
                      backgroundImage:
                        "repeating-linear-gradient(to bottom, transparent, transparent 18px, #737373 19px)",
                    }}
                  />
                </div>
              </div>

              {/* C/O */}
              <div>
                <div className="flex items-start gap-1 text-[12px]">
                  <span className="shrink-0 pt-0.5">C/O:</span>
                  <textarea
                    rows={3}
                    value={data.co}
                    onChange={(e) => onChange((p) => ({ ...p, co: e.target.value }))}
                    className="w-full resize-none border-b border-neutral-500 bg-transparent px-1 text-[11.5px] leading-[1.65] outline-none focus:bg-amber-50/90 print:bg-transparent"
                    style={{
                      backgroundImage:
                        "repeating-linear-gradient(to bottom, transparent, transparent 18px, #737373 19px)",
                    }}
                  />
                </div>
              </div>

              {/* Fall History Table */}
              <table className="w-full border-collapse border border-neutral-800 text-[11.5px]">
                <tbody>
                  <tr>
                    <td className="w-24 border border-neutral-800 px-2 py-1 text-center font-bold">
                      Fall History
                    </td>
                    <td className="border border-neutral-800 px-2 py-1">
                      <div className="flex items-baseline gap-1">
                        <span>No. of fall in recent half year</span>
                        <UnderlineInput
                          value={data.fallHistory.halfYear}
                          onChange={(v) =>
                            onChange((p) => ({
                              ...p,
                              fallHistory: { ...p.fallHistory, halfYear: v },
                            }))
                          }
                          widthClass="w-16"
                          align="center"
                        />
                      </div>
                      <div className="mt-0.5 flex items-baseline gap-1">
                        <span>No. of fall in recent year</span>
                        <UnderlineInput
                          value={data.fallHistory.recentYear}
                          onChange={(v) =>
                            onChange((p) => ({
                              ...p,
                              fallHistory: { ...p.fallHistory, recentYear: v },
                            }))
                          }
                          widthClass="w-20"
                          align="center"
                        />
                      </div>
                    </td>
                  </tr>
                  {(
                    [
                      ["Date", "date"],
                      ["Place", "place"],
                      ["Reason", "reason"],
                    ] as const
                  ).map(([label, key]) => (
                    <tr key={key}>
                      <td className="border border-neutral-800 px-2 py-0.5 text-center">{label}</td>
                      <td className="border border-neutral-800 px-1.5 py-0.5">
                        <input
                          type="text"
                          value={data.fallHistory[key]}
                          onChange={(e) =>
                            onChange((p) => ({
                              ...p,
                              fallHistory: { ...p.fallHistory, [key]: e.target.value },
                            }))
                          }
                          className="w-full bg-transparent text-[11.5px] outline-none focus:bg-amber-50/90 print:bg-transparent"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Extracted Original Blank Body Chart */}
            <div className="flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedBodyChartUrl}
                alt="Original physiotherapy body chart"
                className="max-h-[240px] w-full max-w-[260px] object-contain"
              />
            </div>
          </div>

          {/* ROM & MMT Table */}
          <table className="w-full table-fixed border-collapse border border-neutral-800 text-[11.5px]">
            <thead>
              <tr>
                <th
                  rowSpan={2}
                  colSpan={2}
                  className="w-[23%] border border-neutral-800 px-1 py-1 text-center font-bold"
                >
                  ROM &amp; MMT
                </th>
                <th colSpan={3} className="border border-neutral-800 px-1 py-0.5 text-center font-normal">
                  Right
                </th>
                <th colSpan={3} className="border border-neutral-800 px-1 py-0.5 text-center font-normal">
                  Left
                </th>
              </tr>
              <tr>
                {["AROM", "PROM", "MMT", "AROM", "PROM", "MMT"].map((h, i) => (
                  <th
                    key={i}
                    className="border border-neutral-800 px-1 py-0.5 text-center text-[11px] font-normal"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROM_MMT_JOINTS.map((joint, idx) => {
                const row = data.romMmt[joint.key];
                return (
                  <tr key={joint.key} className="h-9">
                    {idx === 0 ? (
                      <td
                        rowSpan={3}
                        className="w-[8.5%] border border-neutral-800 px-1 text-center leading-tight"
                      >
                        Upper Limbs
                      </td>
                    ) : null}
                    {idx === 3 ? (
                      <td
                        rowSpan={3}
                        className="w-[8.5%] border border-neutral-800 px-1 text-center leading-tight"
                      >
                        Lower Limbs
                      </td>
                    ) : null}
                    {joint.group === null ? (
                      <td colSpan={2} className="border border-neutral-800 px-1 text-center">
                        {joint.label}
                      </td>
                    ) : (
                      <td className="w-[14.5%] border border-neutral-800 px-1 text-center leading-tight">
                        {joint.label}
                      </td>
                    )}
                    {(
                      [
                        "rightArom",
                        "rightProm",
                        "rightMmt",
                        "leftArom",
                        "leftProm",
                        "leftMmt",
                      ] as const
                    ).map((colKey) => (
                      <td key={colKey} className="border border-neutral-800 p-0.5 align-middle">
                        <input
                          type="text"
                          value={row[colKey]}
                          onChange={(e) => updateRomCell(joint.key, colKey, e.target.value)}
                          className="w-full bg-transparent px-0.5 text-center text-[11px] outline-none focus:bg-amber-50/90 print:bg-transparent"
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Respiratory Assessment */}
          <div className="flex flex-col gap-1.5 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold">Respiratory assessment:</span>
              {(["Unnecessary", "Necessary"] as const).map((opt) => (
                <CircleToggle
                  key={opt}
                  checked={data.respiratory.status === opt}
                  label={opt}
                  onClick={() =>
                    onChange((p) => ({
                      ...p,
                      respiratory: {
                        ...p.respiratory,
                        status: p.respiratory.status === opt ? "" : opt,
                      },
                    }))
                  }
                />
              ))}
            </div>

            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span>
                LTOT:{" "}
                <UnderlineInput
                  value={data.respiratory.ltot}
                  onChange={(v) =>
                    onChange((p) => ({ ...p, respiratory: { ...p.respiratory, ltot: v } }))
                  }
                  widthClass="w-14"
                  align="center"
                />{" "}
                (L/min)
              </span>
              <span>
                SpO2:{" "}
                <UnderlineInput
                  value={data.respiratory.spo2}
                  onChange={(v) =>
                    onChange((p) => ({ ...p, respiratory: { ...p.respiratory, spo2: v } }))
                  }
                  widthClass="w-12"
                  align="center"
                />{" "}
                %
              </span>
              <span>
                Pulse:{" "}
                <UnderlineInput
                  value={data.respiratory.pulse}
                  onChange={(v) =>
                    onChange((p) => ({ ...p, respiratory: { ...p.respiratory, pulse: v } }))
                  }
                  widthClass="w-12"
                  align="center"
                />{" "}
                /min
              </span>
              <span>
                RR:{" "}
                <UnderlineInput
                  value={data.respiratory.rr}
                  onChange={(v) =>
                    onChange((p) => ({ ...p, respiratory: { ...p.respiratory, rr: v } }))
                  }
                  widthClass="w-12"
                  align="center"
                />{" "}
                /min
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-baseline gap-1">
                <span>Breathing pattern:</span>
                <UnderlineInput
                  value={data.respiratory.breathingPattern}
                  onChange={(v) =>
                    onChange((p) => ({
                      ...p,
                      respiratory: { ...p.respiratory, breathingPattern: v },
                    }))
                  }
                  widthClass="flex-1 min-w-0"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span>Puff:</span>
                {(["Nil", "Volumetric", "AeroChamber"] as const).map((opt) => (
                  <CircleToggle
                    key={opt}
                    checked={data.respiratory.puff === opt}
                    label={opt}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        respiratory: {
                          ...p.respiratory,
                          puff: p.respiratory.puff === opt ? "" : opt,
                        },
                      }))
                    }
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Cough effort:</span>
                {(["Sat", "Fair", "Poor", "N/A"] as const).map((opt) => (
                  <CircleToggle
                    key={opt}
                    checked={data.respiratory.coughEffort === opt}
                    label={opt}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        respiratory: {
                          ...p.respiratory,
                          coughEffort: p.respiratory.coughEffort === opt ? "" : opt,
                        },
                      }))
                    }
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Sputum:</span>
                {(["Nil", "Small", "Fair", "Large"] as const).map((opt) => (
                  <CircleToggle
                    key={opt}
                    checked={data.respiratory.sputum === opt}
                    label={opt}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        respiratory: {
                          ...p.respiratory,
                          sputum: p.respiratory.sputum === opt ? "" : opt,
                        },
                      }))
                    }
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Color:</span>
                {(["N/A", "White", "Yellow", "Green", "Red"] as const).map((opt) => (
                  <CircleToggle
                    key={opt}
                    checked={data.respiratory.color === opt}
                    label={opt}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        respiratory: {
                          ...p.respiratory,
                          color: p.respiratory.color === opt ? "" : opt,
                        },
                      }))
                    }
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span>Viscosity:</span>
                {(["N/A", "Watery", "Thin", "Thick"] as const).map((opt) => (
                  <CircleToggle
                    key={opt}
                    checked={data.respiratory.viscosity === opt}
                    label={opt}
                    onClick={() =>
                      onChange((p) => ({
                        ...p,
                        respiratory: {
                          ...p.respiratory,
                          viscosity: p.respiratory.viscosity === opt ? "" : opt,
                        },
                      }))
                    }
                  />
                ))}
              </div>
            </div>

            <div className="flex items-baseline gap-1">
              <span>Others:</span>
              <UnderlineInput
                value={data.respiratory.others}
                onChange={(v) =>
                  onChange((p) => ({ ...p, respiratory: { ...p.respiratory, others: v } }))
                }
                widthClass="flex-1 min-w-0"
              />
            </div>
          </div>
        </div>

        <footer className="mt-6 flex items-center justify-between pt-2 text-[10.5px]">
          <span>HCS_RPT002a_cc3y_201803</span>
          <span>1-2</span>
        </footer>
      </section>

      {/* ===================== PAGE 2 (2-2) ===================== */}
      <section
        className={`assessment-a4-page relative flex w-full max-w-[794px] flex-col justify-between border border-neutral-300 bg-white px-9 py-8 text-black shadow-md print:h-[297mm] print:w-[210mm] print:max-w-none print:border-0 print:px-[12mm] print:py-[10mm] print:shadow-none ${
          pageBreakAfter ? "print:break-after-page" : ""
        }`}
      >
        <div className="flex flex-col gap-3.5">
          {/* Functional Assessment */}
          <div>
            <p className="mb-1 text-[12px]">
              <span className="font-bold">Functional Assessment</span>{" "}
              <span className="text-[11px]">
                (I: Independent &nbsp; S: Supervision &nbsp; A: Assistant &nbsp; D: Dependent &nbsp; U: Unable)
              </span>
            </p>
            <div className="grid grid-cols-[0.95fr_1.05fr] border border-neutral-800 text-[11.5px]">
              {/* Left Column */}
              <div className="flex flex-col gap-1.5 border-r border-neutral-800 px-2.5 py-2">
                <p className="font-bold underline">Bed mobility</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-14 shrink-0">Turning:</span>
                  <AssistControls
                    value={data.functional.bedMobility.turning}
                    hasS={false}
                    terminalChoice="D"
                    onChange={(next) =>
                      onChange((p) => ({
                        ...p,
                        functional: {
                          ...p.functional,
                          bedMobility: { ...p.functional.bedMobility, turning: next },
                        },
                      }))
                    }
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-14 shrink-0">Bridging:</span>
                  {(["I", "A", "Unable"] as const).map((opt) => (
                    <CircleToggle
                      key={opt}
                      checked={data.functional.bedMobility.bridging === opt}
                      label={opt}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          functional: {
                            ...p.functional,
                            bedMobility: {
                              ...p.functional.bedMobility,
                              bridging: p.functional.bedMobility.bridging === opt ? "" : opt,
                            },
                          },
                        }))
                      }
                    />
                  ))}
                </div>

                <p className="mt-1 font-bold underline">Sitting balance</p>
                {(["static", "dynamic"] as const).map((sub) => (
                  <div key={sub} className="flex flex-wrap items-center gap-2">
                    <span className="w-14 shrink-0 capitalize">{sub}:</span>
                    {(["Sat", "Fair", "Poor", "Unable"] as const).map((opt) => (
                      <CircleToggle
                        key={opt}
                        checked={data.functional.sittingBalance[sub] === opt}
                        label={opt}
                        onClick={() =>
                          onChange((p) => ({
                            ...p,
                            functional: {
                              ...p.functional,
                              sittingBalance: {
                                ...p.functional.sittingBalance,
                                [sub]: p.functional.sittingBalance[sub] === opt ? "" : opt,
                              },
                            },
                          }))
                        }
                      />
                    ))}
                  </div>
                ))}

                <p className="mt-1 font-bold underline">Standing balance</p>
                {(["static", "dynamic"] as const).map((sub) => (
                  <div key={sub} className="flex flex-wrap items-center gap-2">
                    <span className="w-14 shrink-0 capitalize">{sub}:</span>
                    {(["Sat", "Fair", "Poor", "Unable"] as const).map((opt) => (
                      <CircleToggle
                        key={opt}
                        checked={data.functional.standingBalance[sub] === opt}
                        label={opt}
                        onClick={() =>
                          onChange((p) => ({
                            ...p,
                            functional: {
                              ...p.functional,
                              standingBalance: {
                                ...p.functional.standingBalance,
                                [sub]: p.functional.standingBalance[sub] === opt ? "" : opt,
                              },
                            },
                          }))
                        }
                      />
                    ))}
                  </div>
                ))}

                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="font-bold underline">Stairs:</span>
                  <AssistControls
                    value={data.functional.stairs}
                    hasS
                    terminalChoice="U"
                    onChange={(next) =>
                      onChange((p) => ({
                        ...p,
                        functional: { ...p.functional, stairs: next },
                      }))
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold underline">Wheelchair:</span>
                  {(["N/A", "I", "A", "Power W/C"] as const).map((opt) => (
                    <CircleToggle
                      key={opt}
                      checked={data.functional.wheelchair === opt}
                      label={opt}
                      onClick={() =>
                        onChange((p) => ({
                          ...p,
                          functional: {
                            ...p.functional,
                            wheelchair: p.functional.wheelchair === opt ? "" : opt,
                          },
                        }))
                      }
                    />
                  ))}
                </div>

                <div className="flex items-baseline gap-1.5">
                  <span>MFAC:</span>
                  <UnderlineInput
                    value={data.functional.mfac}
                    onChange={(v) =>
                      onChange((p) => ({ ...p, functional: { ...p.functional, mfac: v } }))
                    }
                    widthClass="w-32"
                  />
                </div>
              </div>

              {/* Right Column */}
              <div className="flex flex-col gap-1.5 px-2.5 py-2">
                <p className="font-bold underline">Transfer</p>
                {(
                  [
                    ["Lying to sitting:", "lyingToSitting", "D"],
                    ["Bed to chair:", "bedToChair", "D"],
                    ["Sit to stand:", "sitToStand", "U"],
                  ] as const
                ).map(([label, key, terminal]) => (
                  <div key={key} className="flex flex-wrap items-center gap-1">
                    <span className="w-[82px] shrink-0">{label}</span>
                    <AssistControls
                      value={data.functional.transfer[key]}
                      hasS
                      terminalChoice={terminal}
                      onChange={(next) =>
                        onChange((p) => ({
                          ...p,
                          functional: {
                            ...p.functional,
                            transfer: { ...p.functional.transfer, [key]: next },
                          },
                        }))
                      }
                    />
                  </div>
                ))}

                {(
                  [
                    ["Indoor", "indoor"],
                    ["Outdoor (>20min)", "outdoor"],
                  ] as const
                ).map(([title, key]) => (
                  <div key={key} className="mt-1.5 flex flex-col gap-1">
                    <p className="font-bold underline">{title}</p>
                    <div className="flex items-baseline gap-1">
                      <span className="shrink-0">Walking aid:</span>
                      <UnderlineInput
                        value={data.functional[key].walkingAid}
                        onChange={(v) =>
                          onChange((p) => ({
                            ...p,
                            functional: {
                              ...p.functional,
                              [key]: { ...p.functional[key], walkingAid: v },
                            },
                          }))
                        }
                        widthClass="w-40"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="shrink-0">Assistance:</span>
                      <AssistControls
                        value={data.functional[key].assistance}
                        hasS
                        terminalChoice="D"
                        onChange={(next) =>
                          onChange((p) => ({
                            ...p,
                            functional: {
                              ...p.functional,
                              [key]: { ...p.functional[key], assistance: next },
                            },
                          }))
                        }
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="shrink-0">Stability:</span>
                      {(["Sat", "Fair", "Poor"] as const).map((opt) => (
                        <CircleToggle
                          key={opt}
                          checked={data.functional[key].stability === opt}
                          label={opt}
                          onClick={() =>
                            onChange((p) => ({
                              ...p,
                              functional: {
                                ...p.functional,
                                [key]: {
                                  ...p.functional[key],
                                  stability: p.functional[key].stability === opt ? "" : opt,
                                },
                              },
                            }))
                          }
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Other assessment — EMS & Berg Balance Scale (Total ONLY) */}
          <div className="flex flex-col gap-2.5">
            <p className="text-[12px] font-bold">Other assessment</p>

            {/* EMS Table */}
            <table className="w-full table-fixed border-collapse border border-neutral-800 text-[11.5px]">
              <tbody>
                <tr>
                  <td colSpan={2} className="border border-neutral-800 px-2 py-1">
                    <span>Elderly Mobility Scale (Total:</span>
                    <UnderlineInput
                      value={data.emsTotal}
                      onChange={(v) => onChange((p) => ({ ...p, emsTotal: v }))}
                      widthClass="w-12"
                      align="center"
                    />
                    <span>/20)</span>
                  </td>
                  <td className="w-[24%] border border-neutral-800 px-2 py-1">
                    {EMS_RIGHT_ITEMS[0].label}
                  </td>
                  <td className="w-[26%] border border-neutral-800 px-2 py-1">
                    <div className="flex items-center gap-2">
                      {EMS_RIGHT_ITEMS[0].scores.map((s) => (
                        <StaticCircle key={s} label={String(s)} />
                      ))}
                    </div>
                  </td>
                </tr>
                {EMS_LEFT_ITEMS.map((leftItem, idx) => {
                  const rightItem = EMS_RIGHT_ITEMS[idx + 1];
                  return (
                    <tr key={leftItem.label}>
                      <td className="w-[24%] border border-neutral-800 px-2 py-1">
                        {leftItem.label}
                      </td>
                      <td className="w-[26%] border border-neutral-800 px-2 py-1">
                        <div className="flex items-center gap-2">
                          {leftItem.scores.map((s) => (
                            <StaticCircle key={s} label={String(s)} />
                          ))}
                        </div>
                      </td>
                      <td className="border border-neutral-800 px-2 py-1">{rightItem.label}</td>
                      <td className="border border-neutral-800 px-2 py-1">
                        <div className="flex items-center gap-2">
                          {rightItem.scores.map((s) => (
                            <StaticCircle key={s} label={String(s)} />
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Berg Balance Scale Table */}
            <table className="w-full table-fixed border-collapse border border-neutral-800 text-[11.5px]">
              <tbody>
                <tr>
                  <td colSpan={4} className="border border-neutral-800 px-2 py-1">
                    <span>Berg Balance Scale (Total:</span>
                    <UnderlineInput
                      value={data.bbsTotal}
                      onChange={(v) => onChange((p) => ({ ...p, bbsTotal: v }))}
                      widthClass="w-12"
                      align="center"
                    />
                    <span>/56)</span>
                  </td>
                </tr>
                {BBS_LEFT_ITEMS.map((leftLabel, idx) => (
                  <tr key={leftLabel}>
                    <td className="w-[24%] border border-neutral-800 px-2 py-0.5">{leftLabel}</td>
                    <td className="w-[26%] border border-neutral-800 px-1.5 py-0.5">
                      <div className="flex items-center gap-1.5">
                        {[0, 1, 2, 3, 4].map((s) => (
                          <StaticCircle key={s} label={String(s)} />
                        ))}
                      </div>
                    </td>
                    <td className="w-[24%] border border-neutral-800 px-2 py-0.5">
                      {BBS_RIGHT_ITEMS[idx]}
                    </td>
                    <td className="w-[26%] border border-neutral-800 px-1.5 py-0.5">
                      <div className="flex items-center gap-1.5">
                        {[0, 1, 2, 3, 4].map((s) => (
                          <StaticCircle key={s} label={String(s)} />
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Special assessment */}
          <div className="mt-1 flex items-start gap-1.5 text-[12px]">
            <span className="shrink-0 pt-0.5">Special assessment:</span>
            <textarea
              rows={5}
              value={data.specialAssessment}
              onChange={(e) => onChange((p) => ({ ...p, specialAssessment: e.target.value }))}
              className="w-full resize-none border-b border-neutral-500 bg-transparent px-1 text-[11.5px] leading-[1.9] outline-none focus:bg-amber-50/90 print:bg-transparent"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(to bottom, transparent, transparent 21px, #737373 22px)",
              }}
            />
          </div>

          {/* Signature & Date */}
          <div className="mt-4 flex flex-wrap items-baseline justify-between gap-4 text-[12px]">
            <div className="flex items-baseline gap-1">
              <span>Physiotherapist:</span>
              <UnderlineInput
                value={data.physiotherapist}
                onChange={(v) => onChange((p) => ({ ...p, physiotherapist: v }))}
                widthClass="w-36"
              />
              <span className="ml-2">(</span>
              <input
                type="text"
                value={data.physiotherapistTitle}
                onChange={(e) => onChange((p) => ({ ...p, physiotherapistTitle: e.target.value }))}
                className="w-28 bg-transparent text-center text-[11.5px] outline-none focus:bg-amber-50/90 print:bg-transparent"
              />
              <span>)</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span>Date:</span>
              <UnderlineInput
                value={data.date}
                onChange={(v) => onChange((p) => ({ ...p, date: v }))}
                widthClass="w-32"
                align="center"
              />
            </div>
          </div>
        </div>

        <footer className="mt-6 flex items-center justify-between pt-2 text-[10.5px]">
          <span>HCS_RPT002a_cc3y_201803</span>
          <span>2-2</span>
        </footer>
      </section>
    </div>
  );
}
