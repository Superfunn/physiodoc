export type PatientSide = "左" | "右" | "雙側" | "未指定";
export type WeightBearing = "NWB" | "TDWB" | "PWB" | "FWB" | "未指定";
export type Posture = "Lying" | "Sitting" | "Standing";
export type TemplateSide = "L" | "R" | "Bilateral" | "Any";

export type CaseFacts = {
  side: PatientSide;
  weightBearing: WeightBearing;
  maxPosture?: Posture;
  contraindicationTags?: string[];
};

export type TemplateMeta = {
  fileName: string;
  exercises: string[];
  side: TemplateSide;
  minWeightBearing: WeightBearing;
  minPosture: Posture;
  contraindicationTags: string[];
};

export type ConsistencyConflict = {
  code: "side" | "weight" | "posture" | "contraindication";
  message: string;
};

const WEIGHT_RANK: Record<Exclude<WeightBearing, "未指定">, number> = {
  NWB: 0,
  TDWB: 1,
  PWB: 2,
  FWB: 3,
};

const POSTURE_RANK: Record<Posture, number> = {
  Lying: 0,
  Sitting: 1,
  Standing: 2,
};

export function checkConsistency(facts: CaseFacts, meta: TemplateMeta): ConsistencyConflict[] {
  const conflicts: ConsistencyConflict[] = [];

  if (facts.side === "左" && meta.side === "R") {
    conflicts.push({ code: "side", message: "病人患側是左，所選範本標記為右。" });
  }
  if (facts.side === "右" && meta.side === "L") {
    conflicts.push({ code: "side", message: "病人患側是右，所選範本標記為左。" });
  }

  if (
    facts.weightBearing !== "未指定" &&
    meta.minWeightBearing !== "未指定" &&
    WEIGHT_RANK[facts.weightBearing] < WEIGHT_RANK[meta.minWeightBearing]
  ) {
    conflicts.push({
      code: "weight",
      message: `病人負重是 ${facts.weightBearing}，所選範本要求至少 ${meta.minWeightBearing}。`,
    });
  }

  if (facts.maxPosture && POSTURE_RANK[facts.maxPosture] < POSTURE_RANK[meta.minPosture]) {
    conflicts.push({
      code: "posture",
      message: `病人最高可做到 ${facts.maxPosture}，範本要求 ${meta.minPosture}。`,
    });
  }

  const patientTags = new Set(facts.contraindicationTags ?? []);
  for (const tag of meta.contraindicationTags) {
    if (patientTags.has(tag)) {
      conflicts.push({ code: "contraindication", message: `範本與病人禁忌重疊：${tag}。` });
    }
  }

  return conflicts;
}
