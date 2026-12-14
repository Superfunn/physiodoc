export type AssessmentType = "Intake" | "Review" | "Re-open" | "Incident review" | "";

export type RomMmtJointKey =
  | "shoulder"
  | "elbow"
  | "wristFingers"
  | "hip"
  | "knee"
  | "ankleToes"
  | "others";

export const ROM_MMT_JOINTS: Array<{
  key: RomMmtJointKey;
  group: "Upper Limbs" | "Lower Limbs" | null;
  label: string;
}> = [
  { key: "shoulder", group: "Upper Limbs", label: "Shoulder" },
  { key: "elbow", group: "Upper Limbs", label: "Elbow" },
  { key: "wristFingers", group: "Upper Limbs", label: "Wrist & Fingers" },
  { key: "hip", group: "Lower Limbs", label: "Hip" },
  { key: "knee", group: "Lower Limbs", label: "Knee" },
  { key: "ankleToes", group: "Lower Limbs", label: "Ankle & Toes" },
  { key: "others", group: null, label: "Others" },
];

export type RomMmtRow = {
  rightArom: string;
  rightProm: string;
  rightMmt: string;
  leftArom: string;
  leftProm: string;
  leftMmt: string;
};

export type AssistGradeOption = "I" | "S" | "1A" | "2A" | "D" | "U" | "";

export type AssistFieldValue = {
  choice: AssistGradeOption;
  oneAssistText: string;
  twoAssistText: string;
};

export type BalanceOption = "Sat" | "Fair" | "Poor" | "Unable" | "";
export type StabilityOption = "Sat" | "Fair" | "Poor" | "";
export type BridgingOption = "I" | "A" | "Unable" | "";
export type WheelchairOption = "N/A" | "I" | "A" | "Power W/C" | "";

export type RespiratoryStatus = "Unnecessary" | "Necessary" | "";
export type RespiratoryPuff = "Nil" | "Volumetric" | "AeroChamber" | "";
export type RespiratoryCough = "Sat" | "Fair" | "Poor" | "N/A" | "";
export type RespiratorySputum = "Nil" | "Small" | "Fair" | "Large" | "";
export type RespiratoryColor = "N/A" | "White" | "Yellow" | "Green" | "Red" | "";
export type RespiratoryViscosity = "N/A" | "Watery" | "Thin" | "Thick" | "";

export type PtAssessmentFormData = {
  caseNo: string;
  name: string;
  sex: "M" | "F" | "";
  dob: string;
  assessmentType: AssessmentType;
  pmh: string;
  co: string;
  fallHistory: {
    halfYear: string;
    recentYear: string;
    date: string;
    place: string;
    reason: string;
  };
  romMmt: Record<RomMmtJointKey, RomMmtRow>;
  respiratory: {
    status: RespiratoryStatus;
    ltot: string;
    spo2: string;
    pulse: string;
    rr: string;
    breathingPattern: string;
    puff: RespiratoryPuff;
    coughEffort: RespiratoryCough;
    sputum: RespiratorySputum;
    color: RespiratoryColor;
    viscosity: RespiratoryViscosity;
    others: string;
  };
  functional: {
    bedMobility: {
      turning: AssistFieldValue;
      bridging: BridgingOption;
    };
    sittingBalance: {
      static: BalanceOption;
      dynamic: BalanceOption;
    };
    standingBalance: {
      static: BalanceOption;
      dynamic: BalanceOption;
    };
    stairs: AssistFieldValue;
    wheelchair: WheelchairOption;
    mfac: string;
    transfer: {
      lyingToSitting: AssistFieldValue;
      bedToChair: AssistFieldValue;
      sitToStand: AssistFieldValue;
    };
    indoor: {
      walkingAid: string;
      assistance: AssistFieldValue;
      stability: StabilityOption;
    };
    outdoor: {
      walkingAid: string;
      assistance: AssistFieldValue;
      stability: StabilityOption;
    };
  };
  emsTotal: string;
  bbsTotal: string;
  specialAssessment: string;
  physiotherapist: string;
  physiotherapistTitle: string;
  date: string;
};

export type ParsedProgressNoteSummary = {
  form: PtAssessmentFormData;
  sourceFileName: string;
  extractedFields: string[];
  logoBytes: Uint8Array | null;
  rawLines: string[];
};

export function emptyAssistField(): AssistFieldValue {
  return {
    choice: "",
    oneAssistText: "",
    twoAssistText: "",
  };
}

export function emptyRomMmtRow(): RomMmtRow {
  return {
    rightArom: "",
    rightProm: "",
    rightMmt: "",
    leftArom: "",
    leftProm: "",
    leftMmt: "",
  };
}

export function createEmptyAssessmentForm(): PtAssessmentFormData {
  return {
    caseNo: "",
    name: "",
    sex: "",
    dob: "",
    assessmentType: "Intake",
    pmh: "",
    co: "",
    fallHistory: {
      halfYear: "",
      recentYear: "",
      date: "",
      place: "",
      reason: "",
    },
    romMmt: {
      shoulder: emptyRomMmtRow(),
      elbow: emptyRomMmtRow(),
      wristFingers: emptyRomMmtRow(),
      hip: emptyRomMmtRow(),
      knee: emptyRomMmtRow(),
      ankleToes: emptyRomMmtRow(),
      others: emptyRomMmtRow(),
    },
    respiratory: {
      status: "",
      ltot: "",
      spo2: "",
      pulse: "",
      rr: "",
      breathingPattern: "",
      puff: "",
      coughEffort: "",
      sputum: "",
      color: "",
      viscosity: "",
      others: "",
    },
    functional: {
      bedMobility: {
        turning: emptyAssistField(),
        bridging: "",
      },
      sittingBalance: {
        static: "",
        dynamic: "",
      },
      standingBalance: {
        static: "",
        dynamic: "",
      },
      stairs: emptyAssistField(),
      wheelchair: "",
      mfac: "",
      transfer: {
        lyingToSitting: emptyAssistField(),
        bedToChair: emptyAssistField(),
        sitToStand: emptyAssistField(),
      },
      indoor: {
        walkingAid: "",
        assistance: emptyAssistField(),
        stability: "",
      },
      outdoor: {
        walkingAid: "",
        assistance: emptyAssistField(),
        stability: "",
      },
    },
    emsTotal: "",
    bbsTotal: "",
    specialAssessment: "",
    physiotherapist: "",
    physiotherapistTitle: "",
    date: "",
  };
}
