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

export const CUSTOM_EXERCISE_BLOCK_PREFIX = "custom:";

export function isCustomExerciseBlockId(blockId: string | undefined | null): boolean {
  return Boolean(blockId && blockId.startsWith(CUSTOM_EXERCISE_BLOCK_PREFIX));
}

export function createCustomExerciseBlockId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${CUSTOM_EXERCISE_BLOCK_PREFIX}${Date.now().toString(36)}-${rand}`;
}
