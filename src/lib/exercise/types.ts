export type ExerciseBlock = {
  blockId: string;
  sourceTemplate: string;
  rowIndex: number;
  imageHashes: string[];
  extractedText: string;
  displayName: string;
  bodyPart: string;
  lateralitySupport: boolean;
};

export type BlockPair = {
  a: string;
  b: string;
  count: number;
  sameTemplate: boolean;
};

export type CommonDose = {
  blockId: string;
  dose: string;
  count: number;
};

export type ExerciseCatalog = {
  blocks: ExerciseBlock[];
  pairs: BlockPair[];
  doses: CommonDose[];
};

export type SheetUse = {
  blockId: string;
  dose: string;
};

export type ExercisePrescription = {
  blockId: string;
  dose: string;
  laterality: "" | "L" | "R" | "Bilateral";
  description?: string;
};
