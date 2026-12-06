import { readFileSync } from "node:fs";
import path from "node:path";
import {
  baseDocx,
  buildProgressDocxCore,
  DEFAULT_PROGRESS_LABELS,
  progressFilename,
  progressLabels,
  skillExampleLines,
  type ProgressField,
  type ProgressInput,
} from "@/lib/docx/progress-core";

export {
  baseDocx,
  DEFAULT_PROGRESS_LABELS,
  progressFilename,
  progressLabels,
  skillExampleLines,
  type ProgressField,
  type ProgressInput,
};

export function readOptionalProgressLogo(): Buffer | null {
  try {
    return readFileSync(path.join(process.cwd(), "local-data", "progress-logo.jpeg"));
  } catch {
    return null;
  }
}

export function buildProgressDocx(input: ProgressInput): Buffer {
  const logoBytes = input.logoBytes !== undefined ? input.logoBytes : readOptionalProgressLogo();
  return buildProgressDocxCore({ ...input, logoBytes });
}
